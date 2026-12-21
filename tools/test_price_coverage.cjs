'use strict';

// Run with node --test tools/test_price_coverage.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'paldeck.html'), 'utf8');

function appFunction(name) {
  const start = source.indexOf('function ' + name + '(');
  assert.ok(start !== -1, name);
  for (let end = source.indexOf('}', start); end !== -1; end = source.indexOf('}', end + 1)) {
    const fn = source.slice(start, end + 1);
    try { new vm.Script('(' + fn + ')'); } catch (_) { continue; }
    return fn;
  }
  throw Error(name);
}

function fixture() {
  const hist = {
    '2026-10-01': { vLive: 25, vSold: 18, cards: 2 },
    '2026-10-02': { v: 13, vLive: 0, vSold: 13, cards: 2 },
  };
  const col = { name: 'Binder A', hist, sealed: {} };
  const host = { querySelectorAll: () => [] };
  const ctx = vm.createContext({
    CARDS: [{ id: 'A', name: 'A' }], SEALED: [{ id: 'box' }, { id: 'preview', pre: true }],
    own: { A: { qty: 2, graded: [], paidRaw: { unknown: 2 } } },
    activeCol: () => col, priceMode: () => 'live', todayKey: () => '2026-10-03',
    pdMode: null, LIVE_ASOF: 12, SOLD_ASOF: 8, relTime: t => t + 'm ago',
    isConverted: () => false, activePriceSrc: () => '', isFallbackSrc: () => false,
    unitOf: (id, mode) => ctx.own[id][mode] || 0,
    sealUnit: (entry, mode) => entry[mode] || 0,
    o: id => ctx.own[id], sealItem: id => col.sealed[id] || {},
    rawCounts: e => ({ unknown: e.qty }), paidNumber: n => n == null ? null : +n,
    money: v => '$' + v.toFixed(2), fmtFull: String, fmtDate: String, esc: String,
    $: id => id === 'pdHost' ? host : null, soldRefreshing: false, apiBase: () => '',
    fetchPriceHistory: () => Promise.resolve(false), updateRefreshLabel() {},
    chartSVG: pts => { ctx.plotted = Array.from(pts, p => p.v); return ''; },
    wireChart() {}, dayTopMover: () => null, marketIndexHtml: () => '',
  });
  vm.runInContext([
    'rawCount', 'collCounts', 'priceCoverage', 'priceBasisLabel', 'comparableReading',
    'cardsValueMode', 'sealedValueMode', 'cardsValue', 'sealedValue', 'homeValueChart',
    'portfolioSeries', 'portfolioPoints', 'collectionCostBasis', 'portfolioCostHtml', 'renderPortfolioDetail',
  ].map(appFunction).join('\n'), ctx);
  return { ctx, col, render() { ctx.renderPortfolioDetail(); return host.innerHTML; } };
}

test('counts raw copies, graded valuations and released sealed products on the selected basis', () => {
  const { ctx, col } = fixture();
  Object.assign(ctx.own.A, { live: 3, graded: [{ value: 7 }, {}] });
  col.sealed = { box: { qty: 3, sold: 10 }, preview: { qty: 20, live: 20 } };
  assert.deepEqual({ ...ctx.priceCoverage('live') }, { priced: 3, total: 7 });
  assert.deepEqual({ ...ctx.priceCoverage('sold') }, { priced: 4, total: 7 });
  assert.deepEqual({ ...ctx.priceCoverage('sold', true) }, { priced: 1, total: 4 });
});

test('unpriced days remain accessible without a misleading loss, a zero chart point or a sold fallback', () => {
  const { ctx, col, render } = fixture();
  const original = JSON.stringify(col.hist);
  const html = render();
  assert.match(html, />Unavailable</);
  assert.match(html, /Live listings · updated 12m ago · 0 of 2 priced/);
  assert.match(html, /data-open-day="2026-10-02"/);
  assert.doesNotMatch(html, /\$0\.00|pddown|Gain \/ loss/);
  assert.deepEqual(ctx.plotted, [25]);
  assert.equal(ctx.homeValueChart(), '');
  assert.equal(JSON.stringify(col.hist), original);
});

