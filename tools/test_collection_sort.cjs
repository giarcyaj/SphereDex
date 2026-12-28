'use strict';

// Run with: node tools/test_collection_sort.cjs
// Sorting the collection by value orders PR2026 promos with every other card. Card number, name,
// rarity, cost and owned still sink promos, and Recently added is unchanged.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'paldeck.html'), 'utf8');

function appFunction(name) {
  const at = source.indexOf('function ' + name + '(');
  assert.ok(at !== -1, 'App function exists: ' + name);
  assert.equal(source.indexOf('function ' + name + '(', at + 1), -1, name + ' is defined once');
  let depth = 0, quote = null;
  for (let j = source.indexOf('{', at); j < source.length; j++) {
    const ch = source[j];
    if (quote) { if (ch === '\\') j++; else if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return source.slice(at, j + 1);
  }
  throw new Error('Unterminated ' + name);
}

// A binder where the Lovander promo (EPR-011, about $55) would lead every non-value sort if the
// promo pin were not applied: lowest set index, a name that sorts after only "Aaa", highest rarity
// rank in this list, highest cost, and it is owned. Aaa Promo is the cheap promo that sits in the
// middle by price.
function loadGrid() {
  const filtersDecl = /var filters = \{[^\n]*\};/.exec(source);
  assert.ok(filtersDecl, 'filters declaration');
  const price = { 'EPR-011': 55, 'EBP01-020': 20, 'EPR-001': 12, 'EBP01-010': 4 };
  const owned = { 'EPR-011': true, 'EBP01-020': true };
  const added = { 'EPR-011': 300, 'EBP01-020': 200, 'EPR-001': 200, 'EBP01-010': 100 };
  const card = function(fields) {
    return Object.assign({
      color: 'Red', kind: 'Pal', els: [], keywords: [], name: fields.nameEn
    }, fields);
  };
  const sandbox = {
    CARDS: [
      card({ id: 'EBP01-010', nameEn: 'Mammorest', set: 'EBP01', setIdx: 2, seq: 10, rare: 'C', cost: 3 }),
      card({ id: 'EBP01-020', nameEn: 'Grizzbolt', set: 'EBP01', setIdx: 2, seq: 20, rare: 'U', cost: 4 }),
      card({ id: 'EPR-011', nameEn: 'Lovander', set: 'PR2026', setIdx: 0, seq: 1, rare: 'SR', cost: 9 }),
      card({ id: 'EPR-001', nameEn: 'Aaa Promo', set: 'PR2026', setIdx: 0, seq: 2, rare: 'PR', cost: 1 })
    ],
    wishMode: false, favMode: false, gradedMode: false, collectedMode: false,
    RECENT: {}, SINCE_VISIT: {}, sortDir: 1, ownShowGraded: true,
    RARE_ORDER: { PR: 0, TD: 1, C: 2, U: 3, R: 4, RR: 5, SR: 6 },
    price: price,
    fold: function(s) { return String(s).toLowerCase(); },
    keysOn: function(obj) { return Object.keys(obj).filter(function(k) { return obj[k]; }); },
    setFilterCodes: function() { return []; },
    promoTypeAllows: function() { return true; },
    workMatches: function() { return true; },
    cardMatchesQuery: function() { return false; },
    isWished: function() { return false; },
    isFav: function() { return false; },
    o: function(id) { return { qty: owned[id] ? 1 : 0, graded: [] }; },
    has: function(s) { return s.qty > 0; },
    rawCount: function(n) { return +n || 0; },
    recentIds: function() { return {}; },
    recentFilterOn: function() { return false; },
    sinceVisitOn: function() { return false; },
    addedAt: function(id) { return added[id] || 0; },
    mktOf: function(id) { return price[id] || 0; }
  };
  vm.createContext(sandbox);
  vm.runInContext([filtersDecl[0], appFunction('colMode'), appFunction('staplesOn'), appFunction('visible')].join('\n'), sandbox);
  sandbox.ids = function(sort, dir) {
    vm.runInContext('filters.sort=' + JSON.stringify(sort) + '; sortDir=' + dir + ';', sandbox);
    return vm.runInContext('visible()', sandbox).map(function(c) { return c.id; });
  };
  return sandbox;
}

test('a high value promo sorts with the other cards by value, in both directions', function() {
  const g = loadGrid();
  // Default direction is high to low. Lovander at $55 leads, and the $12 promo sits between
  // the $20 and $4 cards instead of being pinned with Lovander.
  assert.deepEqual(g.ids('value', 1), ['EPR-011', 'EBP01-020', 'EPR-001', 'EBP01-010']);
  assert.deepEqual(g.ids('value', -1), ['EBP01-010', 'EPR-001', 'EBP01-020', 'EPR-011']);

  // The same price does not put the promo last. Set index breaks the tie, the way it does for any card.
  g.price['EPR-001'] = 20;
  assert.deepEqual(g.ids('value', 1), ['EPR-011', 'EPR-001', 'EBP01-020', 'EBP01-010']);
  g.price['EPR-001'] = 12;
});

test('card number, name, rarity, cost and owned still sink promos', function() {
  const g = loadGrid();
  assert.deepEqual(g.ids('num', 1), ['EBP01-010', 'EBP01-020', 'EPR-011', 'EPR-001']);
  assert.deepEqual(g.ids('name', 1), ['EBP01-020', 'EBP01-010', 'EPR-001', 'EPR-011']);
  assert.deepEqual(g.ids('rarity', 1), ['EBP01-020', 'EBP01-010', 'EPR-011', 'EPR-001']);
  assert.deepEqual(g.ids('cost', 1), ['EBP01-020', 'EBP01-010', 'EPR-011', 'EPR-001']);
  assert.deepEqual(g.ids('owned', 1), ['EBP01-020', 'EBP01-010', 'EPR-011', 'EPR-001']);
  // Reverse still flips the whole list, promo group included, as it did before value was exempt.
  assert.deepEqual(g.ids('num', -1), ['EPR-001', 'EPR-011', 'EBP01-020', 'EBP01-010']);
});

test('recently added still keeps a new promo with the cards added in that session', function() {
  const g = loadGrid();
  // Lovander was added last, so it leads. Aaa Promo shares a time with Grizzbolt and still sorts
  // after that card, which is the existing tie break.
  assert.deepEqual(g.ids('recent', 1), ['EPR-011', 'EBP01-020', 'EPR-001', 'EBP01-010']);
});
