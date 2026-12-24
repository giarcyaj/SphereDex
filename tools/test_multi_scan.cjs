'use strict';

// Run with: node tools/test_multi_scan.cjs
// Guards the on-device multi-card photo scan in src/paldeck.html: the section stays inside its
// markers, the four shipped copies match, and the detector / matcher behave on synthetic pixels.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const { test } = require('node:test');

const REPO = path.join(__dirname, '..');
const FILES = {
  src: path.join(REPO, 'src', 'paldeck.html'),
  web: path.join(REPO, 'docs', 'app', 'index.html'),
  android: path.join(REPO, 'app', 'src', 'main', 'assets', 'spheredex.html'),
  ios: path.join(REPO, 'ios', 'SphereDex', 'SphereDex', 'Resources', 'spheredex.html'),
};
const BEGIN = 'MULTI SCAN BEGIN (logic';
const END = 'MULTI SCAN END (logic)';

function readSection(file) {
  const text = fs.readFileSync(file, 'utf8');
  const begin = text.indexOf(BEGIN);
  const end = text.indexOf(END);
  assert.ok(begin >= 0, `${file}: BEGIN marker present`);
  assert.ok(end > begin, `${file}: END marker present after BEGIN`);
  assert.equal(text.indexOf(BEGIN, begin + 1), -1, `${file}: exactly one section`);
  return text.slice(text.lastIndexOf('\n', begin) + 1, end);
}

