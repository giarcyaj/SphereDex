'use strict';

// Run with node tools/test_edition_view.cjs
// 3.0.5: Filters > Printing shows the Cards page as one printing of Dawn of Palpagos, and a quick add follows
// the printing last chosen by hand. The real functions run in a sandbox, so a rename or a rewrite is noticed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const src = fs.readFileSync(path.join(__dirname, '../src/paldeck.html'), 'utf8');

function fn(name) {
  const pos = src.indexOf('function ' + name + '(');
  assert.ok(pos >= 0, name);
  for (let end = src.indexOf('}', pos); end >= 0; end = src.indexOf('}', end + 1)) {
    const block = src.slice(pos, end + 1);
    try { new vm.Script('(' + block + ')'); return block; } catch (_) { /* nested block */ }
  }
  throw new Error(name);
}
const plain = (v) => JSON.parse(JSON.stringify(v));

const CARDS = [
  { id: 'EBP01-001', set: 'EBP01' }, { id: 'EBP01-002', set: 'EBP01' }, { id: 'EBP01-003', set: 'EBP01' },
  { id: 'EBP01-004', set: 'EBP01' }, { id: 'EBP02-001', set: 'EBP02' }
].map((c, i) => Object.assign({ name: c.id, color: 'Red', kind: 'Pal', rare: 'C', els: [], keywords: [], setIdx: 0, seq: i }, c));

function app(own, mode) {
  const ctx = {
    CARDS, own: own || {}, SETTINGS: {}, STATE: {}, saves: 0,
    filters: { q: '', colors: {}, els: {}, kinds: {}, work: {}, rares: {}, keywords: {}, promos: {}, ed: '', view: 'all', sort: 'num' },
    RAW_KNOWN: ['1', '2', 'jp', 'cn'], RAW_LANGS: { jp: 1, cn: 1 },
    EDITION_SETS: vm.runInNewContext('(' + src.match(/var EDITION_SETS=(\{[^}]*\})/)[1] + ')'),
    wishMode: false, favMode: false, gradedMode: false, collectedMode: mode === 'collected', ownShowGraded: true,
    RECENT: {}, SINCE_VISIT: null, RARE_ORDER: {}, sortDir: 1, scope: [], locked: {},
    colMode: () => mode || 'col', recentIds: () => ctx.RECENT, setFilterCodes: () => ctx.scope,
    setFilterAllows: (set, sets) => sets.indexOf(set) !== -1, promoTypeAllows: () => true, staplesOn: () => false,
    workMatches: () => true, isWished: () => false, isFav: () => false, addedAt: () => 0,
    unitOf: () => 2, mktOf: () => 2, deckLockedQty: (id) => ctx.locked[id] || 0, awayClean: (a) => a,
    saveSettings() { ctx.saves++; }
  };
  const names = ['o', 'has', 'rawCount', 'rawEditionKey', 'rawEditionLabel', 'rawCounts', 'rawKnownTotal', 'setRawCounts',
    'changeRaw', 'awayList', 'editionView', 'editionEntry', 'viewEntry', 'copiesOf', 'extraCopies', 'editionExtras',
    'cardValueMode', 'canEdition', 'defaultEditionFor', 'rememberEdition', 'rememberedEdition', 'addEditionFor',
    'plusEdition', 'editionNote', 'scanEditionOf', 'fold', 'keysOn', 'recentFilterOn', 'sinceVisitOn', 'visible',
    'editionCountText', 'editionEmptyMsg'];
  vm.createContext(ctx);
  vm.runInContext(names.map(fn).join('\n'), ctx);
  return ctx;
}
const ids = (a) => plain(a.visible().map((c) => c.id));
const raw = (one, two, un) => ({ qty: one + two + (un || 0), graded: [], rawEditions: { 1: one, 2: two, unknown: un || 0 } });

test('Owned and Missing mean the chosen printing, and only reprinted sets are listed', () => {
  const a = app({ 'EBP01-001': raw(2, 0), 'EBP01-002': raw(1, 1), 'EBP01-003': raw(0, 3), 'EBP02-001': { qty: 4, graded: [] } });
  assert.equal(ids(a).length, 5, 'no printing chosen changes nothing');
  a.filters.ed = '2';
  assert.deepEqual(ids(a), ['EBP01-001', 'EBP01-002', 'EBP01-003', 'EBP01-004']);
  a.filters.view = 'owned';
  assert.deepEqual(ids(a), ['EBP01-002', 'EBP01-003']);
  a.filters.view = 'missing';
  assert.deepEqual(ids(a), ['EBP01-001', 'EBP01-004']);
  a.filters.ed = '1';
  assert.deepEqual(ids(a), ['EBP01-003', 'EBP01-004']);
});

