'use strict';

// Run with: node tools/test_fade.cjs
// Fade dims cards you do not own. The 3.0.3 restyle left the toggle working and the dim too weak to
// see, and 3.0.5 made Cards ownership follow the Printing filter. These guards keep both honest.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '../src/paldeck.html'), 'utf8');
const bundles = [
  'docs/app/index.html',
  'app/src/main/assets/spheredex.html',
  'ios/SphereDex/SphereDex/Resources/spheredex.html'
].map((rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8'));

function fn(name) {
  const pos = src.indexOf('function ' + name + '(');
  assert.ok(pos >= 0, name);
  for (let end = src.indexOf('}', pos); end >= 0; end = src.indexOf('}', end + 1)) {
    const block = src.slice(pos, end + 1);
    try { new vm.Script('(' + block + ')'); return block; } catch (_) { /* nested block */ }
  }
  throw new Error(name);
}

const CARDS = [
  { id: 'EBP01-001', set: 'EBP01' }, { id: 'EBP01-002', set: 'EBP01' }, { id: 'EBP01-003', set: 'EBP01' },
  { id: 'EBP01-004', set: 'EBP01' }, { id: 'EBP02-001', set: 'EBP02' }
].map((c, i) => Object.assign({ name: c.id, color: 'Red', kind: 'Pal', rare: 'C', els: [], keywords: [], setIdx: 0, seq: i }, c));

function app(own, mode) {
  const ctx = {
    CARDS, own: own || {}, SETTINGS: { noFade: false }, STATE: { active: 'main' },
    filters: { q: '', colors: {}, els: {}, kinds: {}, work: {}, rares: {}, keywords: {}, promos: {}, ed: '', view: 'all', sort: 'num' },
    RAW_KNOWN: ['1', '2', 'jp', 'cn'], RAW_LANGS: { jp: 1, cn: 1 },
    EDITION_SETS: vm.runInNewContext('(' + src.match(/var EDITION_SETS=(\{[^}]*\})/)[1] + ')'),
    wishMode: false, favMode: false, gradedMode: false, collectedMode: mode === 'collected',
    RECENT: {}, colMode: () => mode || 'col', recentOn: () => false,
    isWished: () => false, addedAt: () => 0, wishlistAt: () => 0,
    unitOf: () => 2, mktOf: () => 0, awayClean: (a) => a
  };
  const names = ['o', 'has', 'rawCount', 'rawEditionKey', 'rawCounts', 'awayList', 'editionView', 'editionEntry',
    'viewEntry', 'cardValueMode', 'canEdition'];
  vm.createContext(ctx);
  vm.runInContext(names.map(fn).join('\n'), ctx);
  return ctx;
}

function tileClass(a, card) {
  const nodes = {};
  const node = (sel) => nodes[sel] || (nodes[sel] = { on: {}, addEventListener(k, f) { this.on[k] = f; } });
  const el = {
    className: '', style: { setProperty() {} }, setAttribute() {},
    querySelector: node, innerHTML: ''
  };
  Object.assign(a, {
    document: { createElement: () => el },
    colVar: () => '', elVar: () => '', icon: () => '', activePriceSrc: () => '', isConverted: () => false,
    priceMode: () => 'live', money: String, relTime: () => '', esc: String, artHTML: () => '',
    isLandscapeCard: () => false, tileCaptionRare: () => '', cardFootHTML: () => '', tapTarget: (n) => n,
    printingNote: () => ''
  });
  vm.runInContext(fn('cardEl'), a);
  a.cardEl(Object.assign({ els: [], cost: '', power: '', atk: '' }, card));
  return el.className;
}

const raw = (one, two, un) => ({ qty: one + two + (un || 0), graded: [], rawEditions: { 1: one, 2: two, unknown: un || 0 } });

test('uncollected cards use the strong fade, not a light dim', () => {
  const lockedArt = src.match(/\.card\.locked \.art \{[^}]+\}/);
  const lockedBody = src.match(/\.card\.locked \.cbody \{[^}]+\}/);
  assert.ok(lockedArt, 'locked art rule exists');
  assert.ok(lockedBody, 'locked body rule exists');
  assert.match(lockedArt[0], /grayscale\(1\)/);
  assert.match(lockedArt[0], /brightness\(\.17\)/);
  assert.doesNotMatch(src, /\.card\.locked \.art \{ filter:saturate\(\.78\) brightness\(\.8\)/);
  assert.match(lockedBody[0], /opacity:\.55/);
  bundles.forEach((html, i) => {
    assert.ok(html.includes('.card.locked .art { filter:grayscale(1) brightness(.17) contrast(1.05)'), 'bundle ' + i + ' keeps the strong fade');
    assert.ok(html.includes('.card.locked .cbody { opacity:.55'), 'bundle ' + i + ' dims the caption too');
  });
});