test('multi-scan logic stays inside its markers in the canonical source', () => {
  const section = readSection(FILES.src);
  assert.match(section, /function detect\(/);
  assert.match(section, /function matchDescriptor\(/);
  assert.match(section, /window\.MULTI_SCAN = MULTI_SCAN/);
});

test('multi-scan definitions never leak outside the marked section', () => {
  const whole = fs.readFileSync(FILES.src, 'utf8');
  const logic = readSection(FILES.src);
  const defs = (text) => (text.match(/\bvar\s+MULTI_SCAN\s*=/g) || []).length;
  assert.equal(defs(logic), 1);
  assert.equal(defs(whole), defs(logic));
});

test('all four shipped copies carry a byte-identical multi-scan section', () => {
  const sections = Object.values(FILES).map(readSection);
  for (let i = 1; i < sections.length; i++) {
    assert.equal(sections[i], sections[0], 'multi-scan section matches the canonical source');
  }
});

function engine() {
  const sandbox = { window: {}, Uint8ClampedArray, Float32Array, Float64Array, Uint8Array, Uint32Array, Int32Array };
  vm.runInContext(readSection(FILES.src) + '\n', vm.createContext(sandbox));
  return sandbox.window.MULTI_SCAN;
}

function photoPicker(bridge) {
  const src = fs.readFileSync(FILES.src, 'utf8');
  const start = src.indexOf('  var resumePhotoScan=');
  const end = src.indexOf('  function paintSeg(', start);
  assert.ok(start > 0 && end > start);
  assert.doesNotMatch(src.match(/<button[^>]*id="qScanBtn"[^>]*>/)[0], /\bhidden\b/);
  const nodes = {};
  function $(id) {
    return nodes[id] ||= {
      hidden:id === 'multiScanScrim', value:'auto', classList:{ remove() {} },
      addEventListener() {}, focus() {}, setAttribute(key, value) { this[key] = value; },
      removeAttribute(key) { delete this[key]; }
    };
  }
  let close;
  const sandbox = {
    $, window:{AndroidScan:bridge},
    openOverlay(fn) { close = fn; },
    dismissOverlay() { close(); }
  };
  vm.runInNewContext(src.slice(start, end), sandbox);
  return $;
}

test('One card is available on web, with binder options confined to Several cards', () => {
  const $ = photoPicker();
  $('qScanBtn').onclick();
  assert.equal($('multiScanScrim').hidden, false);
  assert.equal($('photoSingle')['aria-pressed'], 'true');
  assert.equal($('photoLayoutField').hidden, true);
  $('photoSeveral').onclick();
  assert.equal($('photoLayoutField').hidden, false);
  $('photoSingle').onclick();
  $('multiScanClose').onclick();
  assert.equal($('multiScanScrim').hidden, true);
  $('qMultiBtn').onclick();
  assert.equal($('photoSeveral')['aria-pressed'], 'true');
  assert.equal($('photoLayoutField').hidden, false);
});

test('the app keeps direct live scanning and falls back to a single photo on bridge failure', () => {
  let calls = 0;
  const $ = photoPicker({scan() {
    if (++calls > 1) throw new Error('No camera');
  }});
  $('qScanBtn').onclick();
  assert.equal(calls, 1);
  assert.equal($('multiScanScrim').hidden, true);
  $('qScanBtn').onclick();
  assert.equal($('multiScanScrim').hidden, false);
  assert.equal($('photoSingle')['aria-pressed'], 'true');
});

function fill(rgba, w, h, r, g, b) {
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b; rgba[i * 4 + 3] = 255;
  }
}
function paintCard(rgba, w, x, y, cw, ch, seed) {
  for (let yy = y; yy < y + ch; yy++) {
    for (let xx = x; xx < x + cw; xx++) {
      const i = (yy * w + xx) * 4;
      const n = (xx * 17 + yy * 13 + seed * 40) & 63;
      rgba[i] = 30 + n * 3;
      rgba[i + 1] = 20 + ((seed * 50 + xx) & 80);
      rgba[i + 2] = 70 + ((yy + seed * 15) & 90);
      rgba[i + 3] = 255;
    }
  }
}

test('auto detect finds separated cards in reading order and ignores a flat photo', () => {
  const MS = engine();
  const w = 640, h = 420;
  const rgba = new Uint8ClampedArray(w * h * 4);
  fill(rgba, w, h, 96, 72, 48);
  paintCard(rgba, w, 30, 40, 160, 220, 1);
  paintCard(rgba, w, 240, 36, 160, 220, 2);
  paintCard(rgba, w, 450, 44, 160, 220, 3);
  const quads = MS.detect(rgba, w, h);
  assert.equal(quads.length, 3);
  const centers = quads.map((q) => q.pts.reduce((s, p) => s + p.x, 0) / 4);
  assert.ok(centers[0] < centers[1] && centers[1] < centers[2], 'left to right');
  centers.forEach((cx, i) => {
    const expect = [110, 320, 530][i];
    assert.ok(Math.abs(cx - expect) < 40, `card ${i} center ${cx}`);
  });
  const flat = new Uint8ClampedArray(w * h * 4);
  fill(flat, w, h, 40, 40, 40);
  assert.equal(MS.detect(flat, w, h).length, 0);
});

test('4 pocket and 16 pocket are offered beside 9 and 12', () => {
  const src = fs.readFileSync(FILES.src, 'utf8');
  assert.match(src, /value="binder4"/);
  assert.match(src, /value="binder16"/);
  assert.match(src, /data-layout="b4"/);
  assert.match(src, /data-layout="b16"/);
  assert.match(src, /layout==="b4"/);
  assert.match(src, /layout==="b16"/);
  assert.match(src, /viewMode==="binder4"/);
  assert.match(src, /viewMode==="binder16"/);
});

test('binder grid keeps busy pockets and skips an empty one', () => {
  const MS = engine();
  const w = 900, h = 1200;
  const rgba = new Uint8ClampedArray(w * h * 4);
  fill(rgba, w, h, 16, 16, 18);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      if (r === 1 && c === 1) continue;
      paintCard(rgba, w, 50 + c * 290, 50 + r * 390, 200, 280, r * 3 + c + 1);
    }
  }
  const quads = MS.grid(rgba, w, h, 3, 3);
  assert.equal(quads.length, 8);

  const w4 = 800, h4 = 1000;
  const page4 = new Uint8ClampedArray(w4 * h4 * 4);
  fill(page4, w4, h4, 16, 16, 18);
  paintCard(page4, w4, 40, 40, 320, 420, 1);
  paintCard(page4, w4, 440, 40, 320, 420, 2);
  paintCard(page4, w4, 40, 520, 320, 420, 3);
  const four = MS.grid(page4, w4, h4, 2, 2);
  assert.equal(four.length, 3);

  const w16 = 1200, h16 = 1600;
  const page16 = new Uint8ClampedArray(w16 * h16 * 4);
  fill(page16, w16, h16, 16, 16, 18);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      if (r === 3 && c === 3) continue;
      paintCard(page16, w16, 20 + c * 295, 20 + r * 395, 240, 340, r * 4 + c + 1);
    }
  }
  const sixteen = MS.grid(page16, w16, h16, 4, 4);
  assert.equal(sixteen.length, 15);
});

