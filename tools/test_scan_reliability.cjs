'use strict';

// Run with: node tools/test_scan_reliability.cjs
// Full card name matching, and the Android image match that used to auto accept a different card.
// The number repairs themselves live in test_native_scan_numbers.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const catalogue = JSON.parse(read('app', 'src', 'main', 'assets', 'paldeck_cards.json'));
const KT_STORE = read('app', 'src', 'main', 'java', 'app', 'spheredex', 'Store.kt');
const KT_MATCH = read('app', 'src', 'main', 'java', 'app', 'spheredex', 'CardImageMatcher.kt');
const KT_SCAN = read('app', 'src', 'main', 'java', 'app', 'spheredex', 'ScannerActivity.kt');
const KT_MAIN = read('app', 'src', 'main', 'java', 'app', 'spheredex', 'MainActivity.kt');
const SW_RES = read('ios', 'SphereDex', 'SphereDex', 'CardResolver.swift');
const SOURCE = read('src', 'paldeck.html');

function baseOf(number) {
  return String(number).replace(/(?:OSR|SSP|TSR|TSP|SP|SR)$/, '');
}
function nameTokens(name) {
  return String(name).toUpperCase().split(/[^A-Z0-9]+/).filter((t) => t.length >= 4);
}
function nameKey(name) {
  return String(name).toUpperCase().replace(/[^A-Z0-9]+/g, ' ').replace(/ +/g, ' ').trim();
}
function hasWord(cand, token) {
  return (' ' + cand + ' ').includes(' ' + token + ' ');
}
function normalizeText(s) {
  return String(s).toUpperCase().replace(/[^A-Z0-9]+/g, ' ');
}

const seen = new Set();
const nameIndex = [];
const nameKeyCount = {};
for (const card of catalogue.cards) {
  const base = baseOf(card.number);
  if (seen.has(base)) continue;
  seen.add(base);
  const key = nameKey(card.name);
  if (key) nameKeyCount[key] = (nameKeyCount[key] || 0) + 1;
  const toks = nameTokens(card.name);
  if (toks.length) nameIndex.push({ toks, number: card.number, name: card.name, key });
}

function resolveByName(lines) {
  if (!lines.length) return null;
  const candidates = [];
  for (let i = 0; i < lines.length; i++) {
    candidates.push(normalizeText(lines[i]));
    if (i + 1 < lines.length) candidates.push(normalizeText(lines[i] + ' ' + lines[i + 1]));
  }
  let best = null;
  let bestHits = 0;
  let bestScore = 0;
  let bestTok = 0;
  for (const entry of nameIndex) {
    let hits = 0;
    for (const cand of candidates) {
      let h = 0;
      for (const t of entry.toks) if (hasWord(cand, t)) h++;
      if (h > hits) hits = h;
    }
    if (!hits) continue;
    const score = hits / entry.toks.length;
    if (hits > bestHits || (hits === bestHits && score > bestScore)) {
      bestHits = hits;
      bestScore = score;
      best = entry;
      bestTok = entry.toks.length;
    }
  }
  if (!best) return null;
  if ((nameKeyCount[best.key] || 0) > 1) return null;
  if (bestHits >= 2 && bestScore >= 0.5) return best.number;
  if (bestHits >= 1 && bestTok === 1) return best.number;
  return null;
}

test('a shared printed name is not guessed as one card', () => {
  assert.equal(resolveByName(['Soul']), null);
  assert.equal(resolveByName(['Lamball – My First Pal']), null);
  assert.equal(resolveByName(['Jormuntide Ignis – Savage Lava Dragon']), null);
});

test('a unique printed name still resolves, and a word inside another word does not', () => {
  const unique = nameIndex.find((e) => nameKeyCount[e.key] === 1 && e.toks.length >= 2);
  assert.ok(unique, 'catalogue has a unique multi word name');
  assert.equal(resolveByName([unique.name]), unique.number);
  // A fragment of a longer word, and a word that only appears inside another word, are not a card.
  assert.equal(resolveByName(['MOON']), null);
  assert.equal(resolveByName(['LIGHT']), null);
});

test('both native name matchers use whole words and refuse a shared name', () => {
  assert.match(KT_STORE, /fun hasWord\(cand: String, token: String\)/);
  assert.match(KT_STORE, /if \(\(nameKeyCount\[nameKey\(best\.name\)\] \?: 0\) > 1\) return null/);
  assert.doesNotMatch(KT_STORE, /cand\.contains\(t\)/);
  assert.match(SW_RES, /func hasWord\(_ cand: String, _ token: String\)/);
  assert.match(SW_RES, /if \(nameKeyCount\[bestKey\] \?\? 0\) > 1 \{ return nil \}/);
  assert.doesNotMatch(SW_RES, /cand\.range\(of: t\)/);
});

test('Android full card match is 16 by 16 and will not auto add an ambiguous card', () => {
  assert.match(KT_MATCH, /const val HASH_WIDTH = 16/);
  assert.match(KT_MATCH, /const val HASH_HEIGHT = 16/);
  assert.match(KT_MATCH, /const val REJECT_DISTANCE = 40/);
  assert.match(KT_MATCH, /const val AUTO_DISTANCE = 20/);
  assert.match(KT_MATCH, /const val DIFFERENT_BASE_MARGIN = 8/);
  assert.match(KT_MATCH, /private const val FORMAT_VERSION = 3/);
  assert.match(KT_MATCH, /val ambiguous = otherBase - bestDist < DIFFERENT_BASE_MARGIN/);
  assert.match(KT_SCAN, /val clear = !match\.ambiguous && confidence >= FULL_AUTOACCEPT_CONFIDENCE && match\.distance <= AUTO_DISTANCE/);
  assert.match(KT_SCAN, /fun codeStripCrop/);
  assert.match(KT_SCAN, /for \(landscape in booleanArrayOf\(false, true\)\)/);
});

test('an unsure scan lists every card that shares the printed name', () => {
  assert.match(SOURCE, /function scanVariantIds\(card, lowConf\)/);
  assert.match(SOURCE, /if\(lowConf\)/);
  assert.match(SOURCE, /scanBuildVariants\(card, !!lowConf\)/);
});

test('Android asks for camera access only on capture and falls back to photos on denial', () => {
  const chooser = KT_MAIN.slice(KT_MAIN.indexOf('override fun onShowFileChooser'), KT_MAIN.indexOf('addJavascriptInterface('));
  assert.match(chooser, /isCaptureEnabled == true[\s\S]*photoPermissionLauncher\.launch\(Manifest\.permission\.CAMERA\)/);
  assert.match(chooser, /else \{\s*openPicker\(chooserMimes\(params\?\.acceptTypes\)\)/);
  assert.doesNotMatch(chooser, /takePhotoLauncher\.launch/);
  const permission = KT_MAIN.slice(KT_MAIN.indexOf('private val photoPermissionLauncher'), KT_MAIN.indexOf('private fun openPicker'));
  assert.match(permission, /RequestPermission\(\)[\s\S]*if \(fileCallback == null\) return/);
  assert.match(permission, /if \(granted\) newCaptureUri\(\) else null[\s\S]*takePhotoLauncher\.launch\(shot\)[\s\S]*openPicker\(arrayOf\("image\/\*"\)\)/);
});
