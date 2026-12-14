'use strict';

// Run with: node tools/test_pal_art.cjs
// PalDex tiles use PAL_ART (wiki 3D renders). A printed Pal missing from that map
// falls back to its trading card. This keeps that fallback from growing in silence.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'paldeck.html'), 'utf8');
const catalogue = JSON.parse(fs.readFileSync(path.join(root, 'app', 'src', 'main', 'assets', 'paldeck_cards.json'), 'utf8'));
const imgDir = path.join(root, 'docs', 'app', 'img');

// palworld.wiki.gg has no File:Kitsun Noct.png. The only file is a 128px UI icon,
// which is not the full render the other Pals use. palImgSrc keeps the card until
// a real File:Name.png exists. Drop the name here in the same change that adds it.
const CARD_ART_FALLBACK = ['Kitsun Noct'];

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
  assert.deepEqual(missing, CARD_ART_FALLBACK.slice().sort());
  for (const name of CARD_ART_FALLBACK) {
    assert.ok(paldexNo[name], name + ' is a real Paldex entry');
    assert.equal(palArt[name], undefined);
  }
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

test('palImgSrc uses the render and only then the card', () => {
  const match = /function palImgSrc\(g\)\{[^{}]*\}/.exec(source);
  assert.ok(match, 'palImgSrc is present');
  const sandbox = {
    PAL_ART: palArt,
    imgSrc: (card) => 'card:' + card.id
  };
  vm.runInContext(match[0] + '\nthis.palImgSrc = palImgSrc;', vm.createContext(sandbox));
  assert.equal(sandbox.palImgSrc({ name: 'Lamball', hero: { id: 'EBP01-001' } }), 'img/PAL_Lamball.webp');
  assert.equal(sandbox.palImgSrc({ name: 'Mau', hero: { id: 'EPR-027' } }), 'img/PAL_Mau.webp');
  assert.equal(sandbox.palImgSrc({ name: 'Kitsun Noct', hero: { id: 'EBP02-078' } }), 'card:EBP02-078');
  assert.equal(sandbox.palImgSrc({ name: 'Vixy' }), '');
  // The suggestion row used to say "no cards yet" whenever the 3D file was missing, including
  // printed Pals. That label belongs to a Pal with no printings.
  assert.match(source, /palsugno">'\+\(g\.total\?"":"no cards yet"\)/);
  assert.doesNotMatch(source, /hasArt\?"":"no cards yet"/);
});
