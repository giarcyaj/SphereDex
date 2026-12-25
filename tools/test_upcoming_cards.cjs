'use strict';

// Run with: node tools/test_upcoming_cards.cjs
// PalDex "Card upcoming in <set>" labels, plus docs/paldex/upcoming-cards.json.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const root = path.join(__dirname, '..');
const sourcePath = path.join(root, 'src', 'paldeck.html');
const feedPath = path.join(root, 'docs', 'paldex', 'upcoming-cards.json');
const readmePath = path.join(root, 'docs', 'paldex', 'README.md');
const source = fs.readFileSync(sourcePath, 'utf8');
const ENTRY_FIELDS = ['pal', 'set', 'set_code', 'release_date', 'card_name', 'card_number', 'source_url', 'revealed_at'];
const NO_CARD_PALS = [
  'Anubis', 'Chillet Ignis', 'Frostallion', 'Frostallion Noct', 'Jetragon',
  'Leezpunk Ignis', 'Orserk', 'Prixter', 'Quivern Botan', 'Relaxaurus Lux',
  'Selyne', 'Swee', 'Sweepa', 'Quivern'
];

function extractBlock() {
  const begin = '/* UPCOMING CARDS BEGIN */';
  const end = '/* UPCOMING CARDS END */';
  const starts = [];
  let at = 0;
  while ((at = source.indexOf(begin, at)) !== -1) { starts.push(at); at += begin.length; }
  const ends = [];
  at = 0;
  while ((at = source.indexOf(end, at)) !== -1) { ends.push(at); at += end.length; }
  assert.equal(starts.length, 1, 'UPCOMING CARDS BEGIN marker once');
  assert.equal(ends.length, 1, 'UPCOMING CARDS END marker once');
  assert.ok(starts[0] < ends[0]);
  return source.slice(starts[0] + begin.length, ends[0]);
}

function paldexNames() {
  const m = source.match(/var PALDEX_NO = (\{.*?\});/);
  assert.ok(m, 'PALDEX_NO is present');
  return JSON.parse(m[1]);
}

const block = extractBlock();

