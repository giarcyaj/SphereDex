'use strict';

// Run with: node tools/test_price_lead.cjs
// A chosen price source leads for the market on screen. A USD quote is not shown as pounds or euros.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'paldeck.html'), 'utf8');

function appFunction(name) {
  const match = new RegExp('\\bfunction\\s+' + name + '\\s*\\(').exec(source);
  assert.ok(match, 'App function exists: ' + name);
  for (let end = source.indexOf('}', match.index); end >= 0; end = source.indexOf('}', end + 1)) {
    const declaration = source.slice(match.index, end + 1);
    try { new vm.Script('(' + declaration + ')'); } catch (_) { continue; }
    return declaration;
  }
  throw new Error('Could not extract ' + name);
}

const NAMES = ['priceLeadChoice', 'leadSourceKeys', 'quoteCurrencyOk', 'priceLeadQuote', 'saneSold', 'srcKind', 'isFallbackSrc', 'unitOfEntry', 'leadInUse', 'isConverted', 'activePriceSrc'];

function boot(opts) {
  const sb = {
    ebayReg: () => opts.region || 'com',
    priceMode: () => opts.mode || 'live',
    SETTINGS: { priceLead: opts.lead || {} },
    REGION_CUR: { com: 'USD', 'co.uk': 'GBP', de: 'EUR', fr: 'EUR', it: 'EUR' },
    SOURCE_QUOTES: opts.quotes || null,
    PRICEBOOK: opts.book || { 'EBP01-001': 2.5 },
    PRICEBOOK_SOLD: opts.soldBook || { 'EBP01-001': 2 },
    PRICESRC: { 'EBP01-001': 'ebay-active' },
    PRICESRC_SOLD: opts.soldSrc || { 'EBP01-001': 'openwebninja' },
    PRICEMETA: {},
    PRICEMETA_SOLD: {},
    SOLD_ASOF: opts.soldAsOf || 0,
    SEAL_ED: opts.edition || 'en',
    SANE_RATIO: 20,
    own: opts.own || {},
    implausiblePull: () => false,
  };
  vm.createContext(sb);
  vm.runInContext(NAMES.map(appFunction).join('\n'), sb);
  return sb;
}

function quotes(region, currency, card) {
  return { region, currency, cards: { 'EBP01-001': card } };
}

test('automatic order is unchanged when no lead is chosen', () => {
  const sb = boot({
    quotes: quotes('com', 'USD', {
      live: { tcgplayer: { market: 9, currency: 'USD', converted: 0 } },
      sold: {},
    }),
  });
  const why = {};
  assert.equal(sb.priceLeadChoice(), '');
  assert.equal(sb.unitOfEntry('EBP01-001', 'live', null, why), 2.5);
  assert.equal(why.k, 'list');
});

test('TCGplayer leads in the United States when the quote is USD', () => {
  const sb = boot({
    region: 'com',
    lead: { com: 'tcgplayer' },
    quotes: quotes('com', 'USD', {
      live: {
        'ebay-active': { market: 2.5, currency: 'USD', converted: 0 },
        tcgplayer: { market: 9.5, currency: 'USD', converted: 0 },
      },
      sold: { tcgplayer: { market: 8, currency: 'USD', converted: 0 } },
    }),
  });
  const why = {};
  assert.equal(sb.priceLeadChoice(), 'tcgplayer');
  assert.equal(sb.unitOfEntry('EBP01-001', 'live', null, why), 9.5);
  assert.equal(why.k, 'tcgplayer');
  const soldWhy = {};
  assert.equal(sb.unitOfEntry('EBP01-001', 'sold', null, soldWhy), 8);
  assert.equal(soldWhy.k, 'tcgplayer');
});

test('a USD TCGplayer quote is not shown as pounds or euros', () => {
  for (const region of ['co.uk', 'de']) {
    const sb = boot({
      region,
      lead: { [region]: 'tcgplayer', com: 'tcgplayer' },
      book: { 'EBP01-001': region === 'de' ? 4 : 3 },
      quotes: quotes(region, region === 'de' ? 'EUR' : 'GBP', {
        live: { tcgplayer: { market: 9.5, currency: 'USD', converted: 0, stored: 'tcgcsv' } },
        sold: { tcgplayer: { market: 8, currency: 'USD', converted: false } },
      }),
    });
    const why = {};
    assert.equal(sb.unitOfEntry('EBP01-001', 'live', null, why), region === 'de' ? 4 : 3, region);
    assert.equal(why.k, 'list', region);
    assert.notEqual(why.k, 'tcgplayer');
    assert.equal(sb.priceLeadQuote('EBP01-001', 'live'), null);
    assert.equal(sb.priceLeadQuote('EBP01-001', 'sold'), null);
  }
});

