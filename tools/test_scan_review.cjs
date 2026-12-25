'use strict';

// Run with: node tools/test_scan_review.cjs
// Guards the SCAN REVIEW section of src/paldeck.html (the continuous-scan session and its review
// sheet) and exercises its real code in a vm sandbox with a stub DOM, the same approach as
// tools/test_carousel.cjs. The structural tests are the regression guard: the session/review code
// must stay inside its BEGIN/END markers, stay identical across all four shipped copies, and expose
// the SCAN_REVIEW API seam. Collection mutations (changeRaw, save) are stubbed so the tests observe
// exactly what the section asks the rest of the app to do.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const REPO = path.join(__dirname, '..');
const FILES = {
  src: path.join(REPO, 'src', 'paldeck.html'),
  web: path.join(REPO, 'docs', 'app', 'index.html'),
  android: path.join(REPO, 'app', 'src', 'main', 'assets', 'spheredex.html'),
  ios: path.join(REPO, 'ios', 'SphereDex', 'SphereDex', 'Resources', 'spheredex.html'),
};
const BEGIN = { style: 'SCAN REVIEW BEGIN (styles', logic: 'SCAN REVIEW BEGIN (logic' };
const END = { style: 'SCAN REVIEW END (styles)', logic: 'SCAN REVIEW END (logic)' };

function readSection(file, kind) {
  const text = fs.readFileSync(file, 'utf8');
  const begin = text.indexOf(BEGIN[kind]);
  const end = text.indexOf(END[kind]);
  assert.ok(begin >= 0, `${file}: ${kind} BEGIN marker present`);
  assert.ok(end > begin, `${file}: ${kind} END marker present after BEGIN`);
  const again = text.indexOf(BEGIN[kind], begin + 1);
  assert.equal(again, -1, `${file}: exactly one ${kind} section`);
  // Slice from the start of the BEGIN line so the leading `// ====` / `/* ====` stays inside.
  return text.slice(text.lastIndexOf('\n', begin) + 1, end);
}
const srcSection = (kind) => readSection(FILES.src, kind);

// ---- structural guards -------------------------------------------------------------------

test('scan-review CSS and logic stay inside their markers in the canonical source', () => {
  srcSection('style');
  srcSection('logic');
});

