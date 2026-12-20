'use strict';

// Run with: node tools/test_set_browse.cjs
// Cards > a set must open the cards that set already has. Eternal Ascent's trial decks are in the
// catalogue. Its booster is not, and this suite fails if a browse tile, a filter, or search hides
// a set that already has rows, or if booster cards are invented to fill the gap.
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
function appConstant(name) {
  const match = new RegExp('\\bvar\\s+' + name + '\\s*=[^;]+;').exec(source);
  assert.ok(match, 'App constant exists: ' + name);
  return match[0];
}
function grabArray(name) {
  const start = source.indexOf('var ' + name + ' = ');
  assert.ok(start >= 0, name + ' array exists');
  let depth = 0;
  let started = false;
  let end = start;
  for (; end < source.length; end++) {
    const ch = source[end];
    if (ch === '[') { depth++; started = true; }
    else if (ch === ']') {
      depth--;
      if (started && depth === 0) { end++; break; }
    }
  }
  const box = {};
  vm.runInNewContext(source.slice(start, end), box);
  return box[name];
}

const PROMO_TILE = 'PR2026';
const plain = (value) => JSON.parse(JSON.stringify(value));
const counts = {};
grabArray('RAW').forEach(function () { counts.EBP01 = (counts.EBP01 || 0) + 1; });
grabArray('RAW2').forEach(function (row) {
  const set = row[12] || '(missing)';
  counts[set] = (counts[set] || 0) + 1;
});

function loadBrowse() {
  const box = { DOP_LOGO: '' };
  vm.runInNewContext(appConstant('SETS') + '\n' + appConstant('SET_ORDER') + '\n' + appConstant('FILTER_SETS') + '\n' + appConstant('BROWSE_EXPANSIONS'), box);
  return box;
}