test('a missing quote, a null currency, and another region fall back to the automatic price', () => {
  const none = boot({
    region: 'com',
    lead: { com: 'palworld' },
    quotes: quotes('com', 'USD', { live: { tcgplayer: { market: 9, currency: 'USD', converted: 0 } }, sold: {} }),
  });
  assert.equal(none.unitOfEntry('EBP01-001', 'live', null, {}), 2.5);

  const blankCur = boot({
    region: 'com',
    lead: { com: 'tcgplayer' },
    quotes: quotes('com', 'USD', { live: { tcgplayer: { market: 9, currency: null, converted: 0 } }, sold: {} }),
  });
  assert.equal(blankCur.priceLeadQuote('EBP01-001', 'live'), null);
  assert.equal(blankCur.unitOfEntry('EBP01-001', 'live', null, {}), 2.5);

  const other = boot({
    region: 'co.uk',
    lead: { com: 'tcgplayer' },
    book: { 'EBP01-001': 3 },
    quotes: quotes('com', 'USD', { live: { tcgplayer: { market: 9, currency: 'USD', converted: 0 } }, sold: {} }),
  });
  assert.equal(other.priceLeadChoice(), '');
  assert.equal(other.unitOfEntry('EBP01-001', 'live', null, {}), 3);
});

test('a quote the server already converted into the market currency can lead', () => {
  const sb = boot({
    region: 'de',
    lead: { de: 'palworld' },
    book: { 'EBP01-001': 4 },
    quotes: quotes('de', 'EUR', {
      live: { palworld: { market: 6.2, currency: 'EUR', converted: 1 } },
      sold: {},
    }),
  });
  const why = {};
  assert.equal(sb.unitOfEntry('EBP01-001', 'live', null, why), 6.2);
  assert.equal(why.k, 'palworld');
});

test('a typed price still wins where it already did, and an unknown market currency does not adopt a USD quote', () => {
  const typed = boot({
    region: 'com',
    lead: { com: 'tcgplayer' },
    quotes: quotes('com', 'USD', {
      live: { tcgplayer: { market: 9.5, currency: 'USD', converted: 0 } },
      sold: { tcgplayer: { market: 8, currency: 'USD', converted: 0 } },
    }),
  });
  const why = {};
  assert.equal(typed.unitOfEntry('EBP01-001', 'sold', { mkt: 4.25, sold: 0, pAt: 0 }, why), 4.25);
  assert.equal(why.k, 'yours');

  const unknown = boot({
    region: 'com',
    lead: { com: 'tcgplayer' },
    quotes: quotes('com', null, {
      live: { tcgplayer: { market: 9.5, currency: 'USD', converted: 0 } },
      sold: {},
    }),
  });
  assert.equal(unknown.priceLeadQuote('EBP01-001', 'live'), null);
  assert.equal(unknown.unitOfEntry('EBP01-001', 'live', null, {}), 2.5);
});

test('a book copy does not hide the lead, and a typed live price still wins when the book is empty', () => {
  const copied = boot({
    mode: 'sold',
    lead: { com: 'tcgplayer' },
    soldBook: { 'EBP01-001': 2 },
    quotes: quotes('com', 'USD', {
      live: {},
      sold: { tcgplayer: { market: 8, currency: 'USD', converted: 0 } },
    }),
  });
  const copiedWhy = {};
  assert.equal(copied.unitOfEntry('EBP01-001', 'sold', { sold: 2, mkt: 2, pAt: 1 }, copiedWhy), 8);
  assert.equal(copiedWhy.k, 'tcgplayer');

  const typedEntry = { mkt: 4.25, list: 0, sold: 0, pAt: 0 };
  const typedLive = boot({
    mode: 'live',
    lead: { com: 'tcgplayer' },
    book: {},
    own: { 'EBP01-001': typedEntry },
    quotes: quotes('com', 'USD', {
      live: { tcgplayer: { market: 9.5, currency: 'USD', converted: 1 } },
      sold: {},
    }),
  });
  const typedWhy = {};
  assert.equal(typedLive.unitOfEntry('EBP01-001', 'live', typedEntry, typedWhy), 4.25);
  assert.equal(typedWhy.k, 'yours');
  assert.equal(typedLive.isConverted('EBP01-001', 'live'), false);

  const stamped = { mkt: 4.25, list: 0, sold: 2, pAt: 1 };
  const afterRefresh = boot({
    mode: 'live',
    lead: { com: 'tcgplayer' },
    book: {},
    own: { 'EBP01-001': stamped },
    quotes: quotes('com', 'USD', {
      live: { tcgplayer: { market: 9.5, currency: 'USD', converted: 0 } },
      sold: {},
    }),
  });
  const stampedWhy = {};
  assert.equal(afterRefresh.unitOfEntry('EBP01-001', 'live', stamped, stampedWhy), 4.25);
  assert.equal(stampedWhy.k, 'sold');

  const copiedLabel = boot({
    mode: 'sold',
    soldBook: { 'EBP01-001': 2 },
    soldSrc: { 'EBP01-001': '' },
  });
  const labelWhy = {};
  assert.equal(copiedLabel.unitOfEntry('EBP01-001', 'sold', { sold: 2, mkt: 2, pAt: 1 }, labelWhy), 2);
  assert.equal(labelWhy.k, 'sold');
});