test('scan-review definitions never leak outside the marked section', () => {
  const whole = fs.readFileSync(FILES.src, 'utf8');
  const logic = readSection(FILES.src, 'logic');
  const defs = (text) => (text.match(/\bfunction\s+(?:resetScanSession|scanSessionTotal|recordScan|scanRestore|scanMoveVariant|renderScanReview|closeScanReview|openScanReview|refreshScanSessionUI)\s*\(/g) || []).length
    + (text.match(/\bvar\s+scanSession\s*=/g) || []).length
    + (text.match(/\bvar\s+scanReviewScrim\s*=/g) || []).length;
  assert.ok(defs(logic) > 0, 'section actually contains the scan-review definitions');
  assert.equal(defs(whole), defs(logic), 'every scan-review definition lives inside the markers');
});

test('all four shipped copies carry a byte-identical scan-review section', () => {
  // rebuild.py enforces LF-only output and src/paldeck.html is LF (pinned in .gitattributes),
  // so this comparison is exact: any real drift, including line-ending drift, fails here.
  for (const kind of ['style', 'logic']) {
    const sections = Object.values(FILES).map((f) => readSection(f, kind));
    for (let i = 1; i < sections.length; i++) {
      assert.equal(sections[i], sections[0], `${kind} section matches the canonical source`);
    }
  }
});

test('the SCAN_REVIEW API seam stays intact', () => {
  const a = app();
  assert.deepEqual(
    Object.keys(a.window.SCAN_REVIEW).sort(),
    ['assign', 'blocked', 'clear', 'close', 'commit', 'drop', 'moveVariant', 'open', 'record', 'refresh', 'render', 'reset', 'restore', 'session', 'stage', 'total'].sort()
  );
});

// ---- sandbox: run the real section against a stub DOM -------------------------------------

function makeNode(tag) {
  const node = {
    tagName: tag, style: {}, attrs: {}, hidden: false, parentNode: null,
    children: [], _listeners: {}, value: '', textContent: '', _html: '',
    className: '',
    classList: {
      add(c) { if (!node.classList.contains(c)) node.className = (node.className + ' ' + c).trim(); },
      remove(c) { node.className = node.className.split(/\s+/).filter((x) => x && x !== c).join(' '); },
      contains(c) { return node.className.split(/\s+/).includes(c); },
    },
    setAttribute(k, v) { node.attrs[k] = String(v); },
    removeAttribute(k) { delete node.attrs[k]; },
    getAttribute(k) { return k in node.attrs ? node.attrs[k] : null; },
    appendChild(c) { c.parentNode = node; node.children.push(c); return c; },
    querySelector(sel) { return node._query([node], sel)[0] || null; },
    querySelectorAll(sel) { return node._query([node], sel); },
    _query(list, sel) {
      const out = [];
      const m = /^\[data-action="(\w+)"\]$/.exec(sel);
      for (const el of list) {
        for (const c of el.children) {
          if (m ? c.attrs['data-action'] === m[1] : (c.className || '').split(/\s+/).includes(sel.replace(/^\./, ''))) out.push(c);
          out.push(...node._query([c], sel));
        }
      }
      return out;
    },
    addEventListener(type, fn) { node._listeners[type] = (node._listeners[type] || []).concat(fn); },
    remove() { if (node.parentNode) node.parentNode.children = node.parentNode.children.filter((c) => c !== node); },
  };
  // renderScanReview writes row.innerHTML then queries [data-action] controls out of it, so the
  // setter materialises button/select open tags into child nodes carrying class + data-action.
  Object.defineProperty(node, 'innerHTML', {
    get() { return node._html; },
    set(v) {
      node._html = String(v);
      if (tag !== 'div') return;   // only row containers get parsed
      node.children = [];
      const re = /<(?:button|select)\b([^>]*)>/g;
      let m;
      while ((m = re.exec(node._html))) {
        const child = makeNode(m[0].slice(1, 7).replace(' ', ''));
        const cls = (/class="([^"]*)"/.exec(m[1]) || [, ''])[1];
        child.className = cls;
        const act = (/data-action="(\w+)"/.exec(m[1]) || [, ''])[1];
        if (act) child.attrs['data-action'] = act;
        child.parentNode = node;
        node.children.push(child);
      }
    },
  });
  return node;
}
function app(opts) {
  const el = (id) => { const n = makeNode('div'); n.id = id; return n; };
  const list = el('scanReviewList');
  const ids = {
    scanReviewList: list,
    scanReviewScrim: Object.assign(el('scanReviewScrim'), {}),
    scanSess: el('scanSess'),
    scanReviewBtn: el('scanReviewBtn'),
    qMultiReview: el('qMultiReview'),
    scanReviewClear: el('scanReviewClear'),
  };
  ids.scanReviewList = list;
  const document_ = { getElementById: (id) => ids[id] || null, createElement: (t) => makeNode(t) };
  const saved = [];
  const rawChanges = [];
  const sandbox = {
    document: document_, window: {},
    $: (id) => document_.getElementById(id),
    SETTINGS: { mode: 'trader' },
    STATE: { wishlist: {}, cols: [] },
    CARDS: [],
    byNumberIdx: {},
    esc: (s) => String(s), imgSrc: (c) => 'img:' + c.id, money: (v) => '$' + v,
    colName: (id) => 'Col ' + id,
    canEdition: () => true,
    rawEditionKey: (e) => String(e || 'unknown'), rawEditionLabel: (k) => 'Ed ' + k,
    rawCounts: (entry) => entry.rawCounts || {},
    changeRaw: (entry, delta, edition) => rawChanges.push({ id: Object.keys(col.own).find((k) => col.own[k] === entry) || null, delta, edition }),
    unitOfEntry: () => 2.5,
    save: () => saved.push(Date.now()),
    scanColById: (id) => STATE_COLS.find((c) => c.id === id) || null,
    scanRefreshPages: () => {},
    openOverlay: () => {}, dismissOverlay: () => {},
    ...opts,
  };
  const col = { id: 'test', name: 'Test', own: {} };
  // The section reads STATE via scanColById (stubbed above) but also merges items; keep STATE.cols aligned.
  sandbox.STATE.cols = [col];
  var STATE_COLS = [col];   // eslint-disable-line no-var -- captured by the stub closure
  const context = vm.createContext(sandbox);
  vm.runInContext(srcSection('logic') + '\n', context);
  return {
    window: sandbox.window, ids, list, col, saved, rawChanges, sandbox,
    api: sandbox.window.SCAN_REVIEW,
  };
}
const card = (id, name, base, rare) => ({ id, name, base: base || id, rare: rare || 'C' });
function seed(a, over) {
  const c1 = card('EBP01-001', 'Lamball');
  const c2 = card('EBP01-002', 'Cremis');
  const entry1 = { qty: 3, rawCounts: { '1': 3 }, graded: [], __cardId: 'EBP01-001' };
  const entry2 = { qty: 1, rawCounts: { '1': 1 }, graded: [], __cardId: 'EBP01-002' };
  a.col.own[c1.id] = entry1;
  a.col.own[c2.id] = entry2;
  a.sandbox.CARDS = [c1, c2];
  a.sandbox.byNumberIdx = { 'EBP01-001': c1, 'EBP01-002': c2 };
  const item = { id: 'EBP01-001', colId: 'test', dest: 'collection', type: 'raw', qty: 2, edition: '1', value: 5, scanId: 's1' };
  a.api.record(Object.assign(item, over || {}));
  return a;
}

