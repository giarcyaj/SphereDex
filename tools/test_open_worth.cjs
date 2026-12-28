'use strict';

// Run with: node tools/test_open_worth.cjs
// Opening estimate on booster boxes and packs. The rate is an estimate: pack odds are not published.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'paldeck.html'), 'utf8');
const start = source.indexOf('var OPEN_WORTH = {');
const end = source.indexOf('function sealRrpLineHtml', start);
assert.ok(start > 0 && end > start, 'open worth block is in the source');
const block = source.slice(start, end);

function boot(cards, prices, edition) {
  const sandbox = {
    CARDS: cards,
    SEAL_ED: edition || 'en',
    unitOf: (id) => prices[id] || 0,
    money: (n) => '$' + Number(n).toFixed(2),
    esc: (s) => String(s),
  };
  vm.createContext(sandbox);
  vm.runInContext(block + '\nthis.openWorthEstimate = openWorthEstimate; this.openWorthHtml = openWorthHtml; this.openWorthNote = openWorthNote; this.openWorthBadge = openWorthBadge;\n', sandbox);
  return sandbox;
}

function cards(set, rares) {
  const out = [];
  rares.forEach((rare, i) => {
    out.push({ id: set + '-' + i, set, rare, name: 'Card ' + i });
  });
  return out;
}

test('a pack and a box use the same per card estimate, and a box is 12 packs', () => {
  const list = cards('EBP01', ['C', 'C', 'C', 'C', 'U', 'U', 'U', 'U', 'SR', 'OSR']);
  const prices = {};
  list.forEach((c, i) => { prices[c.id] = c.rare === 'C' || c.rare === 'U' ? 1 : 10; });
  const box = boot(list, prices);
  const pack = box.openWorthEstimate('pack-ebp01');
  const full = box.openWorthEstimate('box-ebp01');
  assert.equal(pack.cards, 7);
  assert.equal(pack.packs, 1);
  assert.equal(pack.low, 7);
  assert.equal(pack.high, 6 * 1 + 10);
  assert.equal(full.packs, 12);
  assert.equal(full.low, pack.low * 12);
  assert.equal(full.high, pack.high * 12);
  assert.equal(full.reprint, false);
});

test('the Japanese edition shows no opening estimate, because the singles book is English', () => {
  const list = cards('EBP01', ['C', 'C', 'C', 'C', 'U', 'U', 'U', 'U', 'SR']);
  const prices = {};
  list.forEach((c) => { prices[c.id] = 3; });
  const en = boot(list, prices, 'en');
  const jp = boot(list, prices, 'jp');
  assert.ok(en.openWorthEstimate('pack-ebp01'));
  assert.equal(jp.openWorthEstimate('box-ebp01'), null);
  assert.equal(jp.openWorthHtml('pack-ebp01'), '');
  assert.equal(jp.openWorthBadge('box-ebp01'), '');
});

test('too few priced cards, a promo pack, and a trial deck say nothing', () => {
  const list = cards('EBP02', ['C', 'C', 'SR']);
  const prices = { 'EBP02-0': 1, 'EBP02-1': 1, 'EBP02-2': 20 };
  const app = boot(list, prices);
  assert.equal(app.openWorthEstimate('pack-bp02'), null);
  assert.equal(app.openWorthEstimate('pr-pack-v1'), null);
  assert.equal(app.openWorthEstimate('td-rb'), null);
});

test('the 2nd edition box is marked as using the prices on file', () => {
  const list = cards('EBP01', ['C', 'C', 'C', 'C', 'U', 'U', 'U', 'U', 'SP']);
  const prices = {};
  list.forEach((c) => { prices[c.id] = 2; });
  const app = boot(list, prices);
  const row = app.openWorthEstimate('box-ebp01-2e');
  assert.equal(row.reprint, true);
  const note = app.openWorthNote(row);
  assert.match(note, /not an official pull rate/);
  assert.match(note, /later printing/);
  assert.equal(/[-\u2010-\u2015\u2212]/.test(note), false, 'user facing note has no dashes');
  const html = app.openWorthHtml('box-ebp01-2e');
  assert.match(html, /If you opened it/);
  assert.match(html, /class="openworth priceui"/);
});

test('an edition change refreshes an open sealed sheet and a closed one stays closed', () => {
  assert.match(source, /_sealDetailId && scrim && scrim\.classList\.contains\("open"\)/);
  assert.match(source, /function closeModal\(\)\{\s+detailGen\+\+; scrim\.classList\.remove\("open"\); _sealDetailId=null;/);
});

test('the sealed sheet and the card show the estimate beside the price', () => {
  assert.match(source, /openWorthHtml\(p\.id\)/);
  assert.match(source, /openWorthBadge\(p\.id\)/);
  assert.match(source, /OPEN_WORTH_PACK = 7/);
});