test('a crop matches its own art, and a different pattern stays unmatched', () => {
  const MS = engine();
  function pattern(seed, w, h) {
    const rgba = new Uint8ClampedArray(w * h * 4);
    paintCard(rgba, w, 0, 0, w, h, seed);
    return rgba;
  }
  const a = pattern(3, 80, 112);
  const b = pattern(9, 80, 112);
  const da = MS.describe(a, 80, 112, false);
  const db = MS.describe(b, 80, 112, false);
  const matrix = new Float32Array(MS.DESC * 2);
  matrix.set(da, 0);
  matrix.set(db, MS.DESC);
  const hit = MS.matchDescriptor(a, 80, 112, matrix, ['EBP01-001', 'EBP01-006'], ['EBP01-001', 'EBP01-006']);
  assert.equal(hit.matched, true);
  assert.equal(hit.id, 'EBP01-001');
  assert.ok(hit.score > 0.9);
  // Same artwork under another printing must not count as a rival card.
  const alt = new Float32Array(MS.DESC * 3);
  alt.set(da, 0);
  alt.set(da, MS.DESC);
  alt.set(db, MS.DESC * 2);
  const same = MS.matchDescriptor(a, 80, 112, alt, ['EBP01-001', 'EBP01-001SR', 'EBP01-006'], ['EBP01-001', 'EBP01-001', 'EBP01-006']);
  assert.equal(same.matched, true);
  assert.equal(same.id === 'EBP01-001' || same.id === 'EBP01-001SR', true);
  const blank = new Uint8ClampedArray(80 * 112 * 4);
  fill(blank, 80, 112, 12, 12, 12);
  const miss = MS.matchDescriptor(blank, 80, 112, matrix, ['EBP01-001', 'EBP01-006'], ['EBP01-001', 'EBP01-006']);
  assert.equal(miss.matched, false);
  assert.equal(miss.id, '');
});

test('one card accepts a tight crop in all four orientations and rejects ambiguous photos', () => {
  const MS = engine();
  const w = 140, h = 196;
  const rgba = new Uint8ClampedArray(w * h * 4);
  const rival = new Uint8ClampedArray(rgba.length);
  paintCard(rgba, w, 0, 0, w, h, 3);
  paintCard(rival, w, 0, 0, w, h, 8);
  const ids = ['EBP01-006', 'EBP01-007'];
  const matrix = new Float32Array(2 * MS.DESC);
  matrix.set(MS.describe(rgba, w, h, false));
  matrix.set(MS.describe(rival, w, h, false), MS.DESC);
  const index = { ids, bases:ids, matrix };
  function clockwise(image) {
    const out = new Uint8ClampedArray(image.rgba.length);
    for (let y = 0; y < image.h; y++) {
      for (let x = 0; x < image.w; x++) {
        const i = (y * image.w + x) * 4;
        out.set(image.rgba.subarray(i, i + 4), (x * image.h + image.h - y - 1) * 4);
      }
    }
    return {rgba:out, w:image.h, h:image.w};
  }
  let image = {rgba, w, h};
  for (let turn = 0; turn < 4; turn++) {
    const result = MS.matchSingle(image, [], index);
    assert.equal(result?.id, ids[0], 'rotation ' + turn * 90);
    image = clockwise(image);
  }
  assert.equal(MS.matchSingle(image, [{}, {}], index), null, 'never pick one of multiple cards');
  const blank = {rgba:new Uint8ClampedArray(rgba.length), w, h};
  assert.equal(MS.matchSingle(blank, [], index), null);
  matrix.set(matrix.subarray(0, MS.DESC), MS.DESC);
  assert.equal(MS.matchSingle(image, [], index), null, 'two different numbers with equally good scores');
});

test('one card uses the detected outline in a larger photo', () => {
  const MS = engine();
  const w = 640, h = 480, rgba = new Uint8ClampedArray(w * h * 4);
  fill(rgba, w, h, 96, 72, 48);
  paintCard(rgba, w, 60, 80, 200, 280, 4);
  const quads = MS.detect(rgba, w, h);
  assert.equal(quads.length, 1);
  const art = MS.warp(rgba, w, h, quads[0].pts, 140, 196);
  const index = {ids:['a'], bases:['a'], matrix:MS.describe(art, 140, 196, false)};
  assert.equal(MS.matchSingle({rgba, w, h}, quads, index)?.id, 'a');
});