test('a graded slab counts for its own printing, in Cards and in Collected', () => {
  const own = { 'EBP01-001': { qty: 1, edition: '1', graded: [{ grader: 'PSA', grade: '10', value: 50, edition: '2' }] } };
  const a = app(own); a.filters.ed = '2'; a.filters.view = 'owned';
  assert.deepEqual(ids(a), ['EBP01-001']);
  const b = app(own, 'collected'); b.filters.ed = '2';
  assert.deepEqual(ids(b), ['EBP01-001']);
  b.ownShowGraded = false;
  assert.deepEqual(ids(b), [], 'slabs switched off leaves no 2nd edition copy to show');
  b.filters.ed = '1';
  assert.deepEqual(ids(b), ['EBP01-001']);
});

test('the view is a copy, so painting a printing can never change what is saved', () => {
  const own = { 'EBP01-002': Object.assign(raw(1, 2), { graded: [{ edition: '1' }], away: [{ grader: 'PSA', ed: '1' }] }) };
  const a = app(own); a.visible();   // o() fills in the usual blanks for every card first
  const before = JSON.stringify(own); a.filters.ed = '2';
  const s = a.viewEntry('EBP01-002');
  assert.equal(s.qty, 2); assert.equal(s.graded.length, 0); assert.equal(s.away.length, 0);
  s.qty = 99; s.graded.push({}); s.rawEditions['2'] = 99;
  a.visible();
  assert.equal(JSON.stringify(own), before);
});

test('the total on a tile and the total sort use only that printing', () => {
  const a = app({ 'EBP01-001': raw(9, 1), 'EBP01-002': raw(0, 3) });
  a.filters.ed = '2'; a.filters.sort = 'total'; a.filters.view = 'owned';
  assert.deepEqual(ids(a), ['EBP01-002', 'EBP01-001']);
  assert.equal(a.cardValueMode('EBP01-001', undefined, null, a.viewEntry('EBP01-001')), 2);
  assert.equal(a.cardValueMode('EBP01-001'), 20);
});

test('extras of a printing never exceed the copies free after decks', () => {
  const a = app({ 'EBP01-001': raw(4, 3), 'EBP01-002': raw(4, 1), 'EBP01-003': raw(1, 3) });
  a.locked = { 'EBP01-001': 4, 'EBP01-003': 3 };
  a.filters.ed = '2'; a.filters.view = 'extras';
  assert.deepEqual(ids(a), ['EBP01-001']);
});

test('the recently added filter needs a copy of that printing', () => {
  const a = app({ 'EBP01-001': raw(1, 0), 'EBP01-002': raw(0, 1) });
  a.RECENT = { 'EBP01-001': 1, 'EBP01-002': 1 }; a.filters.view = 'recent'; a.filters.ed = '2';
  assert.deepEqual(ids(a), ['EBP01-002']);
});

test('the printing is ignored on Wishlist, Favourites and Graded', () => {
  ['wish', 'fav', 'graded'].forEach((m) => { const a = app({}, m); a.filters.ed = '2'; assert.equal(a.editionView(), ''); });
  const a = app({}); a.filters.ed = 'jp'; assert.equal(a.editionView(), '');
});

test('the count line names the printing and mentions copies with no printing chosen', () => {
  const a = app({ 'EBP01-001': raw(0, 1), 'EBP01-002': raw(0, 0, 2) });
  a.filters.ed = '2';
  assert.equal(a.editionCountText(a.visible(), 'x'), '1 of 4 collected in 2nd edition. 1 card in your collection has copies with no printing chosen');
  a.filters.view = 'missing';
  assert.match(a.editionCountText(a.visible(), 'x'), /^3 cards missing in 2nd edition\. /);
  a.own['EBP01-002'] = raw(1, 0);
  a.filters.view = 'owned';
  assert.equal(a.editionCountText(a.visible(), 'x'), '1 card collected in 2nd edition');
});

