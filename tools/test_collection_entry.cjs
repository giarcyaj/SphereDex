'use strict';

// Run with: node tools/test_collection_entry.cjs
// Collection entry: the quantity stepper stays put from 0 upward, and landscape
// location (Structure) cards show rarity in the caption instead of over the art.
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
function es5(code, label) {
  assert.doesNotMatch(code, /\b(let|const)\s/, label + ': no let or const');
  assert.doesNotMatch(code, /=>/, label + ': no arrow functions');
  assert.doesNotMatch(code, /`/, label + ': no template literals');
  assert.doesNotMatch(code, /\?\.|\?\?|\.includes\(|\.\.\./, label + ': no ?. ?? includes or spread');
}

const names = ['esc', 'rareVar', 'elVar', 'colVar', 'artTint', 'imgURL', 'imgSrc', 'isLandscapeCard', 'tileCaptionRare', 'cardFootHTML', 'artHTML'];
const sb = {
  IMG_BASE: 'https://cards.example/',
  window: { CARD_IMG: { 'EBP02-015': 'img/EBP02-015.jpg', 'EBP01-003': 'img/EBP01-003.jpg' } },
  RARE_NAME: { C: 'Common', U: 'Uncommon', R: 'Rare', SR: 'Super Rare' },
  icon: (n) => '<i data-ic="' + n + '"></i>',
};
test('set and goal shortcuts clear unrelated filters without changing the artwork preference', () => {
  const field = { value: 'previous' }, chips = {querySelector: () => null, querySelectorAll: () => []};
  const g = {
    filters: {q:'previous', staples:{active:true}}, SETTINGS:{noFade:true},
    $: id => id === 'search' ? field : chips, document:{querySelectorAll:() => []},
    clearSinceVisit(){}, syncSetChips(){}, showPage(){}, showCollGrid(){}, render(){},
    filterSetOf: () => ({key:'set', products:['EBP01','ETD01']})
  };
  vm.createContext(g);
  vm.runInContext(['resetCardQuery','openSet','openMissingCollection','openAllCards'].map(appFunction).join('\n'),g);
  g.openSet('EBP01','missing');
  assert.equal(g.filters.q, '');
  assert.equal(field.value, '');
  assert.equal(g.filters.sets.EBP01, true);
  assert.equal(g.filters.view, 'missing');
  assert.equal(g.SETTINGS.noFade, true);
  assert.equal(Object.keys(g.filters.staples).length, 0);
  g.openMissingCollection('Lyleen');
  assert.equal(g.filters.q, 'Lyleen');
  assert.equal(field.value, 'Lyleen');
  assert.equal(g.SETTINGS.noFade, true);
  g.openAllCards();
  assert.equal(g.filters.q, '');
  assert.equal(field.value, '');
  assert.equal(g.filters.view, 'all');
  assert.equal(g.SETTINGS.noFade, true);
});
vm.createContext(sb);
vm.runInContext(names.map(appFunction).join('\n'), sb);
names.forEach((n) => es5(appFunction(n), n));

function foot(owned, qty, wished) {
  return sb.cardFootHTML(owned, qty, !!wished, false);
}
function buttons(html) {
  return Array.from(html.matchAll(/class="(minus|plus|wishbtn|ownbtn)/g)).map((m) => m[1].replace('btn', ''));
}

test('the stepper is in the foot at 0 and at 3, and + stays the same control', () => {
  const zero = foot(false, 0);
  const three = foot(true, 3);
  assert.deepEqual(buttons(zero), ['minus', 'plus', 'wish']);
  assert.deepEqual(buttons(three), ['minus', 'plus', 'own']);
  assert.match(zero, /class="minus"[^>]*disabled/);
  assert.doesNotMatch(three, /disabled/);
  assert.match(zero, /<span>0<\/span>/);
  assert.match(three, /<span>3<\/span>/);
  assert.match(zero, /aria-label="Add one"/);
  assert.match(three, /aria-label="Add one"/);
  // The tick occupies the slot the star already held. It is not a second control beside a new stepper.
  assert.equal(zero.includes('ownbtn'), false);
  assert.equal(three.includes('wishbtn'), false);
  assert.match(source, /cardFootHTML\(owned, s\.qty, wished, hl\)/);
  assert.doesNotMatch(source, /s\.qty>0\?'<div class="qty"/);
  assert.match(source, /if\(!\(s\.qty>0\) && !has\(s\)\)\{ addToChosen\(c, lens\); return; \}/);
});

test('a graded card at 0 still has the stepper, with the collected tick in the side slot', () => {
  const html = foot(true, 0);
  assert.deepEqual(buttons(html), ['minus', 'plus', 'own']);
  assert.match(html, /<span>0<\/span>/);
  assert.match(html, /data-ic="check"/);
  assert.match(html, /disabled/);
});

test('the count box and the list side slot do not change width with the count', () => {
  assert.match(source, /\.cardfoot \{ display:flex; align-items:stretch; min-width:0; min-height:36px;/);
  assert.match(source, /\.qty \{ display:flex; align-items:stretch; flex:1 1 auto; min-width:0;/);
  assert.match(source, /\.qty button \{[^}]*flex:1 1 28px;[^}]*min-width:0;/);
  assert.match(source, /\.qty span \{[^}]*width:2ch; min-width:2ch; flex:0 0 2ch;/);
  assert.doesNotMatch(source, /\.qty \.plus::before/);
  assert.match(source, /\.card \.dateline \{[^}]*height:1\.3em;[^}]*line-height:1\.3em;/);
  assert.match(source, /<div class="dateline">'\+\(dateTag\|\|''\)\+'<\/div>/);
  assert.match(source, /\.card \.datetag \{[^}]*white-space:nowrap;/);
  assert.match(source, /\.grid\.list \.card \.ownbtn, \.grid\.list \.card \.wishbtn \{ flex:none; width:38px;/);
});

const loc = { id: 'EBP02-039SR', name: 'Antique Curtain', kind: 'Structure', rare: 'SR', color: 'Blue', els: [], pic: 'EBP02/EBP02-039SR.png' };
const pal = { id: 'EBP01-003', name: 'Gobfin Ignis', kind: 'Pal', rare: 'R', color: 'Red', els: ['Fire'], pic: 'EBP01/EBP01-003.png' };

test('landscape location tiles put rarity in the caption, not over the art', () => {
  assert.equal(sb.isLandscapeCard(loc), true);
  assert.equal(sb.isLandscapeCard(pal), false);
  const tile = sb.artHTML(loc, false);
  assert.match(tile, /img class="cardimg land"/);
  assert.equal(tile.includes('rgem'), false);
  const cap = sb.tileCaptionRare(loc);
  assert.match(cap, /class="landrare"/);
  assert.match(cap, /background:var\(--r-SR\)/);
  assert.match(cap, />SR</);
  assert.match(cap, /title="Super Rare"/);
  // The sheet still has the corner badge, so opening a card is unchanged.
  const sheet = sb.artHTML(loc, true);
  assert.match(sheet, /class="rgem">SR</);
  assert.match(sheet, /img class="cardimg land"/);
});

test('portrait tiles keep the corner rarity and no caption pill', () => {
  const tile = sb.artHTML(pal, false);
  assert.match(tile, /class="rgem">R</);
  assert.equal(tile.includes(' land'), false);
  assert.equal(sb.tileCaptionRare(pal), '');
});