function loadApp(opts) {
  opts = opts || {};
  const store = opts.store || {};
  const sandbox = {
    esc: function(s) {
      return String(s).replace(/[&<>"']/g, function(ch) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
      });
    },
    $: function() { return null; },
    lsGet: function(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    lsSet: function(k, v) { store[k] = String(v); },
    fetch: opts.fetch || function() { return Promise.reject(new Error('offline')); },
    Date: Date
  };
  vm.createContext(sandbox);
  vm.runInContext(block, sandbox);
  sandbox.store = store;
  return sandbox;
}

function flush() {
  return Promise.resolve().then(function() { return Promise.resolve(); }).then(function() { return Promise.resolve(); });
}

function published() {
  return JSON.parse(fs.readFileSync(feedPath, 'utf8'));
}

test('the published file matches the schema and PalDex names', function() {
  const ctx = loadApp();
  const feed = published();
  const names = paldexNames();
  assert.deepEqual(Object.keys(feed).sort(), ['entries', 'updated_at']);
  assert.equal(typeof feed.updated_at, 'string');
  assert.equal(Number.isNaN(ctx.upcomingIso(feed.updated_at)), false);
  assert.ok(Array.isArray(feed.entries));
  assert.ok(feed.entries.length > 0);
  assert.equal(Object.prototype.hasOwnProperty.call(feed, 'unconfirmed'), false);
  const norm = ctx.upcomingNormalise(feed);
  assert.ok(norm);
  assert.equal(norm.entries.length, feed.entries.length, 'every entry must match docs/paldex/README.md');
  const keys = new Set();
  feed.entries.forEach(function(entry) {
    const fields=ENTRY_FIELDS.slice();
    if(entry.art){
      fields.push('art');
      assert.ok(ctx.upcomingArt(entry.art),entry.pal+' has a valid card frame');
    }
    assert.deepEqual(Object.keys(entry).sort(), fields.sort());
    assert.equal(typeof entry.pal, 'string');
    assert.equal(Object.prototype.hasOwnProperty.call(names, entry.pal), true, 'unknown Pal ' + entry.pal);
    assert.equal(names[entry.pal] !== undefined, true);
    assert.equal(entry.card_name === null || typeof entry.card_name === 'string', true);
    assert.equal(entry.card_number === null || typeof entry.card_number === 'string', true);
    const key = ctx.upcomingKey(entry);
    assert.equal(keys.has(key), false, 'duplicate ' + key);
    keys.add(key);
  });
  NO_CARD_PALS.forEach(function(pal) {
    assert.ok(feed.entries.some(function(entry) { return entry.pal === pal; }), 'missing ' + pal);
  });
  assert.equal(ctx.UPCOMING_CARDS_URL, 'https://spheredex.app/paldex/upcoming-cards.json');
});

test('the schema readme names every field and the live URL', function() {
  const readme = fs.readFileSync(readmePath, 'utf8');
  [
    'updated_at', 'entries', 'pal', 'set', 'set_code', 'release_date',
    'card_name', 'card_number', 'source_url', 'revealed_at',
    'https://spheredex.app/paldex/upcoming-cards.json',
    'docs/paldex/upcoming-cards.json',
    'Card upcoming in'
  ].forEach(function(field) {
    assert.ok(readme.includes(field), 'README mentions ' + field);
  });
});

test('a Pal with no cards names the soonest unreleased set', function() {
  const ctx = loadApp();
  const entries = ctx.upcomingNormalise(published()).entries;
  const now = Date.parse('2026-09-28T12:00:00Z');
  const anubis = ctx.upcomingMatch('Anubis', [], entries, now);
  assert.equal(ctx.upcomingPhrase(anubis.set), 'Card upcoming in Legends Awaken');
  assert.equal(anubis.release_date, '2026-10-30');
  assert.equal(anubis.entries.length, 2);
  const quivern = ctx.upcomingMatch('Quivern', [], entries, now);
  assert.equal(ctx.upcomingPhrase(quivern.set), 'Card upcoming in Sleeve & Card Set Vol.1');
  assert.equal(ctx.upcomingMatch('Lamball', [], entries, now), null);
  assert.equal(ctx.upcomingMatch('Anubis', [{set:'EBP02', id:'EBP02-049'}], entries, now), null);
  assert.ok(ctx.upcomingMatch('Anubis', [], entries, Date.parse('2026-10-30T23:00:00Z')));
  assert.equal(ctx.upcomingMatch('Anubis', [], entries, Date.parse('2026-10-31T00:00:00Z')), null);
  assert.equal(ctx.upcomingMatch('Quivern', [], entries, Date.parse('2026-10-17T00:00:00Z')), null);
});

test('the eight December booster reveals include four Pals with existing printings, without adding to ownership', function() {
  const ctx = loadApp();
  const entries = ctx._upcomingEntries.filter(e => e.revealed_at <= '2026-12-24T02:00:01Z');
  const now = Date.parse('2026-12-24T11:00:00Z');
  const names = [...new Set(entries.map(e => e.pal))];
  const active = names.filter(name => ctx.upcomingMatch(name, [], entries, now));
  for (const name of ['Knocklem','Lunaris','Lyleen','Necromus','Orserk','Paladius','Selyne','Shadowbeak']) {
    assert.ok(active.includes(name), name + ' has an upcoming print');
  }
  const prints = [{set:'EBP01',id:'EBP01-074'}, {set:'EBP01',id:'EBP01-074OSR'}, {set:'EBP01',id:'EBP01-074SP'}];
  const shadow = ctx.upcomingMatch('Shadowbeak', prints, entries, now);
  assert.equal(shadow.set, 'Eternal Ascent');
  assert.equal(shadow.entries[0].card_number, 'EBP03-025');
  assert.match(ctx.upcomingSheetHtml('Shadowbeak', shadow), /2135918387318739001/);
  assert.equal(prints.length, 3);
  const standard=prints.concat({set:'EBP03',id:'EBP03-025'});
  assert.equal(ctx.upcomingMatch('Shadowbeak', standard, entries, now).entries[0].card_number, 'EBP03-025SP');
  assert.equal(ctx.upcomingMatch('Shadowbeak', standard.concat({set:'EBP03',id:'EBP03-025SP'}), entries, now), null);
  assert.equal(ctx.upcomingMatch('Shadowbeak', prints, entries, Date.parse('2027-01-31')), null);
  const orserk = ctx.upcomingMatch('Orserk', [{set:'EBP02',id:'EBP02-001'}], entries, now);
  assert.equal(orserk.entries.length, 2);
  assert.equal(orserk.entries[0].card_number, 'EBP03-003');
  assert.ok(ctx.upcomingMatch('Lyleen', [{set:'EBP01',id:'EBP01-049'}], entries, now));
  assert.ok(ctx.upcomingMatch('Selyne', [{set:'EBP02',id:'EBP02-074'}], entries, now));
  ctx.BROWSE_EXPANSIONS=[{sets:['EBP03'],logo:'LOGO_BP03'}];
  ctx.browseLogoSrc=key=>'img/'+key+'.webp';
  const lunaris = ctx.upcomingPreviewHtml('Lunaris', ctx.upcomingMatch('Lunaris', [], entries, now));
  assert.match(lunaris, /30 Jan 2027/);
  assert.match(lunaris, /LOGO_BP03\.webp/);
  assert.match(lunaris, /Enthralling Eyes/);
  assert.match(lunaris, /EBP03-098/);
});

test('the PalDex upcoming filter retains both unprinted and reprinted Pals without changing completion', function() {
  const ctx = loadApp();
  vm.runInContext(source.slice(source.indexOf('function paldexGroupVisible('), source.indexOf('function paldexFiltered(')), ctx);
  const visible = (group, status) => ctx.paldexGroupVisible(group, '', status, 'all', [], []);
  const owned = { owned:3, total:3, upcoming:{} };
  assert.equal(visible(owned, 'complete'), true);
  assert.equal(visible(owned, 'upcoming'), true);
  assert.equal(visible({ owned:0, total:0, upcoming:{} }, 'upcoming'), true);
  assert.equal(visible({ owned:3, total:3, upcoming:null }, 'upcoming'), false);
  assert.match(source, /reveal\.onclick=function\(\)\{ openUpcomingPal\(g.name, up\)/);
  assert.match(source, /\.querySelector\("\.palname"\).onclick=openThisPal/);
});

test('a PalDex tile and search row picture the Pal, never its card', function() {
  // An unprinted Pal with a revealed card, and every Pal under the Upcoming filter, once had the whole tile
  // swapped for the card face. The card belongs on the small reveal button and in the sheet it opens.
  const from = source.indexOf('function renderPaldex(');
  const page = source.slice(from, source.indexOf('One local puzzle each day', from));
  assert.ok(from > 0 && page.length > 1000);
  const faces = page.split('\n').filter(line => line.includes('revealFace('));
  assert.equal(faces.length, 1, 'only the reveal button shows a card face');
  assert.match(faces[0], /class="palreveal"/);
  assert.match(page, /class="palart palart-pal"[\s\S]{0,120}palImgSrc\(g\) \? '<img/);
  assert.match(page, /img=palImgSrc\(g\);/);
  // A picture that fails to load turns into text. It used to turn into the card.
  assert.match(page, /onerror = function\(\)\{ artImg\.outerHTML = palNoPicture\(g\); \}/);
  assert.doesNotMatch(page, /imgSrc\(g\.hero\)/);
  assert.doesNotMatch(source, /reveal-tile|revealTileHtml/);
  // With two release dates on the way the heading drops the date, so each reveal button has to carry its own.
  assert.match(page, /upcomingOnly && !sharedDate \? " \\u00b7 "\+upcomingDateLabel\(up\.release_date\)/);
});

test('the sheet shows a revealed name and source, and never invents one', function() {
  const ctx = loadApp();
  const entries = ctx.upcomingNormalise(published()).entries;
  const now = Date.parse('2026-09-28T12:00:00Z');
  const anubis = ctx.upcomingSheetHtml('Anubis', ctx.upcomingMatch('Anubis', [], entries, now));
  assert.match(anubis, /Card upcoming in Legends Awaken/);
  assert.match(anubis, /30 Oct 2026/);
  const names = anubis.match(/class="upname">([^<]*)</g) || [];
  assert.deepEqual(names, ['class="upname">Anubis – Noble Reaper<']);
  assert.match(anubis, /EBP02-049/);
  assert.match(anubis, /href="https:\/\/x\.com\/PalworldOCG_EN\/status\/2103423638800339279"/);
  assert.match(anubis, />Source</);
  assert.match(anubis, />Official reveal</);
  // Orserk as the feed stood before its card was named on 29 Sep: only the illustration reveal. Built from
  // the feed rather than read straight off it, because every new reveal would otherwise break this case.
  const early = published();
  early.entries = early.entries.filter(function(e) { return !(e.pal === 'Orserk' && e.card_name); });
  const earlyEntries = ctx.upcomingNormalise(early).entries;
  const orserk = ctx.upcomingSheetHtml('Orserk', ctx.upcomingMatch('Orserk', [], earlyEntries, now));
  assert.equal(orserk.includes('upname'), false);
  assert.equal(orserk.includes('upnum'), false);
  assert.match(orserk, /href="https:\/\/x\.com\/PalworldOCG_EN\/status\/2093503912149950892"/);
  assert.match(orserk, />Official reveal</);
});

test('rows that break the schema or repeat a reveal are dropped', function() {
  const ctx = loadApp();
  const feed = published();
  const extra = JSON.parse(JSON.stringify(feed));
  extra.entries.push(Object.assign({}, extra.entries[0], { source_url: 'http://insecure.example/card' }));
  extra.entries.push(JSON.parse(JSON.stringify(extra.entries[0])));
  extra.entries.push(Object.assign({}, extra.entries[0], { pal: 'Not A Pal', source_url: 'https://example.invalid/nope' }));
  const norm = ctx.upcomingNormalise(extra);
  assert.equal(norm.entries.length, feed.entries.length + 1);
  assert.equal(norm.entries.filter(function(entry) { return entry.pal === 'Not A Pal'; }).length, 1);
  assert.equal(ctx.upcomingNormalise({ updated_at: '2026-09-28T00:00:00Z', entries: 'nope' }), null);
  assert.equal(ctx.upcomingPassed('not-a-date', Date.parse('2026-09-28T00:00:00Z')), true);
});

test('offline load keeps the bundled copy, and a live file replaces it', async function() {
  const offline = loadApp();
  offline.upcomingLoad();
  await flush();
  const bundled = offline.upcomingNormalise(offline.UPCOMING_CARDS_FALLBACK).entries;
  assert.ok(bundled.length > 0);
  const still = offline.upcomingMatch('Anubis', [], offline._upcomingEntries, Date.parse('2026-09-28T12:00:00Z'));
  assert.equal(offline.upcomingPhrase(still.set), 'Card upcoming in Legends Awaken');

  const live = {
    updated_at: new Date(Date.parse(offline.UPCOMING_CARDS_FALLBACK.updated_at) + 86400000).toISOString(),
    entries: [{
      pal: 'Lamball',
      set: 'Example Set',
      set_code: 'EX01',
      release_date: '2026-12-01',
      card_name: null,
      card_number: null,
      source_url: 'https://example.invalid/lamball',
      revealed_at: '2026-09-29T00:00:00Z'
    }]
  };
  let requested = null;
  const ctx = loadApp({
    fetch: function(url, init) {
      requested = { url: url, init: init };
      return Promise.resolve({ ok: true, json: function() { return Promise.resolve(live); } });
    }
  });
  ctx.upcomingLoad();
  await flush();
  assert.equal(requested.url, 'https://spheredex.app/paldex/upcoming-cards.json');
  assert.equal(requested.init.cache, 'no-store');
  assert.equal(ctx._upcomingEntries.length, 1);
  assert.equal(ctx._upcomingEntries[0].pal, 'Lamball');
  assert.equal(ctx._upcomingEntries[0].card_name, null);
  const saved = JSON.parse(ctx.store['palvault-upcoming-cards']);
  assert.equal(saved.feed.entries[0].pal, 'Lamball');

  const again = loadApp({
    store: ctx.store,
    fetch: function() { return Promise.reject(new Error('offline')); }
  });
  again.upcomingLoad();
  await flush();
  assert.equal(again._upcomingEntries.length, 1);
  assert.equal(again._upcomingEntries[0].set, 'Example Set');
});

test('a bad live payload leaves the bundled copy in place', async function() {
  const ctx = loadApp({
    fetch: function() {
      return Promise.resolve({ ok: true, json: function() { return Promise.resolve({ updated_at: 'nope', entries: {} }); } });
    }
  });
  const before = ctx._upcomingEntries.length;
  ctx.upcomingLoad();
  await flush();
  assert.equal(ctx._upcomingEntries.length, before);
  assert.equal(ctx.store['palvault-upcoming-cards'], undefined);
});

test('stale device or network copies never downgrade an updated bundle', async function() {
  const old = {updated_at:'2026-09-28T10:49:15Z', entries:[]};
  const ctx = loadApp({ store: { 'palvault-upcoming-cards': JSON.stringify({at:Date.now(), feed:old}) },
    fetch: () => Promise.resolve({ok:true, json:() => Promise.resolve(old)}) });
  const snapshot = ctx.UPCOMING_CARDS_FALLBACK;
  assert.ok(Date.parse(snapshot.updated_at) >= Date.parse('2026-12-24T10:48:11Z'));
  if (snapshot.updated_at === published().updated_at) assert.deepEqual(JSON.parse(JSON.stringify(snapshot)), published());
  ctx.upcomingLoad();
  await flush();
  assert.equal(ctx._upcomingEntries.length, snapshot.entries.length);
  assert.ok(ctx._upcomingEntries.some(e => e.card_number === 'EBP03-025'));
});

test('Eternal Ascent lists the booster and both trial decks', function() {
  assert.match(source, /code:"EBP03", name:"Booster Box"/);
  assert.match(source, /id:"box-bp03"[^}]*date:"Jan 30, 2027"/);
  assert.match(source, /id:"pack-bp03"[^}]*date:"Jan 30, 2027"/);
  assert.match(source, /id:"td-ea-rg"[^}]*nk:\["TD03","Red・Green"\][^}]*date:"Dec 18, 2026"/);
  assert.match(source, /id:"td-ea-bp"[^}]*nk:\["TD04","Blue・Purple"\][^}]*date:"Dec 18, 2026"/);
  assert.match(source, /id="upScrim"/);
});

