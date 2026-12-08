'use strict';

// Run with: node tools/test_printings.cjs
// Second printings are fixture data only. The shipped catalogue registers none.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'paldeck.html'), 'utf8');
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
const names = [
  'has', 'ownsForCompletion', 'printView', 'setPrintView', 'printingOrdinal', 'isExtraPrintingCode',
  'printFamily', 'printFamilyCodes', 'printNumber', 'printName', 'printKey', 'printViewMatters',
  'printViewCollapses', 'ownsAnyPrinting', 'viewOwns', 'printKeyTotal', 'collapsePrintings',
  'printingNote', 'printingValueSets', 'setFilterAllows', 'cardsForSetView', 'extraPrintings',
  'ensurePrintingSets', 'migratePrintings', 'registerPrintings', 'mergePrintingTables',
  'mergeCataloguePayload', 'catalogueWorthSaving', 'applyCatalogue', 'storedCatalogue', 'fetchCatalogue',
  'setProgress', 'foldedCards', 'missingItems', 'setSphereCards', 'nextSphereMissingGoal',
  'closestRarityMissingGoal', 'selectedRarityMissingGoal', 'pctOf'
];
const appCode = names.map(appFunction).join('\n');

function freshCards() {
  return [
    { id: 'EBP01-001', name: 'Lamball', set: 'EBP01', color: 'Red', rare: 'C', base: 'EBP01-001', special: false },
    { id: 'EBP01-002', name: 'Cattiva', set: 'EBP01', color: 'Blue', rare: 'C', base: 'EBP01-002', special: false },
    { id: 'EBP01-010', name: 'Foxparks', set: 'EBP01', color: 'Red', rare: 'SR', base: 'EBP01-010', special: true }
  ];
}
function secondPrinting(cards) {
  return cards.map(function (c) {
    return Object.assign({}, c, { id: c.id.replace('EBP01-', 'EBP01P2-'), set: 'EBP01P2', printOf: c.id });
  });
}
function app(opts) {
  opts = opts || {};
  const cards = (opts.cards || freshCards()).map(function (c) { return Object.assign({}, c); });
  const own = opts.own || {};
  const store = Object.assign({}, opts.store || {});
  const setOrder = (opts.setOrder || ['EBP01', 'EBP02']).slice();
  const filterSets = [{ key: 'dop', name: 'Dawn of Palpagos', products: [{ code: 'EBP01', name: 'Booster Box' }] }];
  const calls = { render: 0, browse: 0 };
  const stored = {};
  const sandbox = {
    CARDS: cards,
    own: own,
    SETS: { EBP01: { name: 'Booster · Dawn of Palpagos', short: 'Booster' }, EBP02: { name: 'Legends Awaken', short: 'Booster' } },
    SET_ORDER: setOrder,
    SET_TOTAL: { EBP01: cards.filter(function (c) { return c.set === 'EBP01'; }).length, EBP02: 0 },
    SET_PRINTINGS: opts.printings ? JSON.parse(JSON.stringify(opts.printings)) : {},
    FILTER_SETS: filterSets,
    CATALOGUE_VERSION: opts.catalogueVersion == null ? 7 : opts.catalogueVersion,
    CAT_KEY: 'palvault-catalogue',
    TOTAL: cards.length,
    localStorage: {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(stored, k) ? stored[k] : null; },
      setItem: function (k, v) { stored[k] = String(v); },
      removeItem: function (k) { delete stored[k]; }
    },
    apiBase: function () { return opts.apiBase || ''; },
    fetch: function () { return Promise.resolve({ ok: false, json: function () { return Promise.resolve(null); } }); },
    mkCard: function (row, set) {
      return { id: row[0], name: row[1] || row[0], set: set || row[12] || 'EBP01', setIdx: 0, seq: 1, rare: row[4] || 'C', base: row[0], printOf: row[13] || undefined };
    },
    recountCards: function () {},
    attachCardText: function () {},
    renderHome: function () {},
    renderSealed: function () {},
    syncSetChips: function () {},
    renderReleases: function () {},
    fetchServerPrices: function () {},
    toast: function () {},
    activeCol: function () { return { setSpheres: opts.setSpheres || {} }; },
    SET_SPHERE_TRACKS: opts.tracks || [
      { id: 'EBP01', name: 'Dawn of Palpagos', available: true, sphere: { name: 'Pal Sphere', c: '#3f9fe0' } }
    ],
    filters: { view: opts.view || 'all' },
    calls: calls,
    store: store,
    grid: {},
    lsGet: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    lsSet: function (k, v) { store[k] = String(v); },
    colMode: function () { return opts.mode || 'col'; },
    filterSetOf: function (code) {
      for (let i = 0; i < filterSets.length; i++) {
        if (filterSets[i].products.some(function (p) { return p.code === code; })) return filterSets[i];
      }
      return null;
    },
    render: function () { calls.render++; },
    renderSetBrowse: function () { calls.browse++; },
    paintPrintView: function () {}
  };
  vm.createContext(sandbox);
  vm.runInContext(appCode, sandbox);
  return sandbox;
}
const plain = function (v) { return JSON.parse(JSON.stringify(v)); };
const printingReg = { EBP01: [{ code: 'EBP01P2', n: 2, name: '2nd printing' }] };