// ---- behaviour ----------------------------------------------------------------------------

test('recordScan keeps a running tally of count and value', () => {
  const a = app();
  a.api.record({ id: 'EBP01-001', colId: 'test', dest: 'collection', type: 'raw', qty: 2, edition: '1', value: 5 });
  a.api.record({ id: 'EBP01-002', colId: 'test', dest: 'collection', type: 'raw', qty: 1, edition: '1', value: 2.5 });
  assert.equal(a.api.session.count, 2);
  assert.equal(a.api.session.value, 7.5);
  a.api.reset();
  assert.equal(a.api.session.count, 0);
  assert.equal(a.api.session.value, 0);
});

test('undo removes the capture and asks the app to reverse its collection change', () => {
  const a = seed(app());
  const item = a.api.session.items[0];
  a.api.restore(item);
  assert.deepEqual(a.rawChanges, [{ id: 'EBP01-001', delta: -2, edition: '1' }], 'changeRaw called with the captured qty and edition');
  // The row's undo handler splices and recomputes the tally; replicate that contract exactly:
  const i = a.api.session.items.indexOf(item);
  if (i >= 0) a.api.session.items.splice(i, 1);
  a.api.session.count = a.api.session.items.length;
  a.api.session.value = a.api.session.items.reduce((s, x) => s + (+x.value || 0), 0);
  assert.equal(a.api.session.count, 0);
});

test('undoing wishlist captures follows the review sheet: newest first, splice between undos', () => {
  const a = app();
  a.sandbox.STATE.wishlist['EBP01-002'] = true;
  a.api.record({ id: 'EBP01-002', dest: 'wishlist', wasWished: true, value: 2.5 });   // items[0]
  a.api.record({ id: 'EBP01-002', dest: 'wishlist', value: 2.5 });                    // items[1]
  // Undo the newest (the scan-added wish): the older wasWished capture still holds the wish, so
  // the wish stays - and the remaining capture's history is never rewritten.
  a.api.restore(a.api.session.items[1]);
  a.api.session.items.splice(1, 1);
  assert.equal(a.sandbox.STATE.wishlist['EBP01-002'], true, 'the pre-existing wish still stands after the first undo');
  assert.equal(a.api.session.items[0].wasWished, true, 'undo does not rewrite the other capture\'s wasWished history');
  // Undo the remaining capture: it was pre-existing, so it never owned the wish. Wish survives.
  a.api.restore(a.api.session.items[0]);
  a.api.session.items.splice(0, 1);
  assert.equal(a.sandbox.STATE.wishlist['EBP01-002'], true, 'a pre-existing wish survives undoing every capture');
  // Contrast: a lone scan-added capture removes the wish on undo.
  // Contrast: a lone scan-added capture removes the wish on undo.
  a.sandbox.STATE.wishlist['EBP01-003'] = true;
  a.api.record({ id: 'EBP01-003', dest: 'wishlist', value: 2.5 });
  a.api.restore(a.api.session.items[0]);
  assert.equal(a.sandbox.STATE.wishlist['EBP01-003'], undefined, 'a scan-added wish is removed');
});