test('warp of an upright quad reproduces the source card', () => {
  const MS = engine();
  const w = 200, h = 280;
  const rgba = new Uint8ClampedArray(w * h * 4);
  fill(rgba, w, h, 20, 20, 20);
  paintCard(rgba, w, 20, 20, 160, 224, 4);
  const quad = [{ x: 20, y: 20 }, { x: 180, y: 20 }, { x: 180, y: 244 }, { x: 20, y: 244 }];
  const crop = MS.warp(rgba, w, h, quad, 80, 112);
  let colored = 0;
  for (let i = 0; i < crop.length; i += 4) if (crop[i] > 40) colored++;
  assert.ok(colored > 80 * 112 * 0.5, 'warped crop is the card, not the empty border');
});

// ---- Cards printed on their side (the structures) ----
// The photo finder stands every wide shape up, so the stored description of a wide card has to
// stand up as well. These run the real describeElement and the real finder on small copies of
// real structure cards, with a canvas that turns and scales like a browser's.
const WIDE = ['EBP01-016', 'EBP01-040', 'EBP01-043', 'EBP01-090', 'ETD01-019', 'EBP01-039',
  'EBP01-039SR', 'EBP01-063', 'ETD02-008', 'EBP02-016', 'EBP02-039', 'ETD03-018'];
const wideBase = (id) => id.replace(/SR$/, '');

// Just enough PNG for the fixture: 8 bit palette, not interlaced.
function readPng(file) {
  const buf = fs.readFileSync(file);
  const idat = [];
  let w = 0, h = 0, palette = null;
  for (let at = 8; at < buf.length;) {
    const size = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    const body = buf.subarray(at + 8, at + 8 + size);
    if (type === 'IHDR') {
      w = body.readUInt32BE(0); h = body.readUInt32BE(4);
      assert.deepEqual([body[8], body[9], body[12]], [8, 3, 0], '8 bit palette, not interlaced');
    } else if (type === 'PLTE') palette = body;
    else if (type === 'IDAT') idat.push(body);
    at += size + 12;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const px = Buffer.alloc(w * h);
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (w + 1)];
    for (let x = 0; x < w; x++) {
      const a = x ? px[y * w + x - 1] : 0;
      const b = y ? px[(y - 1) * w + x] : 0;
      const c = x && y ? px[(y - 1) * w + x - 1] : 0;
      const p = a + b - c;
      const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      const add = [0, a, b, (a + b) >> 1, paeth][filter];
      px[y * w + x] = raw[y * (w + 1) + 1 + x] + add;
      const i = (y * w + x) * 4, k = px[y * w + x] * 3;
      rgba[i] = palette[k]; rgba[i + 1] = palette[k + 1]; rgba[i + 2] = palette[k + 2]; rgba[i + 3] = 255;
    }
  }
  return { rgba, w, h };
}
function sample(img, x, y, ch) {
  const cx = Math.max(0, Math.min(img.w - 1.001, x - 0.5)), cy = Math.max(0, Math.min(img.h - 1.001, y - 0.5));
  const x0 = cx | 0, y0 = cy | 0, fx = cx - x0, fy = cy - y0;
  const at = (xx, yy) => img.rgba[(yy * img.w + xx) * 4 + ch];
  return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
}
function resize(img, w, h) {
  const out = { rgba: new Uint8ClampedArray(w * h * 4), w, h };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let ch = 0; ch < 4; ch++) {
    out.rgba[(y * w + x) * 4 + ch] = sample(img, (x + 0.5) * img.w / w, (y + 0.5) * img.h / h, ch);
  }
  return out;
}
let sheet = null;
function wideCards() {
  if (!sheet) {
    const all = readPng(path.join(__dirname, 'fixtures', 'scan', 'wide_cards.png'));
    const w = all.w / 4, h = all.h / 3;
    sheet = {};
    WIDE.forEach((id, n) => {
      const rgba = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) {
        const from = (((n / 4 | 0) * h + y) * all.w + (n % 4) * w) * 4;
        rgba.set(all.rgba.subarray(from, from + w * 4), y * w * 4);
      }
      sheet[id] = { rgba, w, h };
    });
  }
  return sheet;
}