test('an empty view says why', () => {
  const a = app({}); a.filters.ed = '2'; a.scope = ['EBP02'];
  assert.match(a.editionEmptyMsg(), /one printing so far/);
  a.scope = ['EBP01']; a.filters.view = 'owned';
  assert.match(a.editionEmptyMsg(), /No 2nd edition cards yet/);
  a.own['EBP01-001'] = raw(0, 1);
  assert.equal(a.editionEmptyMsg(), '', 'another filter hid them, so the ordinary message stands');
});

test('a quick add follows the printing last chosen by hand', () => {
  const a = app({}), c = CARDS[0], other = CARDS[4];
  assert.equal(a.plusEdition(c, undefined), '1');
  a.rememberEdition(c, '2');
  assert.deepEqual(plain(a.SETTINGS.addEditions), { EBP01: '2' }); assert.equal(a.saves, 1);
  a.rememberEdition(c, '2'); assert.equal(a.saves, 1, 'no save when nothing changed');
  assert.equal(a.addEditionFor(c), '2');
  assert.equal(a.plusEdition(c, raw(3, 0)), '2', 'a new box of 2nd edition on top of a 1st edition set');
  assert.equal(a.plusEdition(c, { qty: 2, edition: 'jp' }), 'jp', 'a Japanese only card keeps adding Japanese');
  assert.equal(a.addEditionFor(other), null, 'a set with one printing is untouched');
  a.rememberEdition(c, 'jp'); a.rememberEdition(c, 'unknown'); a.rememberEdition(other, '1');
  assert.deepEqual(plain(a.SETTINGS.addEditions), { EBP01: '2' }, 'only a 1st or 2nd edition choice is remembered');
  a.rememberEdition(c, '1');
  assert.equal(a.plusEdition(c, raw(0, 2)), '1');
});

test('2nd edition boosters say nothing about a trial deck card', () => {
  const a = app({}), deck = { id: 'ETD01-001', set: 'ETD01' };
  a.rememberEdition(CARDS[0], '2');
  assert.equal(a.addEditionFor(deck), null);
  assert.equal(a.plusEdition(deck, undefined), null);
  assert.equal(a.editionNote([CARDS[0], deck]), ' · mixed printings');
  a.rememberEdition(deck, '1');
  assert.deepEqual(plain(a.SETTINGS.addEditions), { EBP01: '2', ETD01: '1' });
  a.SETTINGS.addEditions = 'broken';
  assert.equal(a.addEditionFor(CARDS[0]), '1', 'a damaged setting falls back to the default');
});

test('with nothing chosen yet, + keeps to the printing already held', () => {
  const a = app({});
  assert.equal(a.plusEdition(CARDS[0], raw(0, 2)), '2');
  assert.equal(a.plusEdition(CARDS[0], raw(1, 2)), '1');
});

test('the scan sheet trusts a II mark, and otherwise the remembered printing', () => {
  const a = app({}), c = CARDS[0];
  assert.equal(a.scanEditionOf(1, c), '1');
  assert.equal(a.scanEditionOf(2, c), '2');
  a.SETTINGS.addEditions = { EBP01: '2' };
  assert.equal(a.scanEditionOf(1, c), '2', '1 only means no mark was read');
  a.SETTINGS.addEditions = { EBP01: '1' };
  assert.equal(a.scanEditionOf(2, c), '2');
  assert.equal(a.scanEditionOf('jp', c), 'jp');
  assert.equal(a.scanEditionOf(1, CARDS[4]), 'en');
});

test('every add says which printing it used', () => {
  const a = app({});
  assert.equal(a.editionNote([CARDS[0]], '2'), ' · 2nd edition');
  assert.equal(a.editionNote([CARDS[0]]), ' · 1st edition');
  assert.equal(a.editionNote([CARDS[0]], 'unknown'), '');
  assert.equal(a.editionNote([CARDS[4]], '2'), '');
  assert.equal(a.editionNote([CARDS[0], CARDS[4]]), ' · Dawn of Palpagos as 1st edition');
});