test('moveVariant moves qty between printings and re-prices the capture', () => {
  const a = seed(app());
  const variant = card('EBP01-001-SR', 'Lamball', 'EBP01-001', 'SR');
  a.sandbox.CARDS.push(variant);
  a.sandbox.byNumberIdx['EBP01-001-SR'] = variant;
  const item = a.api.session.items[0];
  a.api.moveVariant(item, 'EBP01-001-SR');
  assert.equal(item.id, 'EBP01-001-SR');
  assert.equal(item.value, 5, '2 copies re-priced at 2.5 each');
  assert.deepEqual(a.rawChanges, [
    { id: 'EBP01-001', delta: -2, edition: '1' },
    { id: 'EBP01-001-SR', delta: 2, edition: '1' },
  ]);
});

// Track paid: adding a scan with a paid price used to replace the old one for good, so undoing the scan left the
// other copies at the wrong price.
function paidApp(before) {
  const a = seed(app(), { type: 'graded' });   // seed() records one capture; make it one these tests never touch
  a.entry = a.col.own['EBP01-001'];
  if (before) a.entry.paidRaw = before;
  a.scan = (value, id) => { const it = { id: id || 'EBP01-001', colId: 'test', dest: 'collection', type: 'raw', qty: 1, edition: '1', value: 1 };
    if (value != null) it.paid = a.sandbox.scanPaidSet(a.col.own[it.id], '1', value); a.api.record(it); return it; };
  a.undo = (it) => { a.api.restore(it); a.api.session.items.splice(a.api.session.items.indexOf(it), 1); };
  return a;
}
const plain = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

test('undoing a scan puts the paid price back', () => {
  let a = paidApp({ 1: 4, jp: 9 });
  let s1 = a.scan(12);
  assert.deepEqual(plain(a.entry.paidRaw), { 1: 12, jp: 9 });
  a.undo(s1);
  assert.deepEqual(plain(a.entry.paidRaw), { 1: 4, jp: 9 }, 'the old price is back and the other printing untouched');
  a = paidApp(); s1 = a.scan(12); a.undo(s1);
  assert.equal(a.entry.paidRaw, undefined, 'no price before, none after');
  a = paidApp({ 1: 0 }); s1 = a.scan(12); a.undo(s1);
  assert.deepEqual(plain(a.entry.paidRaw), { 1: 0 }, 'a card that was free stays free');
  a = paidApp({ 1: 4 }); s1 = a.scan(null); a.undo(s1);
  assert.deepEqual(plain(a.entry.paidRaw), { 1: 4 }, 'a scan with no paid price never touches it');
});

test('several scans of one card can be undone in any order', () => {
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  orders.forEach((order) => {
    const a = paidApp({ 1: 4 }), s = [a.scan(10), a.scan(11), a.scan(12)];
    order.forEach((i, step) => {
      a.undo(s[i]);
      const left = order.slice(step + 1);
      assert.equal(a.entry.paidRaw[1], left.length ? 10 + Math.max(...left) : 4, order + ' after step ' + step);
    });
  });
});

test('a paid price typed in by hand after the scan is left alone', () => {
  const a = paidApp({ 1: 4 }), s1 = a.scan(10);
  a.entry.paidRaw[1] = 25;
  const s2 = a.scan(12);
  a.undo(s1);
  assert.equal(a.entry.paidRaw[1], 12);
  a.undo(s2);
  assert.equal(a.entry.paidRaw[1], 25, 'back to the typed price, not past it');
  const s3 = a.scan(13); a.entry.paidRaw[1] = 30; a.undo(s3);
  assert.equal(a.entry.paidRaw[1], 30);
});

test('correcting the printing takes the paid price along, and undo clears it from both', () => {
  const a = paidApp({ 1: 4 });
  const variant = card('EBP01-001-SR', 'Lamball', 'EBP01-001', 'SR');
  a.sandbox.CARDS.push(variant); a.sandbox.byNumberIdx['EBP01-001-SR'] = variant;
  a.col.own['EBP01-001-SR'] = { qty: 1, rawCounts: { 1: 1 }, graded: [], paidRaw: { 1: 80 } };
  const s1 = a.scan(10), s2 = a.scan(12);
  a.api.moveVariant(s1, 'EBP01-001-SR');
  assert.equal(a.entry.paidRaw[1], 12, 'the later scan still prices the first printing');
  assert.equal(a.col.own['EBP01-001-SR'].paidRaw[1], 10);
  a.undo(s2);
  assert.equal(a.entry.paidRaw[1], 4);
  a.undo(s1);
  assert.equal(a.col.own['EBP01-001-SR'].paidRaw[1], 80);
});

