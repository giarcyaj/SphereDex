'use strict';

// Run with: node tools/test_pal_art.cjs
// PalDex tiles use PAL_ART (wiki 3D renders). A Pal missing from that map shows text,
// never its trading card. This keeps the gaps from growing in silence.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'paldeck.html'), 'utf8');
const catalogue = JSON.parse(fs.readFileSync(path.join(root, 'app', 'src', 'main', 'assets', 'paldeck_cards.json'), 'utf8'));
const imgDir = path.join(root, 'docs', 'app', 'img');

// Printed Pals with no official full-body render, which show text. Add a name here only when no official render exists, and
// remove it in the same change that adds the file.
const PRINTED_WITHOUT_RENDER = [];
// The same, for Pals with an announced card and no render on the wiki yet.
const UPCOMING_WITHOUT_RENDER = ['Bastigor'];

function jsMap(name) {
  const match = new RegExp('var ' + name + ' = (\\{.*?\\});').exec(source);
  assert.ok(match, name + ' is present');
  return JSON.parse(match[1]);
}

function baseName(card) {
  return String((card && (card.nameEn || card.name)) || '').split(' \u2013 ')[0].trim();
}

function webpInfo(buf) {
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buf.toString('ascii', 8, 12), 'WEBP');
  assert.equal(buf.toString('ascii', 12, 16), 'VP8X', 'Pal renders are extended WebP so the alpha channel survives');
  return {
    alpha: (buf[20] & 0x10) !== 0,
    w: 1 + buf.readUIntLE(24, 3),
    h: 1 + buf.readUIntLE(27, 3)
  };
}

const palArt = jsMap('PAL_ART');
const paldexNo = jsMap('PALDEX_NO');
const printed = [];
for (const card of catalogue.cards) {
  if ((card.kind || '') !== 'Pal') continue;
  const name = baseName(card);
  if (name && !printed.includes(name)) printed.push(name);
}

test('every printed Pal has a 3D render, except the documented wiki gaps', () => {
  const missing = printed.filter((name) => !palArt[name]).sort();
  assert.deepEqual(missing, PRINTED_WITHOUT_RENDER.slice().sort());
  for (const name of PRINTED_WITHOUT_RENDER) {
    assert.ok(paldexNo[name], name + ' is a real Paldex entry');
    assert.equal(palArt[name], undefined);
  }
});

test('every Pal with an announced card has a 3D render, except the documented wiki gaps', () => {
  const feed = JSON.parse(fs.readFileSync(path.join(root, 'docs', 'paldex', 'upcoming-cards.json'), 'utf8'));
  const missing = [...new Set(feed.entries.map((entry) => entry.pal))].filter((name) => !palArt[name]).sort();
  assert.deepEqual(missing, UPCOMING_WITHOUT_RENDER.slice().sort(),
    'run python tools/fetch_pal_art.py, or list a Pal the wiki has no render for');
});

test('each PAL_ART file is a square transparent render named for that Pal', () => {
  const referenced = new Set();
  for (const [name, file] of Object.entries(palArt)) {
    assert.ok(paldexNo[name], name + ' is in PALDEX_NO');
    const slug = name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
    assert.equal(file, 'PAL_' + slug + '.webp');
    const buf = fs.readFileSync(path.join(imgDir, file));
    const info = webpInfo(buf);
    assert.equal(info.w, 288, file);
    assert.equal(info.h, 288, file);
    assert.equal(info.alpha, true, file + ' has no alpha, so it cannot be a cut-out render');
    referenced.add(file);
  }
  const onDisk = fs.readdirSync(imgDir).filter((file) => file.startsWith('PAL_') && file.endsWith('.webp'));
  assert.deepEqual(onDisk.filter((file) => !referenced.has(file)), []);
});

test('palImgSrc uses the render and never the card', () => {
  const match = /function palImgSrc\(g\)\{[^{}]*\}/.exec(source);
  assert.ok(match, 'palImgSrc is present');
  const sandbox = {
    PAL_ART: palArt,
    imgSrc: (card) => 'card:' + card.id
  };
  vm.runInContext(match[0] + '\nthis.palImgSrc = palImgSrc;', vm.createContext(sandbox));
  assert.equal(sandbox.palImgSrc({ name: 'Lamball', hero: { id: 'EBP01-001' } }), 'img/PAL_Lamball.webp');
  assert.equal(sandbox.palImgSrc({ name: 'Mau', hero: { id: 'EPR-027' } }), 'img/PAL_Mau.webp');
  assert.equal(sandbox.palImgSrc({ name: 'Kitsun Noct', hero: { id: 'EBP02-078' } }), 'img/PAL_Kitsun_Noct.webp');
  assert.equal(sandbox.palImgSrc({ name: 'Herbil' }), '');
  assert.equal(sandbox.palImgSrc({ name: 'Herbil', hero: { id: 'EBP01-001' } }), '');
  // The suggestion row used to say "no cards yet" whenever the 3D file was missing, including
  // printed Pals. That label belongs to a Pal with no printings or pending reveals.
  assert.match(source, /palsugno">'\+\(g\.total \|\| sugUp \? "" : "no cards yet"\)/);
  assert.doesNotMatch(source, /hasArt\?"":"no cards yet"/);
});