test('official English reveals pair the correct Pal, print number, original photo and announcement', () => {
  const ctx=loadApp(), entries=ctx.upcomingNormalise(published()).entries;
  const expected=[
    ['Orserk','003','HY3_6usbIAAweFY','2129652095498289647'],
    ['Orserk','003SP','HaNg4IbakAACLJI','2135707009647276239'],
    ['Shadowbeak','025','HaIUzWPbgAA8zDx','2135918387318739001'],
    ['Shadowbeak','025SP','HaNg4IbboAATkex','2135707009647276239'],
    ['Lyleen','047OSR','HZKjzd5aQAAc3Rn','2130950669855347078'],
    ['Knocklem','051','HZuunkAbIAA9IAP','2133491296115495324'],
    ['Necromus','071SSP','HY3_rRSasAEzGho','2129652099441197470'],
    ['Selyne','075','HZKknfpbMAAIlRi','2130950649760378888'],
    ['Paladius','093SSP','HY3_vdebAAAHtTW','2129652099021787536'],
    ['Lunaris','098','HZuuP9SbgAA94dn','2133491243544154520']
  ];
  for (const [pal,code,id,status] of expected) {
    const m=ctx.upcomingMatch(pal,[],entries,Date.parse('2026-12-24T18:00:00Z'));
    const index=m.entries.findIndex(e=>e.card_number==='EBP03-'+code);
    assert.ok(index>=0,code);
    const entry=m.entries[index];
    assert.equal(entry.art.media,id);
    assert.equal(entry.source_url,'https://x.com/PalworldOCG_EN/status/'+status);
    const file='img/REVEAL_'+id+'.jpg';
    const image=fs.readFileSync(path.join(root,'docs/app',file));
    assert.equal(image.readUInt16BE(0),0xffd8);
    assert.equal(image.readUInt16BE(image.length-2),0xffd9);
    for(const dir of ['app/src/main/assets','ios/SphereDex/SphereDex/Resources']){
      assert.ok(fs.readFileSync(path.join(root,dir,file)).equals(image));
    }
    const sheet=ctx.upcomingSheetHtml(pal,m,index);
    assert.ok(sheet.includes('src="'+file+'"'),code);
    assert.ok(sheet.includes('href="'+entry.source_url+'"'));
    assert.ok(sheet.includes('EBP03-'+code));
    if(m.entries.length>1) {
      assert.ok(sheet.includes('data-print="'+index+'" aria-pressed="true"'));
      assert.ok(!sheet.includes('REVEAL_'+m.entries[index?0:1].art.media));
    }
  }
});