test('every catalogue set is on a Cards browse tile, in All Cards, and in Filters', () => {
  const app = loadBrowse();
  const covered = new Set([PROMO_TILE]);
  app.BROWSE_EXPANSIONS.forEach(function (x) {
    const sets = x.sets || [];
    if (x.upcoming) assert.equal(sets.length, 0, x.name + ' is upcoming, so it must not pretend to list cards');
    else sets.forEach(function (code) { covered.add(code); });
  });
  assert.match(appFunction('renderSetBrowse'), /oneSetTile\("PR2026"/, 'Promo keeps its own tile');
  const filterCodes = new Set();
  app.FILTER_SETS.forEach(function (x) { x.products.forEach(function (p) { filterCodes.add(p.code); }); });
  Object.keys(counts).forEach(function (code) {
    assert.ok(covered.has(code), code + ' has catalogue cards but no Cards browse tile');
    assert.ok(app.SET_ORDER.indexOf(code) >= 0, code + ' is missing from All Cards');
    assert.ok(filterCodes.has(code), code + ' is missing from Filters > Set');
  });
  assert.equal(counts.ETD03, 48);
  assert.equal(counts.ETD04, 48);
  assert.equal(counts.EBP03, undefined, 'the Eternal Ascent booster has no catalogue cards');
});

test('Eternal Ascent opens its trial decks the way Dawn opens its booster and trial decks', () => {
  const app = loadBrowse();
  const dawn = app.BROWSE_EXPANSIONS.filter(function (x) { return x.name === 'Dawn of Palpagos'; })[0];
  const ea = app.BROWSE_EXPANSIONS.filter(function (x) { return x.name === 'Eternal Ascent'; })[0];
  assert.deepEqual(plain(dawn.sets), ['EBP01', 'ETD01', 'ETD02']);
  assert.equal(dawn.upcoming, undefined);
  assert.equal(ea.upcoming, undefined, 'a Coming soon tile sends the tap to Releases');
  assert.deepEqual(plain(ea.sets), ['EBP03', 'ETD03', 'ETD04']);
  assert.equal(ea.release, 'Dec 18, 2026');

  const calls = { page: '', grid: null, rendered: 0, synced: 0 };
  const ctx = {
    DOP_LOGO: '',
    filters: {q:'old search'},
    CARDS: [{ id: 'ETD03-001', set: 'ETD03' }, { id: 'ETD04-001', set: 'ETD04' }],
    esc: function (s) { return String(s); },
    clearSinceVisit: function () {},
    syncSetChips: function () { calls.synced++; },
    showPage: function (p) { calls.page = p; },
    showCollGrid: function (show) { calls.grid = show; },
    render: function () { calls.rendered++; },
    document: { querySelectorAll: function () { return []; } },
    $: function (id) { return id === 'viewChips' ? { querySelectorAll: function () { return []; } } : null; }
  };
  vm.createContext(ctx);
  vm.runInContext([
    appConstant('FILTER_SETS'),
    appConstant('BROWSE_EXPANSIONS'),
    appFunction('setCodesOf'),
    appFunction('setFilterCodes'),
    appFunction('productHasCards'),
    appFunction('soonMsg'),
    appFunction('resetCardQuery'),
    appFunction('openSetGroup')
  ].join('\n'), ctx);

  ctx.openSetGroup(ctx.BROWSE_EXPANSIONS.filter(function (x) { return x.name === 'Eternal Ascent'; })[0].sets, 'all');
  assert.equal(ctx.filters.q, '');
  assert.equal(calls.page, 'collection');
  assert.equal(calls.grid, true);
  assert.equal(calls.rendered, 1);
  assert.equal(ctx.filters.exps.ea, true);
  assert.deepEqual(plain(ctx.filters.sets), {}, 'the whole set is selected, so a later booster card is not filtered out');
  const codes = ctx.setFilterCodes();
  assert.deepEqual(plain(codes), ['EBP03', 'ETD03', 'ETD04']);
  const shown = ctx.CARDS.filter(function (c) { return codes.indexOf(c.set) !== -1; }).map(function (c) { return c.set; });
  assert.deepEqual(shown, ['ETD03', 'ETD04']);

  const eaFilter = ctx.FILTER_SETS.filter(function (x) { return x.key === 'ea'; })[0];
  const chips = eaFilter.products.filter(function (p) { return ctx.productHasCards(p.code); }).map(function (p) { return p.code; });
  assert.deepEqual(plain(chips), ['ETD03', 'ETD04'], 'the empty booster is not a product chip');
  assert.match(appFunction('syncSetChips'), /productHasCards\(p\.code\)/);

  ctx.filters.exps = { ea: true };
  ctx.filters.sets = {};
  assert.equal(ctx.soonMsg(), '');

  ctx.filters.sets = { EBP03: true };
  assert.match(ctx.soonMsg(), /Booster Box has no cards in the app yet/);
  assert.doesNotMatch(ctx.soonMsg(), /Eternal Ascent is not out yet/);

  ctx.filters.exps = { ea: true };
  ctx.filters.sets = { EBP03: true, ETD03: true, ETD04: true };
  ctx.CARDS = [];
  assert.match(ctx.soonMsg(), /Eternal Ascent is not out yet/);
});

test('search for Eternal Ascent opens the trial deck cards, and a set with no cards opens Releases', () => {
  const calls = { group: null, page: '' };
  const card = {
    id: 'ETD03-001', name: 'Kitsun – Determination Ablaze', nameEn: 'Kitsun – Determination Ablaze',
    set: 'ETD03', rare: 'TD', kind: 'Pal', rules: '', rulesEn: '', keywords: [], nameJa: ''
  };
  const ctx = {
    DOP_LOGO: '',
    CARDS: [card],
    SETS: { ETD03: { name: 'Trial Deck · Red · Green' }, ETD04: { name: 'Trial Deck · Blue · Purple' } },
    SEALED: [],
    STATE: { cols: [] },
    _newsList: [],
    _tcgNewsList: [],
    playerToolsOn: function () { return false; },
    imgSrc: function () { return ''; },
    openDetail: function () {},
    openSet: function () {},
    openSealedDetail: function () {},
    openSetGroup: function (sets) { calls.group = sets.slice(); },
    showPage: function (p) { calls.page = p; },
    renderReleases: function () {}
  };
  vm.createContext(ctx);
  vm.runInContext([
    appConstant('SET_ORDER'),
    appConstant('BROWSE_EXPANSIONS'),
    appFunction('fold'),
    appFunction('globalEditDistance'),
    appFunction('globalTextScore'),
    appFunction('cardSearchText'),
    appFunction('globalSearchRows')
  ].join('\n'), ctx);

  const byName = ctx.globalSearchRows('Kitsun');
  assert.equal(byName.filter(function (r) { return r.type === 'Card' && r.title.indexOf('Kitsun') === 0; }).length, 1);

  const bySet = ctx.globalSearchRows('Eternal Ascent');
  const setRow = bySet.filter(function (r) { return r.type === 'Set' && r.title === 'Eternal Ascent'; })[0];
  assert.ok(setRow, 'search lists Eternal Ascent as a set');
  assert.equal(setRow.meta, 'Set progress and missing cards');
  setRow.run();
  assert.deepEqual(plain(calls.group), ['EBP03', 'ETD03', 'ETD04']);

  ctx.BROWSE_EXPANSIONS.push({ name: 'Future Set', upcoming: true, release: 'Mar 1, 2027' });
  calls.group = null;
  const future = ctx.globalSearchRows('Future Set').filter(function (r) { return r.title === 'Future Set'; })[0];
  assert.equal(future.meta, 'Coming soon');
  future.run();
  assert.equal(calls.page, 'releases');
  assert.equal(calls.group, null);

  ctx.openSetGroup = undefined;
  ctx.showPage = function (p) { calls.page = 'guard:' + p; };
  vm.runInContext(appFunction('openSetGroup'), ctx);
  ctx.openSetGroup(undefined);
  assert.equal(calls.page, 'guard:releases');
});
