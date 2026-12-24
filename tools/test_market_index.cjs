'use strict';

// Run with: node tools/test_market_index.cjs
// The market index and the like for like split. The index must follow the typical card, whatever a few wild
// prices, one bad night or cards entering the book do, and adding cards must never look like a price gain.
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
const ctx = vm.createContext({});
vm.runInContext(['settledPrices', 'marketIndexMove', 'likeForLikeChange', 'otherChange'].map(appFunction).join('\n'), ctx);
const addDays = (k, n) => { const d = new Date(k + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// A book where every card holds the same price each day unless `odd` says otherwise.
function book(first, count, prices, odd) {
  return Array.from({ length: count }, (_, i) => {
    const d = addDays(first, i), map = Object.assign({}, prices);
    Object.assign(map, odd && odd(d, i));
    return { d, map };
  });
}
const flat = Object.fromEntries(Array.from({ length: 40 }, (_, i) => ['c' + i, 1 + i]));
const near = (got, want) => assert.ok(Math.abs(got - want) < 1e-9, got + ' is ' + want);

test('a market that rises or falls together reads as exactly that move', () => {
  const up = book('2026-10-01', 20, flat, (d) => d > '2026-10-13'
    ? Object.fromEntries(Object.entries(flat).map(([id, p]) => [id, p * 1.1])) : null);
  near(ctx.marketIndexMove(up, 7, '2026-10-20', addDays), 10);
  const down = book('2026-10-01', 20, flat, (d) => d > '2026-10-13'
    ? Object.fromEntries(Object.entries(flat).map(([id, p]) => [id, p * 0.8])) : null);
  near(ctx.marketIndexMove(down, 7, '2026-10-20', addDays), -20);
});

test('cards that bounce up and back do not ratchet the index', () => {
  // A quarter of the book doubles and halves on alternate days. The old index chained the plain mean of the
  // daily ratios, so this flat market climbed every day; that is how a falling month read +6,093%.
  const days = book('2026-10-01', 40, flat, (d, i) => i % 2 ? { c1: 4, c2: 6, c3: 8, c4: 10, c5: 12, c6: 14, c7: 16, c8: 18, c9: 20, c10: 22 } : null);
  const end = days[days.length - 1].d;
  near(ctx.marketIndexMove(days, 7, end, addDays), 0);
  near(ctx.marketIndexMove(days, 30, end, addDays), 0);
});

test('a few wild prices cannot swing the index', () => {
  // EBP02-065 really went from 0.06 to 31.90, and ESOUL-014 from 31.39 to 12,500, and both stayed there.
  const days = book('2026-10-01', 20, flat, (d) => d > '2026-10-13' ? { c1: 31.9 * 40, c2: 12500 } : null);
  near(ctx.marketIndexMove(days, 7, '2026-10-20', addDays), 0);
});

test('one bad night does not read as a crash, or as a boom a week later', () => {
  const days = book('2026-12-01', 30, flat, (d) => d === '2026-12-20'
    ? Object.fromEntries(Object.entries(flat).map(([id, p]) => [id, p * 0.2])) : null);
  for (const end of ['2026-12-20', '2026-12-21', '2026-12-27', '2026-12-28', '2026-12-29']) {
    near(ctx.marketIndexMove(days.filter((p) => p.d <= end), 7, end, addDays), 0);
  }
});

test('cards entering or leaving the book do not move the index', () => {
  const days = book('2026-10-01', 20, flat, (d) => d > '2026-10-13' ? { z1: 500, z2: 900 } : { y1: 700 });
  near(ctx.marketIndexMove(days, 7, '2026-10-20', addDays), 0);
});

test('a move needs history old enough, otherwise null', () => {
  const days = [{ d: '2026-10-10', map: { a: 10 } }, { d: '2026-10-17', map: { a: 12 } }];
  near(ctx.marketIndexMove(days, 7, '2026-10-17', addDays), 20);
  assert.equal(ctx.marketIndexMove(days, 30, '2026-10-17', addDays), null);
  assert.equal(ctx.marketIndexMove(days.slice(0, 1), 7, '2026-10-17', addDays), null);
  assert.equal(ctx.marketIndexMove([], 7, '2026-10-17', addDays), null);
});

test('the page feeds saved days straight in, and asks the server for enough of them', () => {
  const page = appFunction('marketIndexHtml');
  assert.match(page, /marketIndexMove\(days,7,today,dayKeyAdd\), month=marketIndexMove\(days,30,today,dayKeyAdd\)/);
  // A 30 day move reads the three saved days ending 30 days ago, so the request goes back 32.
  assert.match(appFunction('histSince'), /setDate\(m\.getDate\(\)-32\)/);
});

// The Market index box as the page draws it, for a device whose local date is `today` holding `now`.
function box(days, today, now, asOf, own) {
  const c = vm.createContext({
    todayKey: () => today, dayKeyAdd: addDays, LIVE_ASOF: asOf ? Date.parse(asOf) : 0, SOLD_ASOF: 0,
    PRICEBOOK: now, PRICEBOOK_SOLD: {}, money: (n) => n.toFixed(2),
    CARDS: Object.keys(now).map((id) => ({ id })), o: (id) => ({ qty: (own || {})[id] || 0 }), rawCount: (q) => q,
    _srvHist: { days: Object.fromEntries(days.map((p) => [p.d, Object.fromEntries(Object.entries(p.map).map(([id, v]) => [id, [v, 0]]))])) }
  });
  vm.runInContext(['settledPrices', 'marketIndexMove', 'likeForLikeChange', 'otherChange', 'marketIndexHtml'].map(appFunction).join('\n'), c);
  return (pts) => c.marketIndexHtml('live', pts || []).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
}
const scaled = (by) => Object.fromEntries(Object.entries(flat).map(([id, p]) => [id, p * by]));

test('one bad night is not counted twice where the local date turns over before the nightly run', () => {
  // Morning of 21 Dec in Sydney is still 20 Dec in UTC, so the book in hand is the bad one saved as 20 Dec.
  const days = book('2026-11-10', 41, flat, (d) => d === '2026-12-20' ? scaled(0.2) : null);
  const page = box(days, '2026-12-21', scaled(0.2), '2026-12-20T01:01:00Z')();
  assert.match(page, /\|0\.0%\|This week\|0\.0%\|This month\|/);
  // Once the next nightly run lands the book is a new one, and it does count.
  const risen = book('2026-11-10', 41, flat, (d) => d >= '2026-12-20' ? scaled(1.1) : null);
  assert.match(box(risen, '2026-12-21', scaled(1.1), '2026-12-21T01:01:00Z')(), /\|\+10\.0%\|This week\|/);
});

test('like for like is not thrown by a bad night at the start of the week', () => {
  const days = book('2026-11-10', 47, flat, (d) => d === '2026-12-20' ? scaled(0.2) : null);
  const own = { c9: 1 };   // worth 10, but saved as 2 on 20 Dec
  const page = box(days, '2026-12-27', flat, '2026-12-27T01:01:00Z', own)([{ d: '2026-12-20', v: 2 }, { d: '2026-12-27', v: 10 }]);
  assert.match(page, /This week, prices only\|0\.00 \(0\.0%\)/);
  // The saved total was low for the same reason, so none of that gap may be reported as cards added.
  assert.match(page, /This week, added, removed or other items\|0\.00\|/);
});

test('a move too small to show has no sign or colour', () => {
  for (const by of [1.0003, 0.9997]) {
    const days = book('2026-11-10', 44, flat, (d) => d > '2026-12-17' ? scaled(by) : null);
    const page = box(days, '2026-12-24', scaled(by), '2026-12-24T01:01:00Z')();
    assert.match(page, /\|0\.0%\|This week\|0\.0%\|This month\|/);
  }
});

test('a late history reply for the previous market is dropped', async () => {
  const waiting = [];
  const c = vm.createContext({
    region: 'co.uk', apiBase: () => 'x', histSince: () => '2026-11-22', encodeURIComponent, Date, Promise, Object, Math,
    _srvHist: { region: '', days: {}, at: 0, since: '', busy: null },
    api: () => new Promise((done) => waiting.push(done))
  });
  vm.runInContext('function ebayReg(){ return region; }\n' + appFunction('fetchPriceHistory'), c);
  const reply = (price) => ({ ok: true, body: { days: ['2026-12-10'], live: { a: [price] }, sold: {} } });
  const uk = c.fetchPriceHistory(); c.region = 'ca'; const ca = c.fetchPriceHistory();
  waiting[1](reply(900)); assert.equal(await ca, true);
  waiting[0](reply(400)); assert.equal(await uk, false);
  assert.equal(c._srvHist.region, 'ca');
  assert.equal(c._srvHist.days['2026-12-10'].a[0], 900);
});

test('like for like ignores cards without a price on both days and reflects price only', () => {
  const r = ctx.likeForLikeChange({ a: 2, b: 1, c: 5 }, { a: 8, b: 10, c: 3 }, { a: 10, b: 10 });
  assert.equal(r.n, 2);
  assert.equal(r.change, 2 * 8 + 10 - (2 * 10 + 10));   // -4, c has no earlier price
  assert.ok(r.pct < 0);
});

test('prices fell but a box of pulls was added: like for like is negative', () => {
  // before: 1 card at 10. now: that card at 8 plus 3 new cards worth 30. Total rose, price effect fell.
  const lf = ctx.likeForLikeChange({ a: 1 }, { a: 8, n1: 10, n2: 10, n3: 10 }, { a: 10, n1: 10, n2: 10, n3: 10 });
  assert.equal(lf.change, -2);
});

test('other changes are withheld unless portfolio and price baselines are the same day', () => {
  const pts = [{ d: '2026-10-05', v: 100 }, { d: '2026-10-12', v: 100 }, { d: '2026-10-19', v: 90 }];
  // price baseline 10-12 matches the portfolio point: -10 total, -10 from prices -> 0 added
  assert.equal(ctx.otherChange(pts, '2026-10-12', '2026-10-12', -10), 0);
  // portfolio only has 10-05 at or before the cut while prices start 10-12: mismatch, no split
  assert.equal(ctx.otherChange(pts.slice(0, 1).concat(pts[2]), '2026-10-12', '2026-10-12', -10), null);
});

test('the two Home amounts and portfolio use the same mode and holdings', () => {
  assert.match(appFunction('renderHomeMarket'), /cards\?cardsValueMode\(mode\):sealedValueMode\(mode\)/);
  assert.match(appFunction('snapshot'), /cv=cardsValueMode\(mode\), sv=sealedValueMode\(mode\), total=clampMoney\(cv\+sv\)/);
  assert.doesNotMatch(source, /value=binderValue\(\)/);

  // binderValue stays, because the Collection page panel that uses it is honestly called Binder value.
  const callers = source.match(/binderValue\(/g) || [];
  assert.equal(callers.length, 2, 'binderValue is defined once and called once, by the Binder value panel');
  assert.match(source, /money\(binderValue\(valueBasis\)\)/, 'and that caller is the Collection page panel');

  // The full Sealed and Market pages retain combined totals.
  assert.match(source, /money\(sealedValue\(\)\+cardsValue\(\)\)/, 'Sealed page Total portfolio');
  assert.match(appFunction('portfolioPoints'),/cardsValueMode\("sold"\)\+sealedValueMode\("sold"\)/);
});
