'use strict';

// Run with: node tools/test_built_decks.cjs
// Built decks hold their copies: a built deck reserves its cards, other decks count only free copies,
// and Extras skips reserved copies.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'paldeck.html'), 'utf8');

function appFunction(name) {
  const m = new RegExp('\\bfunction\\s+' + name + '\\s*\\(').exec(source);
  assert.ok(m, 'App function exists: ' + name);
  for (let e = source.indexOf('}', m.index); e >= 0; e = source.indexOf('}', e + 1)) {
    const d = source.slice(m.index, e + 1);
    try { new vm.Script('(' + d + ')'); return d; } catch (_) { /* keep looking */ }
  }
  throw new Error('Could not extract ' + name);
}

function make(deckList, own, tools) {
  const state = { decks: deckList };
  const sb = {
    STATE: state,
    byNumberIdx: { CHILLET: {}, LAMBALL: {} },
    activeCol: () => ({ own: own, name: 'Mine' }),
    playerToolsOn: () => tools !== false,
    copiesOf: (s) => (+s.qty || 0) + (Array.isArray(s.graded) ? s.graded.length : 0),
  };
  vm.createContext(sb);
  vm.runInContext(['decks', 'deckBuilt', 'deckLockedQty', 'deckFreeQty', 'deckStock', 'deckMeter', 'setDeckMode', 'extraCopies', 'deckNeedCount', 'deckNeedLabel', 'deckNeedFirstCount', 'mostWantedOwnQty', 'mostWantedRows']
    .map(appFunction).join('\n'), sb);
  return sb;
}

const own = { CHILLET: { qty: 4 } };
const A = () => ({ id: 'a', name: 'A', cards: { CHILLET: 4 } });
const B = () => ({ id: 'b', name: 'B', cards: { CHILLET: 4 } });

test('search and the deck list distinguish owned copies from those free to use', () => {
  const sb = make([{ id: 'a', built: true, cards: { CHILLET: 2 } }, B()], own);
  assert.equal(sb.deckStock(own, 'CHILLET', 'a'), '4 owned');
  assert.equal(sb.deckStock(own, 'CHILLET', 'b'), '4 owned · 2 available');
  assert.equal(sb.deckStock(own, 'LAMBALL', 'b'), '0 owned');
  assert.match(appFunction('renderDecks'), /deckStock\(/);
  assert.match(source, /deckStock\(ownMap,c.id,deck&&deck.id\)/);
});

test('deck counters display the real quantity and never overflow the track', () => {
  const sb = make([], own);
  assert.match(sb.deckMeter('Main deck', 0, 50), /width:0%/);
  assert.match(sb.deckMeter('Main deck', 25, 50), /width:50%/);
  assert.match(sb.deckMeter('Souls', 11, 10), /deckmeter over.*11 .*10.*width:100%/);
});

test('Build, Practice and Events each reveal exactly one workspace and reflect its selection', () => {
  const sb = make([], own);
  const modes = Array.from(source.matchAll(/<button[^>]+aria-controls="(deckBuild|deckPractice|deckPlay)"/g), m => m[1]);
  assert.deepEqual(modes, ['deckBuild', 'deckPractice', 'deckPlay']);
  const panels = Object.fromEntries(modes.map(id => [id, {}]));
  const buttons = modes.map(id => ({ getAttribute: () => id, setAttribute(k, v) { this[k] = v; } }));
  sb.$ = id => panels[id];
  sb.document = { querySelectorAll: () => buttons };
  for (const selected of modes) {
    sb.setDeckMode(selected);
    modes.forEach((id, i) => {
      assert.equal(panels[id].hidden, id !== selected);
      assert.equal(buttons[i]['aria-pressed'], String(id === selected));
    });
  }
});

test('without a built deck, two decks both say Ready to build on 4 copies', () => {
  const sb = make([A(), B()], own);
  assert.equal(sb.deckNeedLabel(A()), 'Ready to build');
  assert.equal(sb.deckNeedLabel(B()), 'Ready to build');
});

test('a built deck reserves its copies so the other deck needs them', () => {
  const a = Object.assign(A(), { built: true });
  const sb = make([a, B()], own);
  assert.equal(sb.deckNeedLabel(a), 'Ready to build');   // never held back by its own reservation
  assert.equal(sb.deckNeedLabel(B()), 'Need 4 cards');
  assert.equal(sb.deckFreeQty(own, 'CHILLET', 'b'), 0);
  assert.equal(sb.deckNeedFirstCount(B().cards, own, 'b'), 1);
});

test('partial reservation leaves the free copies for the other deck', () => {
  const a = Object.assign(A(), { built: true, cards: { CHILLET: 3 } });
  const sb = make([a, B()], own);
  assert.equal(sb.deckFreeQty(own, 'CHILLET', 'b'), 1);
  assert.equal(sb.deckNeedLabel(B()), 'Need 3 cards');
});

test('unbuilding releases the copies', () => {
  const a = A();
  const sb = make([a, B()], own);
  a.built = true;
  assert.equal(sb.deckNeedLabel(B()), 'Need 4 cards');
  delete a.built;
  assert.equal(sb.deckNeedLabel(B()), 'Ready to build');
});

test('Extras skips reserved copies', () => {
  const a = Object.assign(A(), { built: true, cards: { CHILLET: 3 } });
  const sb = make([a], own);
  assert.equal(sb.extraCopies('CHILLET', own.CHILLET), 1);   // 4 owned, 3 held: not an extra
  assert.equal(sb.extraCopies('LAMBALL', { qty: 3 }), 3);
  const sb2 = make([A()], own);
  assert.equal(sb2.extraCopies('CHILLET', own.CHILLET), 4);
});

test('reservations are ignored when Player tools are off', () => {
  const a = Object.assign(A(), { built: true });
  const sb = make([a, B()], own, false);
  assert.equal(sb.deckLockedQty('CHILLET'), 0);
});

test('the Built button exists, a duplicate drops the flag, and copy has no dashes', () => {
  assert.match(source, /id="deckBuilt"/);
  assert.match(source, /delete copy\.built;/);
  assert.match(source, /held by built/);
  assert.doesNotMatch('Mark built Built Deck built, its copies are reserved Copies released held by built deck', /[-–—]/);
});

test('Most wanted counts the gap an unbuilt deck has once a built deck holds the copies', () => {
  const card = { id: 'CHILLET', setIdx: 0, seq: 1 };
  const byId = { CHILLET: card };
  const a = Object.assign(A(), { built: true });
  const b = B();
  const c = Object.assign(B(), { id: 'c' });
  const sb = make([a, b, c], own);
  const rows = sb.mostWantedRows([a, b, c], own, byId);
  assert.equal(rows.decksWithGap, 2);
  assert.equal(rows.rows[0].need, 4);
  const none = sb.mostWantedRows([A(), B(), c], own, byId);
  assert.equal(none.rows.length, 0);
});
