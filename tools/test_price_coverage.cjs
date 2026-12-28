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
    'cardsValueMode', 'sealedValueMode', 'cardsValue', 'sealedValue', 'homeMarketPoints', 'pxDayNum',
    'marketHistoryMatches', 'portfolioSeries', 'portfolioPoints', 'collectionCostBasis', 'portfolioCostHtml', 'renderPortfolioDetail',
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
  assert.equal(ctx.homeMarketPoints('cards','live',0,ctx.priceCoverage('live','cards')).length,0);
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
    activeCol: () => ctx.col, todayKey: () => '2026-10-04', CUR:{code:'GBP'}, SEAL_ED:'en', priceMode:()=> 'live',
    cardsValue: () => 10, sealedValue: () => 0,
    cardsValueMode: mode => mode === 'sold' ? 8 : 10,
    sealedValueMode: () => 0,
    collCounts: () => ({ cards: 2, graded: 0, sealed: 0 }),
    priceCoverage: (mode,group) => group==='sealed' ? {priced:0,total:0} : mode === 'sold' ? { priced: 2, total: 2 } : { priced: 1, total: 2 },
    recordDayPrices() {}, col: { hist: {} },
  });
  vm.runInContext(appFunction('rawCount') + '\n' + appFunction('clampMoney') + '\n' + appFunction('snapshot'), ctx);
  ctx.snapshot();
  const point = ctx.col.hist['2026-10-04'];
  assert.equal(point.pricedLive, 1);
  assert.equal(point.totalLive, 2);
  assert.equal(point.pricedSold, 2);
  assert.equal(point.totalSold, 2);
  assert.equal(point.cardsSold, 8);
  assert.equal(point.cardsLive, null);
  assert.equal(point.sealedSold, null);
});

test('daily category snapshots keep the full category even when its neighbour is partially priced', () => {
  const {ctx,col}=fixture();
  Object.assign(ctx,{CUR:{code:'GBP'},SEAL_ED:'en',recordDayPrices(){}});
  Object.assign(ctx.own.A,{live:10,sold:5,graded:[{value:20}]});
  col.sealed={box:{qty:3,sold:15},preview:{qty:10,live:500}};
  vm.runInContext(['clampMoney','snapshot'].map(appFunction).join('\n'),ctx);
  ctx.snapshot();
  const day=col.hist[ctx.todayKey()];
  assert.deepEqual([day.cardsSold,day.sealedSold,day.cardsLive,day.sealedLive],[30,45,40,null]);
  assert.deepEqual([day.vSold,day.vLive,day.v],[75,40,40]);
  assert.deepEqual([day.pricedLive,day.totalLive,day.pricedSold,day.totalSold],[3,6,6,6]);
  assert.deepEqual({...ctx.priceCoverage('sold','sealed')},{priced:3,total:3});
  col.sealed.box.sold=0;
  ctx.snapshot();
  assert.equal(day.sealedSold,null,'losing a price removes the previous mark');
  assert.equal(day.vSold,30);
});

test('market history never attributes a mixed total to one side, or a partial value to a full holding', () => {
  const {ctx,col}=fixture();
  Object.assign(ctx,{CUR:{code:'GBP'},SEAL_ED:'en'});
  col.hist={
    '2026-09-19':{cardsSold:150},
    '2026-09-20':{vSold:30,vLive:42,cards:2,graded:1,sealed:0},
    '2026-09-23':{vSold:25,vLive:35,cards:0,graded:0,sealed:1},
    '2026-09-24':{vSold:555,vLive:666,cards:2,graded:1,sealed:1},
    '2026-09-25':{cardsSold:200,currency:'USD'},'2026-09-26':{cardsSold:220,edition:'jp'},
    '2026-09-27':{vSold:40,sealed:0,pricedSold:2,totalSold:3},
    '2026-09-28':{vSold:9999},
    '2026-10-01':{cardsSold:35,sealedSold:29,cardsLive:39,sealedLive:null,vLive:159},
    '2026-10-03':{cardsSold:106},
    '2026-10-04':{cardsSold:200}
  };
  const values=(group,mode)=>Array.from(ctx.homeMarketPoints(group,mode,50,{priced:1,total:1}),p=>p.v);
  assert.deepEqual(values('cards','sold'),[30,35,50]);
  assert.deepEqual(values('cards','live'),[42,39,50]);
  assert.deepEqual(values('sealed','sold'),[25,29,50]);
  assert.deepEqual(values('sealed','live'),[35,50]);
  // With one holding unpriced, only the days that left out one holding as well are drawn, never a full or mixed total.
  const part=(group,mode)=>Array.from(ctx.homeMarketPoints(group,mode,17,{priced:2,total:3}),p=>p.v);
  assert.deepEqual(part('cards','sold'),[40,17]);
  assert.deepEqual(part('sealed','sold'),[17]);
  col.hist['2026-10-01'].cardsPartSold=[15,1];
  col.hist['2026-10-03'].cardsPartSold=[999,2];
  assert.deepEqual(part('cards','sold'),[40,15,17]);
  assert.deepEqual(values('cards','sold'),[30,35,50],'and a full holding never plots a partial day');
  assert.equal(ctx.homeMarketPoints('cards','sold',0,{priced:0,total:3}).length,0);
});