// Runs a function that is nested inside the photo picker, by name, from the shipped source.
function nested(name) {
  const src = fs.readFileSync(FILES.src, 'utf8');
  const start = src.indexOf('    function ' + name + '(');
  const end = src.indexOf('\n    }\n', start);
  assert.ok(start > 0 && end > start, name + ' is defined');
  return src.slice(start, end + 7);
}
function fakeDocument() {
  return { createElement() {
    const canvas = { width: 0, height: 0 };
    let m = [1, 0, 0, 1, 0, 0];
    canvas.getContext = () => ({
      translate(x, y) { m = [m[0], m[1], m[2], m[3], m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; },
      rotate(t) {
        const c = Math.cos(t), s = Math.sin(t);
        m = [m[0] * c + m[2] * s, m[1] * c + m[3] * s, m[2] * c - m[0] * s, m[3] * c - m[1] * s, m[4], m[5]];
      },
      drawImage(img, dx, dy, dw, dh) {
        const out = canvas.px ||= new Uint8ClampedArray(canvas.width * canvas.height * 4);
        const det = m[0] * m[3] - m[1] * m[2];
        for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
          const ux = x + 0.5 - m[4], uy = y + 0.5 - m[5];
          const u = (m[3] * ux - m[2] * uy) / det - dx, v = (m[0] * uy - m[1] * ux) / det - dy;
          if (u < 0 || v < 0 || u >= dw || v >= dh) continue;
          for (let ch = 0; ch < 4; ch++) out[(y * canvas.width + x) * 4 + ch] = sample(img, u * img.w / dw, v * img.h / dh, ch);
        }
      },
      getImageData: () => ({ data: canvas.px || new Uint8ClampedArray(canvas.width * canvas.height * 4) }),
    });
    return canvas;
  } };
}
function describer(MS) {
  const ctx = vm.createContext({ document: fakeDocument(), MULTI_SCAN: MS, Uint8ClampedArray });
  vm.runInContext(nested('describeElement') + '\nthis.describeElement=describeElement;', ctx);
  return (img, wide) => ctx.describeElement({ naturalWidth: img.w, naturalHeight: img.h, ...img }, wide);
}
function wideIndex(MS, ids, squeezed) {
  const describe = describer(MS), cards = wideCards();
  const matrix = new Float32Array(ids.length * MS.DESC);
  // The later sets ship their wide cards squeezed into the portrait tile instead of lying down.
  ids.forEach((id, i) => matrix.set(describe(squeezed ? resize(cards[id], 63, 88) : cards[id], true), i * MS.DESC));
  return { ids, bases: ids.map(wideBase), wide: ids.map(() => true), matrix };
}
// A photo of a card on a plain table, turned by deg. The copies are small, so enlarging one
// smooths it. The grain puts back the fine print the finder looks for.
function tablePhoto(card, deg) {
  const w = 640, h = 640, rgba = new Uint8ClampedArray(w * h * 4);
  const scale = Math.max(card.w, card.h) / 430;
  const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = x + 0.5 - 330, dy = y + 0.5 - 315, i = (y * w + x) * 4;
    const u = (dx * c + dy * s) * scale + card.w / 2, v = (dy * c - dx * s) * scale + card.h / 2;
    const on = u >= 0 && v >= 0 && u < card.w && v < card.h;
    const grain = ((x * 7 + y * 13) % 5) - 2;
    const print = (((x >> 1) * 5 + (y >> 1) * 3) % 7 - 3) * 4;
    for (let ch = 0; ch < 3; ch++) rgba[i + ch] = on ? sample(card, u, v, ch) + print : [122, 124, 128][ch] + grain;
    rgba[i + 3] = 255;
  }
  return { rgba, w, h };
}
function matchBoth(MS, photo, index) {
  const quads = MS.detect(photo.rgba, photo.w, photo.h);
  const several = quads.map((q) => MS.matchDescriptor(MS.warp(photo.rgba, photo.w, photo.h, q.pts, 140, 196),
    140, 196, index.matrix, index.ids, index.bases, index.wide));
  return { quads, several, one: MS.matchSingle(photo, quads, index) };
}