test('the wiring: chips, badge, resets, minus and remembered picks', () => {
  assert.match(src, /<div class="chiprow" id="edChips" hidden><span class="grouplab">Printing<\/span><\/div>/);
  const resets = src.match(/filters\.exps=\{\}; filters\.sets=\{\};[^\n]*/g);
  assert.ok(resets.length >= 7);
  resets.forEach((line) => assert.match(line, /filters\.ed="";/, 'every reset clears the printing'));
  assert.match(fn('updateFilterCount'), /editionView\(\)\) n\+\+/);
  assert.match(src, /\$\("addEdition"\)\.onchange=function\(\)\{ edPicked=true; \}/);
  assert.match(src, /if\(scanState\.edPicked\) rememberEdition\(card, ed\);/);
  assert.doesNotMatch(src, /EBP01_SECOND_RELEASED/);
});

// Builds the real tile on a tiny stand in for the DOM and presses its real buttons, handing each the click event
// the way a browser does. An early build named the printing "ev", which the event then hid.
function tile(a, card) {
  const nodes = {};
  const node = (sel) => nodes[sel] || (nodes[sel] = { on: {}, addEventListener(k, f) { this.on[k] = f; }, click() { (this.on.click || (() => {}))({ stopPropagation() {} }); } });
  const calls = { chosen: [], patched: 0, opened: 0, notes: [] };
  Object.assign(a, {
    document: { createElement: () => ({ style: { setProperty() {} }, setAttribute() {}, querySelector: node }) },
    $: node, STATE: { active: 'main' }, addDestination: () => ({ id: 'main', own: a.own }),
    addToChosen: (c, ed) => calls.chosen.push(ed), patchCard() { calls.patched++; }, openDetail() { calls.opened++; },
    addedToast: (col, ch, n, r, note) => calls.notes.push(note), beforeAdd: () => [], save() {}, toast() {},
    colVar: () => '', elVar: () => '', icon: () => '', activePriceSrc: () => '', isConverted: () => false, priceMode: () => 'live',
    money: String, wishMode: false, relTime: () => '', wishlistAt: () => 0, esc: String, artHTML: () => '', isLandscapeCard: () => false,
    tileCaptionRare: () => '', cardFootHTML: () => '', tapTarget: (n) => n, recentOn: () => false
  });
  vm.runInContext(fn('cardEl'), a);
  a.cardEl(Object.assign({ els: [], cost: '', power: '', atk: '' }, card));
  return { plus: () => node('.plus').click(), minus: () => node('.minus').click(), calls };
}
const counts = (a, id) => { const b = plain(a.rawCounts(a.own[id])); return [b['1'], b['2'], b.unknown]; };

test('the real + and - buttons add and remove the printing on show', () => {
  const a = app({ 'EBP01-001': raw(2, 1), 'EBP01-002': raw(3, 0) });
  a.filters.ed = '2';
  let t = tile(a, CARDS[0]); t.plus();
  assert.deepEqual(counts(a, 'EBP01-001'), [2, 2, 0]);
  assert.deepEqual(t.calls.notes, [' · 2nd edition']);
  t = tile(a, CARDS[0]); t.minus();
  assert.deepEqual(counts(a, 'EBP01-001'), [2, 1, 0]);
  assert.equal(t.calls.opened, 0, 'the view already says which printing goes');
  t = tile(a, CARDS[1]); t.minus(); t.plus();
  assert.deepEqual(counts(a, 'EBP01-002'), [3, 0, 0], 'none of this printing, so - does nothing');
  assert.deepEqual(plain(t.calls.chosen), ['2'], 'the first copy carries the printing on show');
});

test('with no printing chosen the buttons behave as they always have', () => {
  const a = app({ 'EBP01-001': raw(2, 1), 'EBP01-002': raw(3, 0) });
  let t = tile(a, CARDS[0]); t.minus();
  assert.deepEqual(counts(a, 'EBP01-001'), [2, 1, 0], 'two printings held, so - asks which');
  assert.equal(t.calls.opened, 1);
  t = tile(a, CARDS[1]); t.minus();
  assert.deepEqual(counts(a, 'EBP01-002'), [2, 0, 0]);
  t.plus();
  assert.deepEqual(counts(a, 'EBP01-002'), [3, 0, 0]);
  a.SETTINGS.addEditions = { EBP01: '2' }; t.plus();
  assert.deepEqual(counts(a, 'EBP01-002'), [3, 1, 0], 'and + follows the remembered printing');
  t = tile(a, CARDS[2]); t.plus();
  assert.deepEqual(plain(t.calls.chosen), [''], 'the first copy leaves the choice to addToChosen');
});

