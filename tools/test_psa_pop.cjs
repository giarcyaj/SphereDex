'use strict';

// Run with: node tools/test_psa_pop.cjs
// PSA population on the card sheet. The counts ride on the /api/prices card rows the app already
// reads (psa_pop). They are not a price: a card with no counts shows nothing, and the figure never
// joins the price book, the chart, or the source chain.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'paldeck.html'), 'utf8');

function appFunction(name) {
  const match = new RegExp('\\bfunction\\s+' + name + '\\s*\\(').exec(source);
  assert.ok(match, 'App function exists: ' + name);
  for (let end = source.indexOf('}', match.index); end >= 0; end = source.indexOf('}', end + 1)) {
    const declaration = source.slice(match.index, end + 1);
    try { new vm.Script('(' + declaration + ')'); } catch (_) { continue; }
    return declaration;
  }
  throw new Error('Could not extract ' + name);
}

const sandbox = { PSAPOP: {} };
vm.createContext(sandbox);
vm.runInContext(
  ['psaCount', 'psaPopOf', 'psaPopFromBooks', 'psaPopStore', 'popNum', 'psaPopCreditHtml', 'psaPopHtml']
    .map(appFunction).join('\n'),
  sandbox
);

const pop = (psa10, total, extra) => Object.assign({
  psa10, total, source: 'cardzmarketcap', updated_at: '2026-12-05T00:00:00Z',
}, extra || {});