test('a partial subtotal has a copy count and no gain, then the chosen basis governs total and gain', () => {
  const { ctx, render } = fixture();
  Object.assign(ctx.own.A, { sold: 6, graded: [{ value: 7 }] });
  const partial = render();
  assert.match(partial, /Partial total/);
  assert.match(partial, /1 of 3 priced/);
  assert.match(partial, /\$7\.00/);
  assert.doesNotMatch(partial, /Gain \/ loss|class="pcchg down"/);
  assert.deepEqual(ctx.plotted, [25]);
  ctx.pdMode = 'sold';
  const full = render();
  assert.match(full, /Last sold · updated 8m ago · 3 of 3 priced/);
  assert.match(full, /Gain \/ loss.*\+[$]8\.00/);
  assert.deepEqual(ctx.plotted, [18, 13, 19]);
});

test('an empty binder really is worth zero and a new unpriced binder has no chart', () => {
  const { col, ctx, render } = fixture();
  col.hist = {};
  assert.doesNotMatch(render(), /id="pdWrap"|\$0\.00/);
  ctx.own.A.qty = 0;
  const html = render();
  assert.match(html, /\$0\.00/);
  assert.doesNotMatch(html, /Unavailable/);
});

test('a recorded partial day is not plotted as a full total after the day rolls over', () => {
  const { ctx, col, render } = fixture();
  col.hist = {
    '2026-10-01': { vLive: 25, vSold: 18, cards: 2, pricedLive: 2, totalLive: 2, pricedSold: 2, totalSold: 2 },
    '2026-10-02': { vLive: 13, vSold: 13, cards: 2, pricedLive: 1, totalLive: 2, pricedSold: 2, totalSold: 2 },
  };
  Object.assign(ctx.own.A, { live: 3, sold: 6 });
  const html = render();
  assert.deepEqual(ctx.plotted, [25, 6]);
  assert.equal(ctx.plotted.includes(13), false);
  assert.match(html, /data-open-day="2026-10-02"/);
  ctx.pdMode = 'sold';
  render();
  assert.deepEqual(ctx.plotted, [18, 13, 12]);
});

test('legacy snapshots without coverage still plot a positive past total', () => {
  const { ctx, col, render } = fixture();
  Object.assign(ctx.own.A, { live: 4 });
  render();
  assert.deepEqual(ctx.plotted, [25, 8]);
  assert.equal(ctx.comparableReading({ d: '2026-10-01', v: 25, cards: 2 }, '2026-10-03', { priced: 2, total: 2 }, 'live'), true);
  assert.equal(ctx.comparableReading({ d: '2026-10-02', v: 13, cards: 2, pricedLive: 1, totalLive: 2 }, '2026-10-03', { priced: 2, total: 2 }, 'live'), false);
});

test('snapshot records live and sold coverage for the day', () => {
  const ctx = vm.createContext({
    activeCol: () => ctx.col, todayKey: () => '2026-10-04',
    cardsValue: () => 10, sealedValue: () => 0,
    cardsValueMode: mode => mode === 'sold' ? 8 : 10,
    sealedValueMode: () => 0,
    collCounts: () => ({ cards: 2, graded: 0, sealed: 0 }),
    priceCoverage: mode => mode === 'sold' ? { priced: 2, total: 2 } : { priced: 1, total: 2 },
    recordDayPrices() {}, col: { hist: {} },
  });
  vm.runInContext(appFunction('rawCount') + '\n' + appFunction('clampMoney') + '\n' + appFunction('snapshot'), ctx);
  ctx.snapshot();
  const point = ctx.col.hist['2026-10-04'];
  assert.equal(point.pricedLive, 1);
  assert.equal(point.totalLive, 2);
  assert.equal(point.pricedSold, 2);
  assert.equal(point.totalSold, 2);
});