test('bad art never injects markup or prevents an otherwise valid reveal from opening', () => {
  const ctx=loadApp(), good=published().entries.find(e=>e.art), a=good.art;
  for(const art of [null,{}, {...a,media:'../badpath'}, {...a,media:'https://example.com/post'},
      {...a,media:'abcde" onerror="run()'}, {...a,frame:[1200,675,80,140,0,460]},
      {...a,frame:[1200,675,900,140,330,460]}, {...a,frame:[1200,675,'8;opacity:0',140,330,460]}]){
    const row=ctx.upcomingNormalise({entries:[{...good,art}]}).entries[0];
    assert.equal(row.card_number,good.card_number);
    assert.equal(ctx.revealFace(row),'');
    const sheet=ctx.upcomingSheetHtml(row.pal,{entries:[row]});
    assert.ok(sheet.includes(row.source_url));
    assert.doesNotMatch(sheet,/<img/);
  }
  const fresh=ctx.upcomingNormalise({entries:[{...good,art:{...a,media:'FutureArt1234'}}]}).entries[0];
  assert.match(ctx.revealFace(fresh),/src="https:\/\/spheredex\.app\/app\/img\/REVEAL_FutureArt1234\.jpg"/);
});

test('an upcoming card name uses the same dash as the catalogue', () => {
  const names = JSON.parse(fs.readFileSync(feedPath, 'utf8')).entries.map((e) => e.card_name || '');
  assert.deepEqual(names.filter((n) => / - /.test(n)), []);
});