test('correcting the printing after the price was changed by hand carries no price over', () => {
  for (const [typed, owned] of [[25, true], [25, false], [null, false]]) {
    const a = paidApp({ 1: 4 }), variant = card('EBP01-001-SR', 'Lamball', 'EBP01-001', 'SR'), s1 = a.scan(10);
    a.sandbox.CARDS.push(variant); a.sandbox.byNumberIdx['EBP01-001-SR'] = variant;
    if (typed == null) delete a.entry.paidRaw; else a.entry.paidRaw[1] = typed;
    if (owned) a.col.own['EBP01-001-SR'] = { qty: 1, rawCounts: { 1: 1 }, graded: [], paidRaw: { 1: 80 } };
    a.api.moveVariant(s1, 'EBP01-001-SR');
    const to = a.col.own['EBP01-001-SR'];
    assert.equal((to.paidRaw || {})[1], owned ? 80 : undefined, 'the outdated scan price is not put on the other printing');
    assert.equal((a.entry.paidRaw || {})[1], typed == null ? undefined : typed, 'and the typed one stays where it was typed');
    a.undo(s1);
    assert.equal((to.paidRaw || {})[1], owned ? 80 : undefined);
  }
});

test('Add records what the paid price replaced', () => {
  const whole = fs.readFileSync(FILES.src, 'utf8');
  assert.match(whole, /if\(scanPaid!=null && trackPaidOn\(\)\) paidMark=scanPaidSet\(x, ed, scanPaid\);/);
  assert.match(whole, /if\(paidMark\) scanItem\.paid=paidMark;\s+SCAN_REVIEW\.record\(scanItem\);/);
});

test('moveVariant refuses impossible corrections without touching the collection', () => {
  const a = seed(app());
  const item = a.api.session.items[0];
  a.api.moveVariant(item, 'EBP01-001');       // same id
  a.api.moveVariant(item, '');                // empty
  a.api.moveVariant({ dest: 'wishlist', id: 'EBP01-001' }, 'EBP01-002');  // wrong dest
  assert.deepEqual(a.rawChanges, [], 'nothing mutated');
  assert.equal(a.api.session.items[0].id, 'EBP01-001');
});

test('renderScanReview lists one row per capture with undo, qty and variant controls', () => {
  const a = seed(app());
  const variant = card('EBP01-001-SR', 'Lamball', 'EBP01-001', 'SR');
  a.sandbox.CARDS.push(variant);
  a.sandbox.byNumberIdx['EBP01-001-SR'] = variant;
  a.api.render();
  const rows = a.list.children;
  assert.equal(rows.length, 1);
  const undo = rows[0].querySelector('[data-action="undo"]');
  const more = rows[0].querySelector('[data-action="more"]');
  const variantSel = rows[0].querySelector('[data-action="variant"]');
  assert.ok(undo, 'undo button present');
  assert.ok(more, 'qty+ present for raw captures');
  assert.ok(variantSel, 'variant select present when several printings exist');
});

test('renderScanReview shows the empty state when nothing waits', () => {
  const a = app();
  a.api.render();
  assert.equal(a.list.children.length, 0);
});

function withCards(a) {
  const c1 = card('EBP01-001', 'Lamball');
  const c2 = card('EBP01-002', 'Cremis');
  a.sandbox.CARDS = [c1, c2];
  a.sandbox.byNumberIdx = { 'EBP01-001': c1, 'EBP01-002': c2 };
  return a;
}

test('a photo of several cards keeps an unmatched row until it is picked or removed', () => {
  const a = withCards(app());
  a.api.stage([
    { id: '', thumb: 'data:crop', lowConf: false },
    { id: 'EBP01-001', lowConf: true, thumb: 'data:ok' },
  ]);
  assert.equal(a.api.blocked(), true, 'an unmatched card blocks add');
  a.api.render();
  const rows = a.list.children;
  assert.equal(rows.length, 2, 'unmatched cards are not dropped');
  assert.match(rows[0]._html, /Unmatched/);
  assert.match(rows[0]._html, /Name or number/);
  assert.match(rows[1]._html, /Lamball/);
  assert.match(rows[1]._html, /check this match/);
  rows[0].querySelector('[data-action="drop"]').onclick();
  assert.equal(a.api.session.pending.length, 1);
  assert.equal(a.api.blocked(), false);
  a.api.stage([{ id: '', thumb: 'data:crop' }]);
  assert.deepEqual(Array.from(a.api.session.pending, (r) => r.id), ['EBP01-001', ''], 'a second photo joins the rows still waiting');
  a.api.assign(1, 'EBP01-002');
  assert.equal(a.api.session.pending[1].id, 'EBP01-002');
  assert.equal(a.api.blocked(), false);
});