test('a wide card is found lying down, standing up, upside down and tilted', () => {
  const MS = engine();
  for (const squeezed of [false, true]) {
    const index = wideIndex(MS, WIDE, squeezed);
    for (const id of WIDE) {
      for (const deg of squeezed ? [7] : [0, 90, 180, 270, 7]) {
        const at = id + ' at ' + deg + (squeezed ? ', squeezed picture' : '');
        const got = matchBoth(MS, tablePhoto(wideCards()[id], deg), index);
        assert.equal(got.quads.length, 1, at + ': one card seen');
        // EBP01-039 and its SR are the same picture, so either printing is right. The sheet offers both.
        assert.equal(wideBase(got.several[0].id), wideBase(id), at + ': Several cards');
        assert.equal(wideBase(got.one?.id || ''), wideBase(id), at + ': One card');
      }
    }
  }
});

test('a card turned by exactly half a right angle has four corners', () => {
  const MS = engine();
  const index = wideIndex(MS, WIDE);
  for (const id of ['EBP01-016', 'EBP01-063', 'ETD02-008']) for (const deg of [45, 135, 225, 315, 45.3]) {
    const at = id + ' at ' + deg, photo = tablePhoto(wideCards()[id], deg), got = matchBoth(MS, photo, index), pts = got.quads[0].pts;
    for (let i = 0; i < 4; i++) for (let j = 0; j < i; j++) assert.ok(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) > 100, at + ': two corners are one point');
    assert.equal(wideBase(got.several[0].id), id, at);
    assert.equal(wideBase(got.one?.id || ''), id, at + ': One card');
  }
});

test('a wide card that is not in the index is never opened with confidence', () => {
  const MS = engine();
  // The only two outdoor pictures among these twelve. With one gone the other has no rival left,
  // so it may be offered, but only marked for a look. The full catalogue has more to choose from.
  const outdoors = ['EBP01-063', 'ETD02-008'];
  for (const id of WIDE) {
    const index = wideIndex(MS, WIDE.filter((other) => wideBase(other) !== wideBase(id)));
    const got = matchBoth(MS, tablePhoto(wideCards()[id], 0), index);
    assert.equal(got.quads.length, 1, id);
    if (outdoors.includes(id)) {
      assert.ok(!got.several[0].matched || got.several[0].lowConf, id + ' needs a look');
      assert.ok(!got.one || got.one.lowConf, id + ' needs a look');
      continue;
    }
    assert.equal(got.several[0].matched, false, id + ' is not ' + got.several[0].guess);
    assert.equal(got.one, null, id);
  }
});

test('the bare wide layout, a plain rectangle and an empty table are not cards', () => {
  const MS = engine();
  const index = wideIndex(MS, WIDE);
  const real = wideCards()['EBP01-016'];
  function made(paint) {
    const card = { rgba: new Uint8ClampedArray(real.rgba), w: real.w, h: real.h };
    for (let y = 0; y < card.h; y++) for (let x = 0; x < card.w; x++) {
      const to = paint(x, y);
      if (to) card.rgba.set(to, (y * card.w + x) * 4);
    }
    return card;
  }
  // The real frame and rules panel around a flat picture, so only the layout matches.
  const layout = made((x, y) => x > 3 && x < 40 && y > 3 && y < 56 ? [90, 90, 90] : null);
  const halves = made((x) => x < 42 ? [70, 46, 30] : [236, 226, 206]);
  const flat = made(() => [236, 226, 206]);
  for (const [name, card] of Object.entries({ layout, halves, flat })) {
    for (const deg of [0, 90]) {
      const got = matchBoth(MS, tablePhoto(card, deg), index);
      assert.equal(got.several.some((m) => m.matched), false, name);
      assert.equal(got.one, null, name);
    }
  }
  const empty = tablePhoto({ rgba: new Uint8ClampedArray(4), w: 0, h: 0 }, 0);
  assert.equal(matchBoth(MS, empty, index).one, null);
});

test('the outline follows the card when half of it is a quiet panel', () => {
  const MS = engine();
  for (const id of WIDE) {
    for (const deg of [0, 5, -8]) {
      const photo = tablePhoto(wideCards()[id], deg);
      const pts = MS.detect(photo.rgba, photo.w, photo.h)[0].pts;
      // The quad is stood up, so its first corner is the card's bottom left and the next its top left.
      const lean = Math.atan2(pts[2].y - pts[1].y, pts[2].x - pts[1].x) * 180 / Math.PI;
      assert.ok(Math.abs(lean - deg) <= 2, id + ' at ' + deg + ' was outlined at ' + lean.toFixed(1));
    }
  }
});