test('a fresh sold pull, a Japanese owned price, and a spiked sold quote stay off the lead', () => {
  const fresh = boot({
    mode: 'sold',
    lead: { com: 'tcgplayer' },
    quotes: quotes('com', 'USD', {
      live: {},
      sold: { tcgplayer: { market: 8, currency: 'USD', converted: 0 } },
    }),
    own: { 'EBP01-001': { sold: 5, mkt: 5, pAt: 1 } },
  });
  const freshWhy = {};
  assert.equal(fresh.unitOfEntry('EBP01-001', 'sold', fresh.own['EBP01-001'], freshWhy), 5);
  assert.notEqual(freshWhy.k, 'tcgplayer');
  assert.equal(fresh.isConverted('EBP01-001', 'sold'), false);

  const jp = boot({
    edition: 'jp',
    mode: 'sold',
    lead: { com: 'tcgplayer' },
    quotes: quotes('com', 'USD', {
      live: { tcgplayer: { market: 9.5, currency: 'USD', converted: 0 } },
      sold: { tcgplayer: { market: 8, currency: 'USD', converted: 0 } },
    }),
    own: { 'EBP01-001': { sold: 0, mkt: 1200, pAt: 0 } },
  });
  assert.equal(jp.priceLeadQuote('EBP01-001', 'sold'), null);
  assert.equal(jp.unitOfEntry('EBP01-001', 'sold', jp.own['EBP01-001'], {}), 1200);

  const spike = boot({
    mode: 'sold',
    lead: { com: 'tcgplayer' },
    book: { 'EBP01-001': 2.5 },
    soldBook: { 'EBP01-001': 2 },
    quotes: quotes('com', 'USD', {
      live: {},
      sold: { tcgplayer: { market: 900, currency: 'USD', converted: 0 } },
    }),
  });
  assert.equal(spike.priceLeadQuote('EBP01-001', 'sold'), null);
  assert.equal(spike.unitOfEntry('EBP01-001', 'sold', null, {}), 2);
});

test('the prices request asks for sourcePrices only when a lead is chosen', () => {
  assert.match(source, /var wantSources=typeof priceLeadChoice==="function" && !!priceLeadChoice\(\)/);
  assert.match(source, /if\(wantSources\) url\+="&sources=1"/);
  assert.match(source, /if\(gen!==_priceFetchGen \|\| ebayReg\(\)!==region\) return/);
  assert.match(source, /SOURCE_QUOTES=pack \|\| \{ region:region, currency:"", cards:\{\} \}/);
  assert.match(source, /getElementById\("setPriceLead"\)/);
  assert.doesNotMatch(source, /value="cardmarket"/);
  const roadmap = fs.readFileSync(path.join(root, 'docs', 'roadmap.html'), 'utf8');
  assert.match(roadmap, /asked for by u\/Holiday_Inspector177/);
  assert.match(roadmap, /Add Cardmarket as a price source once it lists Palworld cards/);
});

test('Last sold follows the nightly book and the chosen source once a pull is older than them', () => {
  const T = Date.parse('2026-12-20'), id = 'EBP01-001';
  const base = { region: 'com', mode: 'sold', soldBook: { [id]: 40 }, soldAsOf: T };
  // refreshLastSold stamps e.sold and the date but leaves the headline on the live figure.
  const pulled = { [id]: { mkt: 31, list: 31, sold: 25, pAt: T - 1000 } };
  assert.equal(boot({ ...base, own: pulled }).unitOfEntry(id, 'sold', pulled[id], {}), 40);
  const fresh = { mkt: 31, list: 31, sold: 25, pAt: T + 1000 };
  assert.equal(boot(base).unitOfEntry(id, 'sold', fresh, {}), 25, 'a newer pull keeps its place');
  assert.equal(boot(base).unitOfEntry(id, 'sold', { mkt: 99, pAt: 0 }, {}), 99, 'a price you typed always wins');
  assert.equal(boot(base).unitOfEntry(id, 'sold', { mkt: 99, list: 31, pAt: T - 1000 }, {}), 99, 'even over an old listing pull');
});

