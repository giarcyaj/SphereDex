'use strict';

// Run with node tools/test_edition_mark.cjs
// The scanners tell a 2nd edition by a small "II" printed just before "©PALWORLD". Neither shell can be compiled
// here, so this reads the patterns and the search area out of the Kotlin and Swift files and checks both against
// what is printed on real cards, and against where a card sits on the screen.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const KT = read('app/src/main/java/app/spheredex/EditionDetector.kt');
const SW = read('ios/SphereDex/SphereDex/EditionDetector.swift');

const pattern = (text, re) => { const m = re.exec(text); assert.ok(m, String(re)); return JSON.parse('"' + m[1] + '"'); };
const android = { line: pattern(KT, /MARK_LINE = Regex\("(.*)"\)/), only: pattern(KT, /MARK_ONLY = Regex\("(.*)"\)/), copy: pattern(KT, /COPYRIGHT = Regex\("(.*)"\)/) };
const iphone = { line: pattern(SW, /markLine = "(.*)"/), only: pattern(SW, /markOnly = "(.*)"/), copy: pattern(SW, /copyright = "(.*)"/) };
const num = (text, re) => { const m = re.exec(text); assert.ok(m, String(re)); return Number(m[1]); };

test('both phones use the same patterns', () => assert.deepEqual(android, iphone));

test('the mark is found however OCR reads the two strokes', () => {
  const line = new RegExp(android.line);
  ['II ©PALWORLD', 'II  © PALWORLD', 'II©PALWORLD', 'll ©PALWORLD', 'Il @PALWORLD', '11 OPALWORLD', '|| ©PALWORLD', 'I I ©PALWORLD', 'II PALWORLD', 'II (C)PALWORLD', 'II ©PAlWORLD']
    .forEach((t) => assert.ok(line.test(t), t));
});

test('a 1st edition card is never called a 2nd', () => {
  const line = new RegExp(android.line);
  ['©PALWORLD', '© PALWORLD', 'OPALWORLD', 'PALWORLD', '1 ©PALWORLD', 'I ©PALWORLD', '1100 PALWORLD', '1100 ©PALWORLD', 'III ©PALWORLD', 'Strike 1 ©PALWORLD', 'will ©PALWORLD', 'EBP01-011 ©PALWORLD', 'II', 'Power 11', 'Palworld II', 'II Pal']
    .forEach((t) => assert.ok(!line.test(t), t));
});

test('two strokes alone need the copyright line beside them', () => {
  const only = new RegExp(android.only), copy = new RegExp(android.copy);
  ['II', 'll', '|I', 'I I'].forEach((t) => assert.ok(only.test(t), t));
  ['I', 'III', '110', 'II.', 'HI'].forEach((t) => assert.ok(!only.test(t), t));
  assert.ok(copy.test('©PALWORLD')); assert.ok(!copy.test('Pal Sphere'));
  assert.match(KT, /MARK_ONLY\.matches\(it\.text\.trim\(\)\)[\s\S]*centerY\(\) in c\.top\.\.c\.bottom/);
  assert.match(SW, /let level = mark\.box\.midY >= owner\.box\.minY/);
});

// Where the mark lands in the photo. The guide is 82% of the preview's short side, card shape 400 by 559, never
// taller than 70% of the screen, and centred. Measured on 2nd Edition cards: 83% across and 98% down the card.
const areas = {
  android: { left: num(KT, /LEFT = ([\d.]+)f/), top: num(KT, /TOP = ([\d.]+)f/), bottom: num(KT, /BOTTOM = ([\d.]+)f/) },
  iphone: (() => { const m = /cornerROI = CGRect\(x: ([\d.]+), y: ([\d.]+), width: ([\d.]+), height: ([\d.]+)\)/.exec(SW); assert.ok(m);
    const [x, y, w, h] = m.slice(1).map(Number); assert.ok(Math.abs(x + w - 1) < 1e-9); return { left: x, top: 1 - y - h, bottom: 1 - y }; })()
};
function mark(screen, frame, zoom) {
  let w = Math.min(screen[0], screen[1]) * 0.82, h = w * 559 / 400;
  if (h > screen[1] * 0.7) { h = screen[1] * 0.7; w = h * 400 / 559; }
  const scale = Math.max(screen[0] / frame[0], screen[1] / frame[1]);   // the preview fills the screen
  const at = (across, down) => ({ x: 0.5 + (across - 0.5) * w * zoom / scale / frame[0], y: 0.5 + (down - 0.5) * h * zoom / scale / frame[1] });
  return { mark: at(0.83, 0.98), corner: at(1, 1) };
}
const cases = [
  ['iphone', 'iPhone', [393, 852], [1080, 1920]], ['iphone', 'iPhone SE', [375, 667], [1080, 1920]],
  ['iphone', 'iPad upright', [820, 1180], [1080, 1920]], ['iphone', 'iPad sideways', [1180, 820], [1920, 1080]],
  ['android', 'tall Android', [360, 800], [360, 800]], ['android', 'short Android', [360, 640], [360, 640]]
];

test('a card in the guide has its mark inside the area that is searched', () => {
  cases.forEach(([shell, name, screen, frame]) => [0.85, 1, 1.15].forEach((zoom) => {
    const p = mark(screen, frame, zoom).mark, a = areas[shell];
    assert.ok(p.x - 0.03 > a.left && p.x < 1 && p.y > a.top && p.y < a.bottom, name + ' at ' + zoom + ': ' + JSON.stringify(p));
  }));
});

test('the old search area, the corner of the whole photo, missed it on every phone', () => {
  cases.filter((c) => c[1] !== 'iPad sideways').forEach(([, name, screen, frame]) => {
    const p = mark(screen, frame, 1).mark;
    assert.ok(!(p.x >= 0.7 && p.y >= 0.86), name + ' ' + JSON.stringify(p));
  });
});

test('the number lined up in the short box puts the mark near the middle of the photo', () => {
  Object.values(areas).forEach((a) => assert.ok(a.top <= 0.45 && a.bottom >= 0.55));
});