test('an upright photo scores the same with wide cards marked in the index', () => {
  const MS = engine();
  const w = 140, h = 196, rgba = new Uint8ClampedArray(w * h * 4), rival = new Uint8ClampedArray(w * h * 4);
  paintCard(rgba, w, 0, 0, w, h, 3);
  paintCard(rival, w, 0, 0, w, h, 8);
  const wide = wideIndex(MS, WIDE);
  const ids = ['EBP01-006', 'EBP01-007'].concat(WIDE);
  const matrix = new Float32Array(ids.length * MS.DESC);
  matrix.set(MS.describe(rgba, w, h, false));
  matrix.set(MS.describe(rival, w, h, false), MS.DESC);
  matrix.set(wide.matrix, 2 * MS.DESC);
  const flags = ids.map((id) => WIDE.includes(id));
  assert.deepEqual(MS.matchDescriptor(rgba, w, h, matrix, ids, ids, flags), MS.matchDescriptor(rgba, w, h, matrix, ids, ids));
  assert.equal(MS.matchDescriptor(rgba, w, h, matrix, ids, ids, flags).id, 'EBP01-006');
});

test('the stored index marks structures as wide and is rebuilt from the one phones saved before', async () => {
  const src = fs.readFileSync(FILES.src, 'utf8');
  const saved = {}, seen = [];
  const card = (id, kind) => ({ id, base: id, kind });
  const line = src.match(/  function isLandscapeCard\(c\)\{.*\}\n/)[0];
  function boot() {
    const ctx = vm.createContext({
      CATALOGUE_VERSION: 8, CARDS: [card('EBP01-001', 'Pal'), card('EBP01-016', 'Structure'), card('EBP02-015', 'Structure')],
      MULTI_SCAN: { DESC: 2 }, localArt: (c) => 'img/' + c.id + '.jpg', loadImg: (s) => Promise.resolve(s),
      describeElement: (img, wide) => { seen.push([img, wide]); return [1, 2]; },
      yieldTick: () => Promise.resolve(), Float32Array, Promise,
      idbGet: (key) => Promise.resolve(saved[key] || null), idbPut: (key, value) => { saved[key] = value; },
    });
    vm.runInContext('var multiIndex=null, indexPromise=null;\n' + line
      + ['indexKey', 'cardsForIndex', 'buildIndex', 'ensureIndex'].map(nested).join('') + 'this.ensureIndex=ensureIndex;', ctx);
    return ctx.ensureIndex();
  }
  const flags = [false, true, true];
  // What an installed app has stored: every picture described as if it were upright.
  saved['v1-8-3'] = { ids: ['old'], bases: ['old'], matrix: new Float32Array(2) };
  const built = await boot();
  assert.deepEqual(Array.from(built.ids), ['EBP01-001', 'EBP01-016', 'EBP02-015'], 'the old index is not reused');
  assert.deepEqual(Array.from(built.wide), flags);
  assert.deepEqual(seen.map((s) => s[1]), flags);
  const again = await boot();
  assert.equal(seen.length, 3, 'the second launch reads the saved index');
  assert.deepEqual(Array.from(again.wide), flags, 'and still knows which cards are wide');
  assert.equal(src.split('index.matrix,index.ids,index.bases,index.wide)').length, 3, 'One card and Several cards both use it');
});

test('every bundled picture that is wider than tall belongs to a structure', () => {
  const kinds = {};
  for (const c of JSON.parse(fs.readFileSync(path.join(REPO, 'app', 'src', 'main', 'assets', 'paldeck_cards.json'), 'utf8')).cards) kinds[c.number] = c.kind;
  const dir = path.join(REPO, 'docs', 'app', 'img');
  let lying = 0;
  for (const name of fs.readdirSync(dir)) {
    const id = name.replace(/\.jpg$/, '');
    if (id === name || !kinds[id]) continue;
    const buf = fs.readFileSync(path.join(dir, name));
    let at = 2;
    while (buf[at + 1] < 0xC0 || buf[at + 1] > 0xC2) at += 2 + buf.readUInt16BE(at + 2);
    if (buf.readUInt16BE(at + 7) > buf.readUInt16BE(at + 5)) {
      lying++;
      assert.equal(kinds[id], 'Structure', id + ' lies on its side, so the index has to stand it up');
    }
  }
  assert.ok(lying > 0);
});