test('the chosen source survives a restart, for its own market only', () => {
  const store = {};
  const sb = boot({ lead: { com: 'tcgplayer' }, quotes: quotes('com', 'USD', {
    live: { tcgplayer: { market: 9, currency: 'USD', converted: 0, sales: ['x'] }, 'ebay-active': { market: 2.5, currency: 'USD', converted: 0 } }, sold: {},
  }) });
  sb.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } };
  vm.runInContext(['storeSourceQuotes', 'loadSourceQuotes'].map(appFunction).join('\n'), sb);
  sb.storeSourceQuotes();
  assert.doesNotMatch(store['palvault-sourcequotes'], /ebay-active|sales/, 'only the chosen source is kept');
  sb.SOURCE_QUOTES = null;
  sb.SOURCE_QUOTES = sb.loadSourceQuotes();
  assert.equal(sb.unitOfEntry('EBP01-001', 'live', null, {}), 9);
  sb.SETTINGS.priceLead = { com: 'pokemon' };
  assert.equal(sb.loadSourceQuotes(), null, 'another source never reads it');
  sb.SETTINGS.priceLead = { com: 'tcgplayer', de: 'tcgplayer' }; sb.ebayReg = () => 'de';
  assert.equal(sb.loadSourceQuotes(), null, 'nor another market');
  sb.ebayReg = () => 'com'; sb.SETTINGS.priceLead = {};
  sb.storeSourceQuotes();
  assert.equal(store['palvault-sourcequotes'], undefined, 'automatic keeps nothing');
  assert.match(appFunction('clearFetchedPrices'), /"sourcequotes"/);
  assert.match(source, /SOURCE_QUOTES=loadSourceQuotes\(\);/, 'read back at startup');
});

test('a lookup on the card sheet is saved as a dated lookup, not as a price you typed', () => {
  const el = {}, sb = vm.createContext({ $: (k) => (el[k] = el[k] || { value: '', textContent: '' }), s: {}, c: {}, own: {}, STATE: { active: 'x' }, looked: null, marketBasis: '',
    BASIS_RANK: { uslistings: 1, ussold: 2, listings: 3, sold: 4 }, BASIS_LABEL: {}, updateSum() {}, addTargetCol: () => '', salesWork: [], gwork: [], avgLast5: () => 0,
    whereClean: () => '', save() {}, render() {}, buildColSel() {}, setOwnText: () => '', cloneSlab: (g) => g });
  vm.runInContext(['persist', 'setMarket'].map(appFunction).join('\n'), sb);
  sb.persist();
  assert.equal('mkt' in sb.s, false, 'closing the sheet untouched leaves the price alone');
  sb.setMarket(30, 'listings'); sb.persist();
  assert.equal(sb.s.list, 30); assert.equal(sb.s.mkt, 30); assert.ok(sb.s.pAt > 0);
  sb.setMarket(22, 'sold'); sb.persist();
  assert.equal(sb.s.sold, 22); assert.equal(sb.s.mkt, 22);
  sb.marketBasis = ''; sb.setMarket(35, 'listings'); sb.persist();
  assert.deepEqual([sb.s.list, sb.s.sold, sb.s.mkt], [35, 22, 22], 'a listing never replaces a sold headline');
  sb.marketBasis = ''; sb.setMarket(9, 'sold', true); sb.persist();
  assert.equal(sb.s.sold, 22, 'an old kept answer is shown, never saved as today');
  sb.marketBasis = ''; sb.setMarket(14, 'ussold'); sb.persist();
  sb.marketBasis = ''; sb.setMarket(13, 'uslistings'); sb.persist();
  assert.deepEqual([sb.s.list, sb.s.sold, sb.s.mkt], [35, 22, 22], 'dollars are never saved as this market\'s money');
  assert.match(source, /setMarket\(\(b\.avg!=null\?b\.avg:b\.market\), basis, b\.stale\)/);
});

test('a card that falls back to a converted book row is marked as an estimate', () => {
  const T = Date.parse('2026-12-20'), id = 'EBP01-001';
  const see = (own, mode) => { const sb = boot({ region: 'co.uk', mode, soldBook: { [id]: 6 }, soldAsOf: T, own: { [id]: own } });
    sb.PRICEMETA_SOLD = { [id]: 1 }; sb.PRICEMETA = {}; vm.runInContext(['leadInUse', 'isConverted'].map(appFunction).join('\n'), sb);
    return [sb.unitOfEntry(id, mode, own, {}), sb.isConverted(id, mode)]; };
  assert.deepEqual(see({ mkt: 20, list: 20, pAt: T - 1000 }, 'sold'), [6, true], 'the aged listing gave way to the estimate');
  assert.deepEqual(see({ mkt: 20, list: 20, sold: 8, pAt: T + 1000 }, 'sold'), [8, false]);
  assert.deepEqual(see({ mkt: 20, pAt: 0 }, 'sold'), [20, false], 'your own price is never an estimate');
  assert.match(source, /SOURCE_QUOTES=null; storeSourceQuotes\(\);/, 'choosing another source forgets the old quotes');
});