test('retaking a photo can start from an empty list, and keeps the cards already added', () => {
  const a = withCards(app());
  a.api.record({ id: 'EBP01-002', colId: 'test', dest: 'collection', type: 'raw', qty: 1, edition: '1', value: 1 });
  a.api.stage([{ id: 'EBP01-001' }, { id: '' }]);
  assert.equal(a.ids.scanReviewClear.hidden, false);
  a.api.clear();
  assert.equal(a.api.session.pending.length, 0);
  assert.equal(a.api.session.items.length, 1);
  assert.equal(a.ids.scanReviewClear.hidden, true);
  a.api.stage([{ id: 'EBP01-001' }]);
  assert.equal(a.ids.scanReviewClear.hidden, true, 'one row has its own remove button');
  assert.match(fs.readFileSync(FILES.src, 'utf8'), /reviewClear\.onclick=function\(\)\{ SCAN_REVIEW\.clear\(\); \}/);
});

test('committing a reviewed photo adds each picked card and clears the pending list', () => {
  const added = [];
  const a = withCards(app({
    defaultEditionFor: () => '1',
    addToCollection(colId, id){ added.push({ colId, id }); a.col.own[id] = { qty: 1 }; },
  }));
  a.api.stage([{ id: 'EBP01-001', lowConf: false }, { id: 'EBP01-002', lowConf: true }]);
  assert.equal(a.api.commit('test'), 2);
  assert.deepEqual(added, [{ colId: 'test', id: 'EBP01-001' }, { colId: 'test', id: 'EBP01-002' }]);
  assert.equal(a.api.session.pending.length, 0);
  assert.equal(a.api.session.count, 2);
  assert.equal(a.api.session.items[0].dest, 'collection');
  assert.equal(a.api.session.items[0].type, 'raw');
});

test('commit refuses to add while an unmatched card is still in the list', () => {
  const a = app({
    defaultEditionFor: () => null,
    addToCollection(){ throw new Error('should not add'); },
  });
  a.api.stage([{ id: 'EBP01-001' }, { id: '' }]);
  assert.equal(a.api.commit('test'), 0);
  assert.equal(a.api.session.count, 0);
  assert.equal(a.api.session.pending.length, 2);
});

test('reset clears a staged photo as well as the added tally', () => {
  const a = app();
  a.api.stage([{ id: 'EBP01-001' }]);
  a.api.record({ id: 'EBP01-002', colId: 'test', dest: 'collection', type: 'raw', qty: 1, edition: '1', value: 1 });
  a.api.reset();
  assert.equal(a.api.session.pending.length, 0);
  assert.equal(a.api.session.count, 0);
});

test('refresh hides the session pill and review button when the session is empty', () => {
  const a = app();
  a.api.refresh();
  assert.equal(a.ids.scanSess.hidden, true);
  assert.equal(a.ids.scanReviewBtn.hidden, true);
  assert.equal(a.ids.qMultiReview.hidden, true);
  a.api.record({ id: 'EBP01-001', colId: 'test', dest: 'collection', type: 'raw', qty: 1, edition: '1', value: 2.5 });
  a.api.refresh();
  assert.equal(a.ids.scanSess.hidden, false);
  assert.match(a.ids.scanSess.textContent, /1 added this session/);
  assert.equal(a.ids.scanReviewBtn.hidden, false);
  assert.equal(a.ids.qMultiReview.hidden, false);
  assert.match(a.ids.qMultiReview.textContent, /Review scanned cards \(1\)/);
  a.api.stage([{ id: 'EBP01-007' }]);
  assert.match(a.ids.qMultiReview.textContent, /Review cards from the photo/);
  assert.equal(a.api.session.count, 1, 'a pending photo does not replace confirmed scans');
});