function visibleText(html) {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

test('a card with no population data renders nothing', () => {
  assert.equal(sandbox.psaPopOf(null), null);
  assert.equal(sandbox.psaPopOf(undefined), null);
  assert.equal(sandbox.psaPopOf({}), null);
  assert.equal(sandbox.psaPopOf({ psa10: null, total: null, source: 'cardzmarketcap', updated_at: '2026-12-05T00:00:00Z' }), null);
  assert.equal(sandbox.psaPopOf({ psa10: -1, total: null, source: 'cardzmarketcap' }), null);
  assert.equal(sandbox.psaPopOf({ psa10: 'nope', total: '', source: 'cardzmarketcap' }), null);
  assert.equal(sandbox.psaPopOf({ psa10: 1.5, total: null, source: 'cardzmarketcap' }), null, 'a fraction is not a population count');
  assert.equal(sandbox.psaPopOf({ psa10: 4, total: 9, source: 'someone-else' }), null, 'an unknown source is not credited as Cardz');

  const book = sandbox.psaPopFromBooks({
    prices: {
      'EBP01-002': { market: 3, source: 'ebay-active' },
      'EBP01-003': { market: null, psa_pop: null },
      'EBP01-004': { psa_pop: { psa10: null, total: null, source: 'cardzmarketcap', updated_at: '2026-12-05T00:00:00Z' } },
    },
    live: {},
    sold: {},
  });
  assert.deepEqual(Object.keys(book), []);
  sandbox.PSAPOP = book;
  for (const id of ['EBP01-002', 'EBP01-003', 'EBP01-004', 'NOT-A-CARD']) {
    assert.equal(sandbox.psaPopHtml(id), '', id + ' shows no row');
  }
});

test('a present count is shown, and a missing half is left out', () => {
  const book = sandbox.psaPopFromBooks({
    sold: {
      'EBP01-006': { market: 1, psa_pop: pop(2, null) },
    },
    live: {
      'EBP01-001': { market: 10, psa_pop: pop(1, 1) },
    },
    prices: {
      'EBP01-001': { market: 10, psa_pop: pop(12, 40) },
      'EBP01-007': { market: null, psa_pop: pop(null, 7) },
      'EBP01-008': { psa_pop: pop(0, 0) },
      'EBP01-009': { psa_pop: pop('1280', null) },
    },
  });
  assert.equal(book['EBP01-001'].psa10, 12, 'the prices row wins when it carries the field');
  assert.equal(book['EBP01-001'].total, 40);
  assert.equal(book['EBP01-006'].psa10, 2, 'a sold row still counts when the other books omit the card');
  assert.equal(book['EBP01-006'].total, null);
  assert.equal(book['EBP01-007'].psa10, null);
  assert.equal(book['EBP01-007'].total, 7, 'a row with no market price can still carry a population');
  assert.equal(book['EBP01-008'].psa10, 0);
  assert.equal(book['EBP01-008'].total, 0, 'zero is a count, not an empty field');
  assert.equal(book['EBP01-009'].psa10, 1280);
  assert.equal(book['EBP01-002'], undefined);

  sandbox.PSAPOP = book;
  const both = sandbox.psaPopHtml('EBP01-001');
  assert.match(both, /class="psapop"/);
  assert.match(both, /PSA pop/);
  assert.match(both, /<b>12<\/b> PSA 10/);
  assert.match(both, /<b>40<\/b> total graded/);
  assert.match(both, /href="https:\/\/cardzmarketcap\.com\/data"/);
  assert.match(both, />Cardz Marketcap</);
  assert.match(both, /href="https:\/\/creativecommons\.org\/licenses\/by\/4\.0\/"/);
  assert.match(both, />CC BY 4\.0</);
  assert.equal(both.includes('priceui'), false);
  assert.equal(both.includes('pxsrc'), false);
  assert.equal(/[-–—]/.test(visibleText(both)), false, visibleText(both));

  const tenOnly = visibleText(sandbox.psaPopHtml('EBP01-006'));
  assert.match(tenOnly, /2 PSA 10/);
  assert.equal(tenOnly.includes('total graded'), false, 'no total means no total label');
  assert.match(tenOnly, /Cardz Marketcap/);

  const totalOnly = visibleText(sandbox.psaPopHtml('EBP01-007'));
  assert.match(totalOnly, /7 total graded/);
  assert.equal(/\bPSA 10\b/.test(totalOnly), false, 'no PSA 10 count means no PSA 10 label');

  const zeros = visibleText(sandbox.psaPopHtml('EBP01-008'));
  assert.match(zeros, /0 PSA 10/);
  assert.match(zeros, /0 total graded/);

  assert.match(sandbox.psaPopHtml('EBP01-009'), /<b>1,280<\/b> PSA 10/);
});

test('a later book does not wipe a count the earlier book already had', () => {
  const book = sandbox.psaPopFromBooks({
    sold: { A: { psa_pop: pop(3, 8) } },
    live: { A: { market: 2 } },
    prices: { A: { market: 2, psa_pop: null } },
  });
  assert.equal(book.A.psa10, 3);
  assert.equal(book.A.total, 8);
});

test('a stored map is read back, and a bad entry is dropped', () => {
  const stored = sandbox.psaPopStore({
    'EBP01-001': pop(5, 9),
    'EBP01-002': { psa10: null, total: null, source: 'cardzmarketcap' },
    'EBP01-003': null,
  });
  assert.equal(stored['EBP01-001'].psa10, 5);
  assert.equal(stored['EBP01-002'], undefined);
  assert.equal(stored['EBP01-003'], undefined);
});

test('the figure stays out of the price chart and the price source chain', () => {
  for (const name of ['fullPriceChartHtml', 'pxSourceLine', 'priceSourcesHtml', 'srcKind', 'unitOfEntry']) {
    const body = appFunction(name);
    assert.equal(body.includes('PSAPOP'), false, name + ' must not read the population book');
    assert.equal(body.includes('psaPop'), false, name);
    assert.equal(body.includes('Cardz'), false, name);
    assert.equal(body.includes('cardzmarketcap'), false, name);
  }
  const detail = source.slice(source.indexOf('function openDetail'), source.indexOf('function closeModal'));
  const popAt = detail.indexOf('psaPopHtml(c.id)');
  const priceAt = detail.indexOf('glance priceui');
  assert.ok(popAt > 0 && priceAt > popAt, 'the figure is on the card sheet, ahead of the price tiles');
  assert.equal(detail.slice(Math.max(0, popAt - 120), popAt).includes('priceui'), false);
});

test('Cardz Marketcap is credited where data sources are listed', () => {
  const credit = sandbox.psaPopCreditHtml();
  assert.match(credit, /href="https:\/\/cardzmarketcap\.com\/data"/);
  assert.match(credit, />Cardz Marketcap</);
  assert.match(credit, /href="https:\/\/creativecommons\.org\/licenses\/by\/4\.0\/"/);
  assert.match(credit, />CC BY 4\.0</);
  assert.equal(/[-–—]/.test(visibleText(credit)), false, visibleText(credit));
  assert.match(source, /id="psaPopCredit"/);
  assert.match(source, /class="stitle">PSA population</);
  assert.match(source, /psaPopCreditHtml\(\)/, 'the account copy of settings uses the same credit');

  const licences = fs.readFileSync(path.join(root, 'docs', 'app', 'licenses', 'index.html'), 'utf8');
  assert.match(licences, /<h2>PSA population<\/h2>/);
  assert.match(licences, /href="https:\/\/cardzmarketcap\.com\/data"/);
  assert.match(licences, /Cardz Marketcap/);
  assert.match(licences, /CC BY 4\.0/);
  assert.match(licences, /href="https:\/\/creativecommons\.org\/licenses\/by\/4\.0\/"/);
  const section = licences.slice(licences.indexOf('<h2>PSA population</h2>'), licences.indexOf('<h2>Fonts</h2>'));
  assert.equal(/[-–—]/.test(visibleText(section)), false, visibleText(section));

  const home = fs.readFileSync(path.join(root, 'docs', 'index.html'), 'utf8');
  assert.match(home, /href="https:\/\/cardzmarketcap\.com\/data"/);
  assert.match(home, /Cardz Marketcap/);
  assert.match(home, /CC BY 4\.0/);
  assert.match(home, /PSA population counts, where a card has them/);
});

async function fetchPrices(body, priorPop) {
  const store = {};
  if (priorPop) store['palvault-psapop'] = JSON.stringify(priorPop);
  const sandbox = {
    apiBase: () => 'https://api.example.test',
    ebayReg: () => 'com',
    api: () => Promise.resolve({ ok: true, body }),
    toast() {}, priceFetchOk() {}, priceFetchFailed() {}, priceErr: () => 'err',
    saneSold: (_id, value) => value, stampSoldMark() {},
    lsGet: (key) => (Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null),
    lsSet: (key, value) => { store[key] = String(value); },
    localStorage: {
      setItem(key, value) { store[key] = String(value); },
      removeItem(key) { delete store[key]; },
      getItem: (key) => (Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null),
    },
    console: { warn() {} },
    renderFoot() {}, renderPriceSources() {}, render() {}, renderSetBrowse() {},
    renderFeatured() {}, updateRefreshLabel() {}, paintOpenPsaPop() {},
    _curPage: 'collection',
    PRICEBOOK: { 'EBP01-001': 9 }, PRICEMETA: {}, PRICEPREV: {}, PRICESRC: {},
    PRICEBOOK_SOLD: { 'EBP01-001': 8 }, PRICEMETA_SOLD: {}, PRICESRC_SOLD: {},
    PRICEASOF: 0, LIVE_ASOF: 0, SOLD_ASOF: 0, LIVE_COV: null, SOLD_COV: null,
    PSAPOP: {
      'EBP01-001': pop(4, 9),
      'EBP01-099': pop(1, 2),
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(
    ['psaCount', 'psaPopOf', 'psaPopFromBooks', 'fetchServerPrices'].map(appFunction).join('\n'),
    sandbox
  );
  await sandbox.fetchServerPrices(true);
  return { sandbox, store };
}

test('an empty price reply keeps the saved population', async () => {
  const prior = { 'EBP01-001': pop(4, 9), 'EBP01-099': pop(1, 2) };
  const { sandbox, store } = await fetchPrices({ prices: {}, live: {}, sold: {} }, prior);
  assert.equal(sandbox.PSAPOP['EBP01-001'].psa10, 4);
  assert.equal(sandbox.PSAPOP['EBP01-099'].psa10, 1);
  assert.equal(sandbox.PRICEBOOK['EBP01-001'], 9, 'the price book stays too');
  assert.equal(store['palvault-psapop'], JSON.stringify(prior), 'an empty reply is not written over the saved counts');
});

test('a reply with prices replaces population and drops cards the server omits or nulls', async () => {
  const { sandbox, store } = await fetchPrices({
    prices: {},
    live: {
      'EBP01-001': { market: 10, psa_pop: pop(3, 7) },
      'EBP01-002': { market: 5, psa_pop: null },
    },
    sold: {},
  });
  assert.equal(sandbox.PRICEBOOK['EBP01-001'], 10);
  assert.equal(sandbox.PSAPOP['EBP01-001'].psa10, 3);
  assert.equal(sandbox.PSAPOP['EBP01-001'].total, 7);
  assert.equal(sandbox.PSAPOP['EBP01-002'], undefined, 'a null psa_pop is not a figure');
  assert.equal(sandbox.PSAPOP['EBP01-099'], undefined, 'a card the server stopped sending is dropped');
  const saved = JSON.parse(store['palvault-psapop']);
  assert.equal(saved['EBP01-001'].psa10, 3);
  assert.equal(saved['EBP01-099'], undefined);
});

test('prices in the blended book are still a real reply', async () => {
  const { sandbox } = await fetchPrices({
    prices: { 'EBP01-008': { market: 2, psa_pop: pop(0, 1) } },
    live: {},
    sold: {},
  });
  assert.equal(sandbox.PRICEBOOK['EBP01-008'], 2);
  assert.equal(sandbox.PSAPOP['EBP01-008'].total, 1);
  assert.equal(sandbox.PSAPOP['EBP01-099'], undefined);
});

test('population without a market price does not replace the saved book', async () => {
  const { sandbox, store } = await fetchPrices({
    prices: { 'EBP01-050': { market: null, psa_pop: pop(6, 6) } },
    live: {},
    sold: {},
  });
  assert.equal(sandbox.PRICEBOOK['EBP01-001'], 9);
  assert.equal(sandbox.PSAPOP['EBP01-099'].psa10, 1);
  assert.equal(sandbox.PSAPOP['EBP01-050'], undefined);
  assert.equal(store['palvault-psapop'], undefined);
});

test('privacy text does not name Cardz Marketcap', () => {
  // The nightly import is pulled by the server. The app only reads psa_pop off the price payload
  // it already requests, so this source does not change what leaves the device.
  const privacy = fs.readFileSync(path.join(root, 'docs', 'privacy.html'), 'utf8');
  assert.equal(privacy.includes('Cardz'), false);
  assert.equal(privacy.includes('cardzmarketcap'), false);
});
