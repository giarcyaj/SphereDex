'use strict';

// Run with node tools/test_add_destinations.cjs
// Exercise the real draft, routing and copy Undo code without starting the app.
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

function app() {
  const active = { id: 'a', name: 'Album', own: {} };
  const other = { id: 'b', name: 'Trades', own: {} };
  const draft = { value: 'b' }, quick = { value: 'a' };
  const cards = { 'EBP01-006SR': { id: 'EBP01-006SR' }, 'EBP01-025SSP': { id: 'EBP01-025SSP' } };
  const ctx = {
    active, other, cards, draft, quick,
    STATE: { cols: [active, other], active: 'a' }, SETTINGS: { defaultAddCol: 'b' },
    _curPage: 'collection', ADD_BASE: { a: {}, b: {} }, RAW_LANGS: { jp: 1, cn: 1 },
    RAW_KNOWN: ['1', '2', 'jp', 'cn'], EDITION_SETS: { EBP01: 1 },
    activeCol: () => active, $: id => ({ qBatchCol: draft, qAddCol: quick }[id] || {}),
    defaultEditionFor: () => '1', render() {}, goBack() {}, refreshAddViews() {},
    save() { ctx.saves++; }, saves: 0,
    toast(message, undo) { ctx.last = message; ctx.undo = undo; },
    addToCollection(dest, id, prep, ed) { ctx.applied = [dest, id, ed]; },
    chooseCollection(c) { ctx.asked = c; }
  };
  const functions = ['scanColById', 'addDestination', 'quickDestination', 'addEntry',
    'addSnapshot', 'beforeAdd', 'undoAdd', 'addedToast', 'addGridCopy', 'addToChosen',
    'parseAddList', 'commitAddDraft', 'rawCounts', 'rawEditionKey', 'rawCount',
    'rawKnownTotal', 'setRawCounts', 'changeRaw', 'canEdition', 'rememberedEdition', 'addEditionFor', 'editionNote', 'rawEditionLabel'];
  vm.runInNewContext(src.match(/var ADD_FIELDS=\[[^\]]+\];/)[0] + '\n' + functions.map(fn).join('\n'), ctx);
  return ctx;
}

test('a default destination applies to grid and detail, while an explicit Add selection stays on Add', () => {
  const a = app(), card = a.cards['EBP01-006SR'];
  a.addToChosen(card);
  assert.deepEqual(a.applied, ['b', card.id, '1']);
  assert.equal(a.quickDestination(), a.other);
  a._curPage = 'scan';
  assert.equal(a.quickDestination(), a.active);
  a.SETTINGS.defaultAddCol = 'ask';
  a.addToChosen(card);
  assert.equal(a.asked, card);
  a.SETTINGS.defaultAddCol = 'deleted';
  assert.equal(a.addDestination(), a.active);
  assert.equal(a.addDestination('b'), a.other);
});

test('paste groups duplicate numbers, flags unknowns and makes no changes before confirmation', () => {
  const a = app();
  a.addDraft = a.parseAddList('ebp01-006sr, EBP01-025SSP\nEBP01-006SR x2\n4 EBP01-025SSP\nEBP01-999\nEBP01-006SR x0', a.cards);
  assert.deepEqual(Array.from(a.addDraft.rows, r => r.qty), [3, 5]);
  assert.deepEqual(Array.from(a.addDraft.bad), ['EBP01-999', 'EBP01-006SR x0']);
  assert.equal(a.saves, 0);
  assert.deepEqual(a.other.own, {});
  a.commitAddDraft();
  a.commitAddDraft();
  assert.equal(a.saves, 1);
  assert.deepEqual(a.active.own, {});
  assert.equal(a.other.own['EBP01-006SR'].rawEditions[1], 3);
  assert.equal(a.other.own['EBP01-025SSP'].qty, 5);
  assert.match(a.last, /8 cards to Trades/);
  a.other.own['EBP01-006SR'].notes = 'Keep this note';
  a.undo();
  assert.equal(a.other.own['EBP01-006SR'].qty, 0);
  assert.equal(a.other.own['EBP01-006SR'].notes, 'Keep this note');
  assert.equal(a.other.own['EBP01-025SSP'].qty, 0);
});

test('Undo keeps existing graded copies, paid information and previous addition time intact', () => {
  const a = app();
  const entry = a.other.own.X = { qty: 2, cond: 'Played', addAt: 97,
    paidRaw: { jp: 5 }, graded: [{ grader: 'PSA', grade: '10', cert: '100' }] };
  const saved = JSON.stringify(entry), changes = a.beforeAdd(a.other, ['X']);
  a.changeRaw(entry, 2, 'jp');
  entry.cond = 'Near Mint';
  entry.graded.push({ grader: 'PSA', grade: '8' });
  entry.paidRaw.jp = 9;
  entry.addAt = 111;
  a.addedToast(a.other, changes, 3);
  a.undo();
  assert.equal(JSON.stringify(entry), saved);
});

test('a later edit blocks the entire Undo, and a missing destination cannot receive a draft', () => {
  const a = app();
  a.addDraft = a.parseAddList('EBP01-006SR EBP01-025SSP', a.cards);
  a.draft.value = 'deleted';
  a.commitAddDraft();
  assert.equal(a.saves, 0);
  a.draft.value = 'b';
  a.commitAddDraft();
  a.changeRaw(a.other.own['EBP01-025SSP'], 2, '1');
  a.undo();
  assert.equal(a.other.own['EBP01-025SSP'].qty, 3);
  assert.equal(a.other.own['EBP01-006SR'].qty, 1);
  assert.equal(a.saves, 1);
});