test('a card bought since is not shown as a market gain', () => {
  const ctx=vm.createContext({});
  vm.runInContext(appFunction('homeMarketGain'),ctx);
  const gain=(pts)=>{ const g=ctx.homeMarketGain(pts); return g&&{...g}; };
  assert.deepEqual(gain([{d:'a',v:10,n:2},{d:'b',v:12,n:2}]),{d:'a',v:2,all:true});
  assert.deepEqual(gain([{d:'a',v:10,n:2},{d:'b',v:110,n:3},{d:'c',v:112,n:3}]),{d:'b',v:2,all:false});
  assert.equal(gain([{d:'a',v:10,n:2},{d:'b',v:110,n:3}]),null,'bought today: nothing to compare yet');
  assert.equal(gain([{d:'a',v:10,n:NaN},{d:'b',v:12,n:2}]),null,'a day with no count is never compared');
  assert.equal(gain([{d:'b',v:12,n:2}]),null);
});

test('different currency or edition never becomes a second portfolio price history', () => {
  const {ctx,col}=fixture();
  Object.assign(ctx,{CUR:{code:'GBP'},SEAL_ED:'en'});
  col.hist={'2026-09-01':{vLive:5},'2026-09-02':{currency:'USD',vLive:150},
    '2026-09-03':{currency:'GBP',vLive:42},'2026-09-04':{edition:'jp',vLive:65}};
  assert.deepEqual(Array.from(ctx.portfolioSeries(),p=>p.vLive),[5,42]);
  assert.equal(Object.keys(col.hist).length,4);
});

test('sealed only Home visits record a new day after sync even without a collection edit', () => {
  const {ctx,col}=fixture();
  let saves=0, day='2026-10-04';
  ctx.own.A.qty=0;
  col.sealed={box:{qty:2,sold:24,live:30}};
  Object.assign(ctx,{CUR:{code:'GBP'},SEAL_ED:'en',OTHER_TAB:false,SETTINGS:{mode:'trader'},
    todayKey:()=>day,homeSections:()=>({}),homeSectionOrder:()=>['homeMarketSealed'],
    marketHistoryReady:false,recordDayPrices(){},save(){saves++;}});
  vm.runInContext(['snapshot','recordMarketDay','clampMoney'].map(appFunction).join('\n'),ctx);
  assert.equal(ctx.recordMarketDay(),false);
  ctx.marketHistoryReady=true;
  assert.equal(ctx.recordMarketDay(),true);
  assert.equal(ctx.recordMarketDay(),false);
  assert.equal(col.hist[day].sealedSold,48);
  day='2026-10-05';
  assert.equal(ctx.recordMarketDay(),true);
  col.sealed.box.live=31;
  assert.equal(ctx.recordMarketDay(),true);
  assert.equal(saves,3);
  const pts=ctx.homeMarketPoints('sealed','live',62,{priced:2,total:2});
  assert.deepEqual(Array.from(pts,p=>p.v),[60,62]);
  day='2026-10-06';
  ctx.OTHER_TAB=true;
  assert.equal(ctx.recordMarketDay(),false);
  ctx.OTHER_TAB=false;
  col.sealed={};
  assert.equal(ctx.recordMarketDay(),false);
  assert.equal(saves,3);
});

test('market estimates flag fallback product prices, converted quotes and personal valuations', () => {
  const {ctx,col}=fixture();
  col.sealed={box:{qty:2,mkt:35,list:35}};
  ctx.sealPrice=s=>s;
  ctx.unitOfEntry=(id,mode,e,why)=>{why.k=e.source;return 6;};
  vm.runInContext(appFunction('homeMarketEstimated'),ctx);
  assert.equal(ctx.homeMarketEstimated('sealed','sold'),true);
  assert.equal(ctx.homeMarketEstimated('sealed','live'),false);
  ctx.own.A.source='list';
  assert.equal(ctx.homeMarketEstimated('cards','sold'),true);
  assert.equal(ctx.homeMarketEstimated('cards','live'),false);
  ctx.isConverted=()=>true;
  assert.equal(ctx.homeMarketEstimated('cards','live'),true);
  ctx.isConverted=()=>false;
  ctx.own.A.source='yours';
  assert.equal(ctx.homeMarketEstimated('cards','live'),true);
});