test('Fade on greys a missing card and leaves an owned card in colour', () => {
  const a = app({ 'EBP01-001': raw(1, 0) });
  assert.equal(tileClass(a, CARDS[0]), 'card');
  assert.equal(tileClass(a, CARDS[1]), 'card locked unowned');
});

test('Fade off shows every card in full colour', () => {
  const a = app({ 'EBP01-001': raw(1, 0) });
  a.SETTINGS.noFade = true;
  assert.equal(tileClass(a, CARDS[0]), 'card');
  assert.equal(tileClass(a, CARDS[1]), 'card unowned');
});

test('with no Printing filter, any owned printing counts as collected', () => {
  const a = app({
    'EBP01-001': raw(1, 0),
    'EBP01-002': raw(0, 1),
    'EBP01-003': raw(0, 0, 1),
    'EBP01-004': raw(1, 1)
  });
  assert.equal(tileClass(a, CARDS[0]), 'card');
  assert.equal(tileClass(a, CARDS[1]), 'card');
  assert.equal(tileClass(a, CARDS[2]), 'card');
  assert.equal(tileClass(a, CARDS[3]), 'card');
});

test('the Printing filter fades cards you do not own in that printing', () => {
  const own = {
    'EBP01-001': raw(1, 0),
    'EBP01-002': raw(0, 1),
    'EBP01-003': raw(0, 0, 1),
    'EBP01-004': raw(1, 1)
  };
  const a = app(own);
  a.filters.ed = '2';
  assert.equal(tileClass(a, CARDS[0]), 'card locked unowned', '1st edition only is missing in the 2nd edition view');
  assert.equal(tileClass(a, CARDS[1]), 'card');
  assert.equal(tileClass(a, CARDS[2]), 'card locked unowned', 'copies with no printing chosen are not 2nd edition');
  assert.equal(tileClass(a, CARDS[3]), 'card');
  a.filters.ed = '1';
  assert.equal(tileClass(a, CARDS[0]), 'card');
  assert.equal(tileClass(a, CARDS[1]), 'card locked unowned', '2nd edition only is missing in the 1st edition view');
  assert.equal(tileClass(a, CARDS[2]), 'card locked unowned');
  a.SETTINGS.noFade = true;
  a.filters.ed = '2';
  assert.equal(tileClass(a, CARDS[0]), 'card unowned', 'Fade off still colours a card missing in this printing');
});

test('a graded slab counts for Fade in its own printing', () => {
  const a = app({ 'EBP01-001': { qty: 0, graded: [{ grader: 'PSA', grade: '10', edition: '2' }] } });
  assert.equal(tileClass(a, CARDS[0]), 'card');
  a.filters.ed = '2';
  assert.equal(tileClass(a, CARDS[0]), 'card');
  a.filters.ed = '1';
  assert.equal(tileClass(a, CARDS[0]), 'card locked unowned');
});

test('Collected mode ignores the Printing filter for Fade only when no printing is chosen', () => {
  const a = app({ 'EBP01-002': raw(0, 1) }, 'collected');
  assert.equal(a.editionView(), '');
  assert.equal(tileClass(a, CARDS[1]), 'card');
  a.filters.ed = '1';
  assert.equal(a.editionView(), '1');
  assert.equal(tileClass(a, CARDS[1]), 'card locked unowned');
});

test('Wishlist and Favourites keep the any printing Fade, even if a Printing chip is still set', () => {
  ['wish', 'fav', 'graded'].forEach((mode) => {
    const a = app({ 'EBP01-001': raw(1, 0) }, mode);
    a.filters.ed = '2';
    assert.equal(a.editionView(), '', mode);
    assert.equal(tileClass(a, CARDS[0]), 'card', mode);
  });
});

test('the Fade toggle and the Settings switch both write SETTINGS.noFade and redraw', () => {
  assert.match(src, /<button class="tbtn ghost" id="fadeToggle" type="button" title="Fade uncollected cards"><\/button>/);
  assert.match(src, /id="setNoFade"/);
  assert.match(fn('cardEl'), /var colored = SETTINGS\.noFade \|\| owned;/);
  assert.match(src, /function paintFade\(\)\{ if\(!ftg\) return; ftg\.textContent=SETTINGS\.noFade\?"Fade: off":"Fade: on"; ftg\.classList\.toggle\("on", !SETTINGS\.noFade\); \}/);
  assert.match(src, /ftg\.onclick=function\(\)\{ SETTINGS\.noFade=!SETTINGS\.noFade; saveSettings\(\); paintFade\(\); render\(\);/);
  assert.match(src, /nf\.onchange=function\(\)\{ SETTINGS\.noFade=nf\.checked; saveSettings\(\); paintFade\(\); render\(\); \}/);
});