test('shipped catalogue has no second printing and the toggle starts hidden', () => {
  assert.match(source, /var SET_PRINTINGS = \{\};/);
  assert.match(source, /id="printViewBrowse" hidden/);
  assert.match(source, /id="printViewGrid" hidden/);
  assert.match(source, />Any printing</);
  assert.match(source, />By printing</);
  // The comment that explains how to add a printing may name an example code.
  // No catalogue row ships one.
  assert.doesNotMatch(source, /\["EBP01P2/);
});

test('one printing looks like today: no toggle, same completion, same entries', () => {
  const a = app({ own: { 'EBP01-001': { qty: 2, mkt: 4, sold: 4, rawEditions: { '1': 2 } }, 'EBP01-010': { qty: 1, mkt: 30, graded: [] } } });
  const before = plain(a.own);
  const order = a.SET_ORDER.slice();
  const products = plain(a.FILTER_SETS);
  assert.equal(a.printViewMatters(), false);
  assert.equal(a.printView(), 'any');
  assert.equal(a.printViewCollapses(), false);
  assert.deepEqual(plain(a.setProgress()), { owned: { EBP01: 2, EBP02: 0 }, tot: { EBP01: 3, EBP02: 0 } });
  assert.equal(a.viewOwns(a.CARDS[0]), true);
  assert.equal(a.viewOwns(a.CARDS[1]), false);
  assert.deepEqual(plain(a.collapsePrintings(a.CARDS).map(function (c) { return c.id; })), ['EBP01-001', 'EBP01-002', 'EBP01-010']);
  assert.equal(a.printingNote(a.CARDS[0]), '');
  assert.deepEqual(plain(a.printingValueSets(['EBP01'])), ['EBP01']);
  a.ensurePrintingSets();
  assert.deepEqual(a.SET_ORDER, order);
  assert.deepEqual(plain(a.FILTER_SETS), products);
  assert.equal(a.migratePrintings(a.own), a.own);
  assert.deepEqual(plain(a.own), before);
});

test('a second printing is its own entry and its own price, and the view does not write either', () => {
  const cards = freshCards().concat(secondPrinting(freshCards()));
  const own = {
    'EBP01-001': { qty: 1, mkt: 3, sold: 3, list: 4, rawEditions: { '1': 1 } },
    'EBP01P2-002': { qty: 2, mkt: 8, sold: 9, list: 11 },
    'EBP01P2-010': { qty: 1, mkt: 40, sold: 44, list: 50 }
  };
  const a = app({ cards: cards, own: own, printings: printingReg });
  const before = plain(a.own);
  assert.equal(a.printViewMatters(), true);
  assert.equal(a.printKey(a.CARDS.find(function (c) { return c.id === 'EBP01P2-001'; })), 'EBP01-001');
  assert.equal(a.printNumber(a.CARDS[0]), 1);
  assert.equal(a.printNumber(a.CARDS.find(function (c) { return c.id === 'EBP01P2-001'; })), 2);
  assert.equal(a.printName(a.CARDS.find(function (c) { return c.set === 'EBP01P2'; })), '2nd printing');
  assert.notEqual(a.own['EBP01-001'], a.own['EBP01P2-002']);
  assert.equal(a.own['EBP01-001'].mkt, 3);
  assert.equal(a.own['EBP01P2-002'].sold, 9);
  assert.equal(a.own['EBP01P2-010'].list, 50);
  assert.equal(a.viewOwns(a.CARDS[0]), true, '1st Lamball is owned');
  assert.equal(a.viewOwns(a.CARDS.find(function (c) { return c.id === 'EBP01-002'; })), true, 'Cattiva counts as owned from the 2nd printing');
  assert.equal(a.ownsForCompletion(a.CARDS.find(function (c) { return c.id === 'EBP01-002'; })), false, 'the 1st printing entry itself is still empty');
  a.setPrintView('by');
  a.setPrintView('any');
  assert.equal(a.store['palvault-print-view'], 'any');
  assert.equal(a.calls.render, 2);
  assert.deepEqual(plain(a.own), before, 'the toggle never changes stored counts or prices');
  assert.equal(a.migratePrintings(a.own), a.own);
  assert.deepEqual(plain(a.own), before, 'migration leaves edition stamps and prices where they are');
});

test('Any printing counts a card once and By printing keeps each set apart', () => {
  const cards = freshCards().concat(secondPrinting(freshCards()));
  const own = {
    'EBP01-001': { qty: 1, mkt: 3, sold: 3 },
    'EBP01P2-002': { qty: 2, mkt: 8, sold: 9 }
  };
  const any = app({ cards: cards, own: own, printings: printingReg, store: { 'palvault-print-view': 'any' } });
  assert.equal(any.printView(), 'any');
  assert.equal(any.setProgress().owned.EBP01, 2);
  assert.equal(any.setProgress().tot.EBP01, 3, 'Lamball, Cattiva and Foxparks, once each');
  assert.equal(any.setProgress().tot.EBP01P2 || 0, 0, 'the later printing is folded into the first set');
  assert.equal(any.printKeyTotal(), 3);
  const shown = any.collapsePrintings(any.CARDS).map(function (c) { return c.id; });
  assert.deepEqual(plain(shown), ['EBP01-001', 'EBP01P2-002', 'EBP01-010']);
  assert.equal(any.printingNote(any.CARDS.find(function (c) { return c.id === 'EBP01-001'; })), '');
  assert.match(any.printingNote(any.CARDS.find(function (c) { return c.id === 'EBP01P2-002'; })), /2nd printing/);
  assert.deepEqual(plain(any.printingValueSets(['EBP01'])), ['EBP01', 'EBP01P2']);
  assert.equal(any.setFilterAllows('EBP01P2', ['EBP01']), true);

  const by = app({ cards: cards, own: plain(own), printings: printingReg, store: { 'palvault-print-view': 'by' } });
  assert.equal(by.printView(), 'by');
  assert.equal(by.printViewCollapses(), false);
  const sp = by.setProgress();
  assert.equal(sp.owned.EBP01, 1);
  assert.equal(sp.tot.EBP01, 3);
  assert.equal(sp.owned.EBP01P2, 1);
  assert.equal(sp.tot.EBP01P2, 3);
  assert.equal(by.viewOwns(by.CARDS.find(function (c) { return c.id === 'EBP01-002'; })), false);
  assert.equal(by.viewOwns(by.CARDS.find(function (c) { return c.id === 'EBP01P2-002'; })), true);
  assert.deepEqual(by.collapsePrintings(by.CARDS).map(function (c) { return c.id; }).length, 6);
  assert.deepEqual(plain(by.printingValueSets(['EBP01'])), ['EBP01']);
  assert.equal(by.setFilterAllows('EBP01P2', ['EBP01']), false);
  assert.equal(by.printingNote(by.CARDS.find(function (c) { return c.id === 'EBP01P2-010'; })), '2nd printing');
  const whole = by.printingValueSets(by.SET_ORDER);
  assert.ok(whole.indexOf('EBP01P2') >= 0, 'the whole collection still prices every printing');
});

test('without printOf the app does not guess that two cards are the same', () => {
  const cards = freshCards().concat(freshCards().map(function (c) {
    return Object.assign({}, c, { id: c.id.replace('EBP01-', 'EBP01P2-'), set: 'EBP01P2' });
  }));
  const a = app({ cards: cards, printings: printingReg, own: { 'EBP01-001': { qty: 1 } } });
  assert.equal(a.setProgress().tot.EBP01, 6);
  assert.equal(a.setProgress().owned.EBP01, 1);
  assert.equal(a.viewOwns(a.CARDS.find(function (c) { return c.id === 'EBP01P2-001'; })), false);
});

test('registering a printing is data, and an empty registry changes nothing', () => {
  const a = app();
  assert.equal(a.registerPrintings(null), 0);
  assert.equal(a.registerPrintings({ EBP01: [{ code: 'EBP01P2', n: 2, name: '2nd printing' }] }), 1);
  assert.equal(a.registerPrintings({ EBP01: [{ code: 'EBP01P2', n: 2, name: '2nd printing' }] }), 0, 'a repeat is not a second copy');
  assert.deepEqual(plain(a.SET_PRINTINGS.EBP01), [{ code: 'EBP01P2', n: 2, name: '2nd printing' }]);
  assert.equal(a.registerPrintings({ EBP01: [{ code: '', n: 2 }, { n: 3 }, 'nope'] }), 0);
  const named = app();
  named.registerPrintings({ EBP01: [{ code: 'EBP01P2', n: 1 }] });
  assert.equal(named.SET_PRINTINGS.EBP01[0].n, 2);
  assert.equal(named.SET_PRINTINGS.EBP01[0].name, undefined, 'a missing official name is not invented');
  const bare = app();
  bare.ensurePrintingSets();
  assert.deepEqual(plain(bare.SET_ORDER), ['EBP01', 'EBP02']);
  const ready = app({ printings: printingReg, cards: freshCards().concat(secondPrinting(freshCards().slice(0, 1))) });
  ready.SET_TOTAL = { EBP01: 99, EBP02: 0 };
  ready.ensurePrintingSets();
  assert.deepEqual(plain(ready.SET_ORDER), ['EBP01', 'EBP01P2', 'EBP02']);
  assert.equal(ready.SET_TOTAL.EBP01, 3, 'the first printing is recounted from the cards');
  assert.equal(ready.SET_TOTAL.EBP01P2, 1, 'a printing added after the totals were built is not left at zero');
  assert.equal(ready.SETS.EBP01P2.name, '2nd printing');
  assert.equal(ready.FILTER_SETS[0].products.some(function (p) { return p.code === 'EBP01P2'; }), true);
  assert.equal(ready.extraPrintings().length, 1);
  const declared = app({ printings: printingReg });
  assert.equal(declared.printViewMatters(), false, 'a registry with no cards does not show the toggle');
  assert.equal(declared.extraPrintings().length, 0);
});

test('a downloaded catalogue keeps printing registrations for the next launch', () => {
  const a = app();
  const prev = {
    version: 8,
    rows: [['EBP01-001', 'Lamball']],
    sets: { EBP01: { name: 'Dawn' } },
    setOrder: ['EBP01'],
    img: { 'EBP01-001': 'img/a.webp' },
    printings: { EBP01: [{ code: 'EBP01P2', n: 2, name: '2nd printing' }] }
  };
  const next = {
    version: 9,
    rows: [['EBP01P2-001', 'Lamball', '', '', '', '', '', '', '', '', '', '', 'EBP01P2', 'EBP01-001']],
    sets: { EBP01P2: { name: '2nd printing' } },
    setOrder: ['EBP01P2'],
    img: { 'EBP01P2-001': 'img/b.webp' }
  };
  const merged = a.mergeCataloguePayload(prev, next);
  assert.equal(merged.version, 9);
  assert.deepEqual(plain(merged.rows.map(function (r) { return r[0]; })), ['EBP01-001', 'EBP01P2-001']);
  assert.equal(merged.sets.EBP01.name, 'Dawn');
  assert.equal(merged.sets.EBP01P2.name, '2nd printing');
  assert.deepEqual(plain(merged.setOrder), ['EBP01', 'EBP01P2']);
  assert.equal(merged.img['EBP01-001'], 'img/a.webp');
  assert.deepEqual(plain(merged.printings.EBP01), [{ code: 'EBP01P2', n: 2, name: '2nd printing' }]);
  const again = a.mergeCataloguePayload(merged, { version: 10, rows: [['EBP01P2-002', 'Cattiva']], printings: { EBP01: [{ code: 'EBP01P2', n: 2, name: '2nd printing' }, { code: 'EBP01P3', n: 1 }] } });
  assert.deepEqual(plain(again.printings.EBP01), [
    { code: 'EBP01P2', n: 2, name: '2nd printing' },
    { code: 'EBP01P3', n: 2 }
  ]);
  assert.equal(again.printings.EBP01[1].name, undefined);
  assert.equal(a.catalogueWorthSaving(0, 0), false);
  assert.equal(a.catalogueWorthSaving(2, 0), true);
  assert.equal(a.catalogueWorthSaving(0, 1), true, 'a printing list for cards already stored is still worth saving');
  const kept = a.mergeCataloguePayload(merged, { version: 10, rows: [['EBP01-002', 'Cattiva']] });
  assert.deepEqual(plain(kept.printings), plain(merged.printings), 'a later payload that says nothing about printings does not drop them');
});

test('a rarity goal counts a card once in Any printing, matching its missing list', () => {
  const cards = [
    { id: 'A', name: 'Lamball', rare: 'SR', set: 'EBP01', kind: 'Pal' },
    { id: 'A2', name: 'Lamball', rare: 'SR', set: 'EBP01P2', printOf: 'A', kind: 'Pal' },
    { id: 'B', name: 'Cattiva', rare: 'C', set: 'EBP01', kind: 'Pal' }
  ];
  const any = app({
    cards: cards,
    own: { A2: { qty: 1, mkt: 12, sold: 12 } },
    printings: printingReg,
    store: { 'palvault-print-view': 'any' }
  });
  any.REWARD_RARES = ['SR', 'C'];
  any.missingChoice = { rarity: 'SR', set: '', pal: '' };
  const picked = any.selectedRarityMissingGoal();
  assert.equal(picked.total, 1);
  assert.equal(picked.remaining, 0);
  assert.equal(picked.items.length, 0);
  assert.equal(any.closestRarityMissingGoal().rare, 'C', 'the owned SR is not still missing');
  const by = app({
    cards: cards,
    own: { A2: { qty: 1, mkt: 12, sold: 12 } },
    printings: printingReg,
    store: { 'palvault-print-view': 'by' }
  });
  by.REWARD_RARES = ['SR', 'C'];
  by.missingChoice = { rarity: 'SR', set: '', pal: '' };
  const split = by.selectedRarityMissingGoal();
  assert.equal(split.total, 2);
  assert.equal(split.remaining, 1);
  assert.equal(split.items.length, 1);
  assert.equal(split.items[0].card.id, 'A');
  assert.equal(by.own.A2.sold, 12);
  assert.equal(by.own.A, undefined, 'the missing first printing was not created');
});

test('both owned printings keep the earlier one on the stepper and mention the other', () => {
  const cards = freshCards().slice(0, 1).concat(secondPrinting(freshCards().slice(0, 1)));
  const a = app({
    cards: cards,
    printings: printingReg,
    own: {
      'EBP01-001': { qty: 1, mkt: 3, sold: 3 },
      'EBP01P2-001': { qty: 4, mkt: 12, sold: 15 }
    }
  });
  const face = a.collapsePrintings(a.CARDS)[0];
  assert.equal(face.id, 'EBP01-001');
  assert.equal(a.own[face.id].sold, 3, 'the tile price is that printing, not a blend');
  assert.equal(a.own['EBP01P2-001'].sold, 15);
  assert.equal(a.printingNote(face), 'Also 2nd printing');
});

function flush() {
  return new Promise(function (resolve) { setImmediate(resolve); });
}

test('a stored catalogue whose version matches the build still registers its printings', () => {
  const cards = freshCards().concat(secondPrinting(freshCards()));
  const a = app({ cards: cards, catalogueVersion: 8 });
  const before = a.CARDS.map(function (c) { return c.id; });
  const res = a.applyCatalogue({
    version: 8,
    rows: [['EBP01P2-099', 'New', '', '', 'C', '', '', '', '', '', '', '', 'EBP01P2', 'EBP01-099']],
    printings: { EBP01: [{ code: 'EBP01P2', n: 2, name: '2nd printing' }] }
  });
  assert.equal(res && res.prints, 1);
  assert.equal(res.added || 0, 0, 'rows at the baked version are not added again');
  assert.deepEqual(a.CARDS.map(function (c) { return c.id; }), before);
  assert.equal(a.SET_PRINTINGS.EBP01[0].code, 'EBP01P2');
  assert.equal(a.printViewMatters(), true);
  assert.ok(a.SET_ORDER.indexOf('EBP01P2') >= 0);
  assert.equal(a.SET_TOTAL.EBP01P2, 3);
  const plainApp = app({ catalogueVersion: 8 });
  const order = plainApp.SET_ORDER.slice();
  const n = plainApp.CARDS.length;
  assert.equal(plainApp.applyCatalogue({ version: 8, rows: [['EBP01-999', 'Ghost']] }), 0);
  assert.equal(plainApp.CARDS.length, n);
  assert.deepEqual(plainApp.SET_ORDER, order);
  assert.deepEqual(plainApp.SET_PRINTINGS, {});
});

test('a newer catalogue with rows still adds the card and the printing', () => {
  const a = app({ catalogueVersion: 7 });
  const res = a.applyCatalogue({
    version: 8,
    rows: [['EBP01P2-001', 'Lamball', '', '', 'C', '', '', '', '', '', '', '', 'EBP01P2', 'EBP01-001']],
    printings: { EBP01: [{ code: 'EBP01P2', n: 2, name: '2nd printing' }] }
  });
  assert.equal(res.added, 1);
  assert.equal(res.prints, 1);
  assert.equal(a.CARDS.some(function (c) { return c.id === 'EBP01P2-001' && c.printOf === 'EBP01-001'; }), true);
  assert.equal(a.own['EBP01-001'], undefined, 'adding a catalogue row does not invent a collection entry');
});

test('a catalogue payload with printings and no card rows is registered and kept', async () => {
  const shapes = [
    { label: 'missing rows' },
    { label: 'empty rows', rows: [] }
  ];
  for (const shape of shapes) {
    const a = app({ catalogueVersion: 7, apiBase: 'https://example.test' });
    const payload = { version: 8, printings: { EBP01: [{ code: 'EBP01P2', n: 2, name: '2nd printing' }] } };
    if (Object.prototype.hasOwnProperty.call(shape, 'rows')) payload.rows = shape.rows;
    a.fetch = function () {
      return Promise.resolve({ ok: true, json: function () { return Promise.resolve(payload); } });
    };
    a.fetchCatalogue();
    await flush();
    assert.equal(a.SET_PRINTINGS.EBP01 && a.SET_PRINTINGS.EBP01[0].code, 'EBP01P2', shape.label);
    const saved = JSON.parse(a.localStorage.getItem('palvault-catalogue'));
    assert.equal(saved.version, 8, shape.label);
    assert.equal(saved.printings.EBP01[0].name, '2nd printing', shape.label);
    assert.equal(a.CARDS.length, 3, shape.label + ' does not invent cards');
    assert.equal(a.SET_ORDER.indexOf('EBP01P2'), -1, shape.label + ' does not add an empty set');
  }
});

test('an up to date catalogue response does not apply printings', async () => {
  const a = app({ catalogueVersion: 7, apiBase: 'https://example.test' });
  a.fetch = function () {
    return Promise.resolve({
      ok: true,
      json: function () { return Promise.resolve({ uptodate: true, printings: printingReg }); }
    });
  };
  a.fetchCatalogue();
  await flush();
  assert.deepEqual(a.SET_PRINTINGS, {});
  assert.equal(a.localStorage.getItem('palvault-catalogue'), null);
});

test('a set sphere still needs the official card when another printing is owned', () => {
  const cards = [
    { id: 'EBP01-001', name: 'Lamball', set: 'EBP01', rare: 'C', kind: 'Pal' },
    { id: 'EBP01P2-001', name: 'Lamball', set: 'EBP01P2', rare: 'C', kind: 'Pal', printOf: 'EBP01-001' }
  ];
  const own = { 'EBP01P2-001': { qty: 1, mkt: 4, sold: 4 } };
  const any = app({ cards: cards, own: own, printings: printingReg, store: { 'palvault-print-view': 'any' } });
  const goal = any.nextSphereMissingGoal();
  assert.ok(goal, 'the official card is still missing');
  assert.equal(goal.total, 1);
  assert.equal(goal.remaining, 1);
  assert.equal(goal.items[0].card.id, 'EBP01-001');
  assert.equal(any.own['EBP01-001'], undefined, 'the sphere list does not create the first printing');
  const by = app({ cards: cards, own: plain(own), printings: printingReg, store: { 'palvault-print-view': 'by' } });
  assert.equal(by.nextSphereMissingGoal().remaining, 1);
  const single = app({ own: { 'EBP01-001': { qty: 1 } } });
  const same = single.nextSphereMissingGoal();
  assert.equal(same.total, 3);
  assert.equal(same.owned, 1);
  assert.equal(same.remaining, 2);
});