test('trades, prizes and trial decks do not borrow the remembered printing', () => {
  ['tradeApplyToOwn', 'addEventPrize', 'addTrialDeck'].forEach((n) => assert.doesNotMatch(fn(n), /addEditionFor|plusEdition/, n));
});

test('the note counts slabs with no printing, and a one printing set just says so', () => {
  const a = app({ 'EBP01-001': raw(0, 0, 2), 'EBP01-002': { qty: 0, graded: [{ grader: 'PSA', grade: '10' }] }, 'EBP01-003': { qty: 0, graded: [{ grader: 'PSA', grade: '9', edition: '2' }] } });
  a.filters.ed = '2';
  assert.match(a.editionCountText(a.visible(), 'x'), /\. 2 cards in your collection have copies with no printing chosen$/);
  a.scope = ['EBP02'];
  assert.equal(a.editionCountText(a.visible(), 'x'), 'No cards in 2nd edition');
});

// Found by the 3.0.5 review. Each was reproduced in the real app before it was fixed.
test('the card sheet opened from Collected starts on the printing on show', () => {
  assert.match(src, /editionDefault=\(\(_curPage==="collection" \|\| _curPage==="owned"\) && editionView\(\)\) \|\| addEditionFor\(c\) \|\| "unknown"/);
});

test('Recently added redraws when the last copy of the printing on show goes', () => {
  assert.match(fn('patchCard'), /recentFilterOn\(\) && \(!RECENT\[c\.id\] \|\| \(ev && !has\(shown\)\)\)/);
});

test('a scan switched from a promo to a set card asks for, stores and records a printing', () => {
  const block = src.slice(src.indexOf('if(c){ scanSetCard(c);'), src.indexOf('if(c){ scanSetCard(c);') + 420);
  assert.match(block, /if\(!scanState\.edPicked && scanState\.edition!=="jp"\) scanState\.edition=scanEditionOf\(scanState\.read, c\);/);
  assert.match(block, /paintScan\(\);/);
  assert.match(src, /scanState\.read=edition; scanState\.edition=scanEditionOf\(edition, card\);/, 'a II read on the first match is not lost');
  assert.match(src, /var ed=scanAddEdition\(card, scanState\.edition\);\s*if\(ed===null\) ed=addEditionFor\(card\);/);
});

test('the remembered printing belongs to the person, and Undo takes a wrong pick back', () => {
  assert.match(src, /PERSON_KEYS=\[[^\]]*"addEditions"\]/);
  const make = (all, page) => {
    let undo = null;
    const a = app({}); a.SETTINGS.addEditions = all;
    Object.assign(a, { c: CARDS[0], s: { qty: 0 }, gwork: [], myGen: 1, detailGen: page, edPicked: true, picked: '2', detailEdition: () => a.picked,
      paintAddSummary() {}, refreshAddViews() {}, addedToast: (col, ch, n, back) => { undo = back; }, $: () => ({}), cloneSlab: (g) => g,
      syncAddCondition() {}, renderGrades() {}, updateSum() {}, paintOwn() {}, paintBubbles() {}, setOwnText: () => '' });
    vm.runInContext('var edWas="";' + fn('keepEdition') + fn('afterDetailAdd'), a);
    a.keepEdition(); a.afterDetailAdd({}, [], 1, '');
    return { a, undo: () => undo() };
  };
  let m = make({}, 1); assert.equal(m.a.rememberedEdition(CARDS[0]), '2'); m.undo(); assert.equal(m.a.rememberedEdition(CARDS[0]), '');
  m = make({ EBP01: '1' }, 2); m.undo(); assert.equal(m.a.rememberedEdition(CARDS[0]), '1', 'also when the sheet has been closed');
  m = make({ EBP01: '2' }, 1); m.undo(); assert.equal(m.a.rememberedEdition(CARDS[0]), '2', 'an add that taught nothing takes nothing back');
  m = make({}, 1); m.a.rememberEdition(CARDS[1], '1'); m.undo(); assert.equal(m.a.rememberedEdition(CARDS[0]), '1', 'a choice made since then stays');
});
