'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '../src/paldeck.html'), 'utf8');
function section(begin, end) {
  const start = src.indexOf(begin), stop = src.indexOf(end, start);
  assert.ok(start >= 0 && stop > start, begin);
  return src.slice(start, stop);
}
function fn(name) {
  const start = src.indexOf('  function ' + name + '(');
  assert.ok(start >= 0, name);
  for (let i = src.indexOf('}', start); i >= 0; i = src.indexOf('}', i + 1)) {
    const code = src.slice(start, i + 1);
    try { new vm.Script('(' + code + ')'); } catch (_) { continue; }
    return code;
  }
  throw new Error('Could not read ' + name);
}

// Exercise the shipped booster rows and product dates, including the special Soul outside
// the numbered EBP02 runs. A partial list should never be enough to earn a trophy.
const data = vm.runInNewContext(section('  var RAW = ', '  var SETS = ') +
  section('  var SEALED = ', '  // ---- Auto release-date updates') +
  '({cards:RAW.concat(RAW2).map(a => ({id:a[0], set:a[12] || "EBP01"})), products:SEALED})');
const logic = section('  var SPHERE_TIERS = ', '  function sphereRank(') +
  src.match(/var _MONIX=\{[^}]+\};/)[0] + '\n' +
  ['sealDate', 'monthOverTime', 'sealShipped', 'has', 'ownsForCompletion', 'nextSphereMissingGoal', 'pctOf',
    'renderRewards', 'renderAchievements', 'openSetSphere', 'checkRewards',
    'hasOwn', 'plainObj', 'mergeCol'].map(fn).join('\n');

function app() {
  const col = {setSpheres:{}, own:{}};
  const nodes = {rewardGrid:element(), rewardCap:element(), achievementGrid:element()};
  function element() {
    return {children:[], appendChild(el) { this.children.push(el); }, querySelector:() => null};
  }
  class Clock extends Date { static now() { return Clock.day; } }
  Clock.day = new Date(2026, 11, 24).getTime();
  const ctx = vm.createContext({
    Date:Clock, CARDS:data.cards, TOTAL:data.cards.length, SEALED:data.products,
    SET_TOTAL:{}, RELEASE_OVERRIDES:{}, sweepOwnsDisplayedDay:() => false,
    activeCol:() => col, own:col.own, o:id => col.own[id] || {},
    document:{createElement:element}, $:id => nodes[id], nodes,
    save:() => ctx.saved.push(JSON.stringify(col)), saved:[],
    openSet:(...args) => {ctx.opened = args;}, checkSphereUnlock() {}, rewardToast() {},
    icon:() => '', esc:String, sphereSVG:() => '', renderDailyGuess() {}, renderSphereThemes() {},
    decks:() => [], wishCount:() => 0, sealItem:() => null, dailyStats:() => ({}),
    statueShared:() => false, effigyImg:() => ''
  });
  for (const c of ctx.CARDS) ctx.SET_TOTAL[c.set] = (ctx.SET_TOTAL[c.set] || 0) + 1;
  vm.runInContext(logic, ctx);
  return ctx;
}

function relaxaurusBadge(a) {
  return a.nodes.achievementGrid.innerHTML.split('class="achievement ').find(tile => tile.includes('Relaxaurus Effigy'));
}

test('Mega Sphere tracks the release day and full Legends Awaken catalogue, even within one session', () => {
  const a = app(), [pal, mega, giga] = a.SET_SPHERE_TRACKS;
  a.Date.day = new Date(2026, 9, 29, 23, 59).getTime();
  assert.ok(pal.available);
  assert.equal(mega.available, false);
  a.Date.day = new Date(2026, 9, 30).getTime();
  assert.equal(mega.sphere.name, 'Mega Sphere');
  assert.ok(mega.available);
  assert.equal(a.setSphereCards(mega).length, 165);
  a.RELEASE_OVERRIDES['box-bp02'] = 'Nov 2, 2026';
  assert.equal(mega.available, false);
  a.Date.day = new Date(2026, 11, 24).getTime();
  assert.ok(mega.available);
  assert.equal(giga.available, false, 'trial decks cannot switch on a booster reward');
  a.SET_TOTAL.EBP02 = 164;
  assert.equal(mega.available, false);
  assert.equal(a.setSphereCards(mega).length, 0);
});

test('Mega shows the missing printing and opens the exact missing list without awarding the Sphere', () => {
  const a = app();
  for (const c of a.CARDS) if (c.id !== 'ESOUL-011') a.own[c.id] = {qty:3};
  a.checkRewards();
  assert.ok(a.activeCol().setSpheres.EBP01);
  assert.ok(!a.activeCol().setSpheres.EBP02);
  const goal = a.nextSphereMissingGoal();
  assert.equal(goal.track.id, 'EBP02');
  assert.equal(goal.remaining, 1);
  assert.equal(goal.items[0].card.id, 'ESOUL-011');
  a.renderRewards();
  assert.equal(a.nodes.rewardCap.innerHTML, '1 of 2 earned');
  assert.match(relaxaurusBadge(a), /^"/);
  const mega = a.nodes.rewardGrid.children[0].children[1];
  assert.match(mega.innerHTML, /1 card left/);
  mega.onclick();
  assert.deepEqual(a.opened, ['EBP02','missing']);
});

test('A complete collection from an older install earns Mega once, immediately and permanently', () => {
  const a = app();
  delete a.activeCol().setSpheres;
  for (const c of a.CARDS) a.own[c.id] = {qty:1};
  a.own['ESOUL-011'] = {graded:[{}]};
  a.checkRewards();
  assert.equal(a.saved.length, 1);
  assert.equal(JSON.parse(a.saved[0]).setSpheres.EBP02.earnedAt, a.Date.day);
  delete a.own['ESOUL-011'];
  a.checkRewards();
  assert.equal(a.saved.length, 1);
  assert.equal(a.nextSphereMissingGoal(), null);
  a.renderRewards();
  assert.match(a.nodes.rewardCap.innerHTML, /Master collector/);
  assert.match(relaxaurusBadge(a), /^earned"/);
  const mega = a.nodes.rewardGrid.children[0].children[1];
  assert.match(mega.innerHTML, /Earned/);
  mega.onclick();
  assert.deepEqual(a.opened, ['EBP02','all']);
});

test('Merging the same collection keeps the first earning date on either device', () => {
  const a = app(), now = a.Date.day;
  const pal = {earnedAt:now - 400}, mega = {earnedAt:now - 200};
  const local = {setSpheres:{EBP01:pal}}, remote = {setSpheres:{EBP02:mega}};
  const plain = value => JSON.parse(JSON.stringify(value));
  for (const [left, right] of [[local,remote], [remote,local]]) {
    const combined = a.mergeCol(left, right);
    assert.deepEqual(plain(combined.setSpheres), {EBP01:pal, EBP02:mega});
    assert.deepEqual(plain(a.mergeCol(combined, {setSpheres:{EBP02:{earnedAt:now}}}).setSpheres), {EBP01:pal, EBP02:mega});
    assert.deepEqual(plain(a.mergeCol(combined, {setSpheres:{EBP02:pal}}).setSpheres), {EBP01:pal, EBP02:pal});
  }
  assert.deepEqual(local.setSpheres, {EBP01:pal});
  assert.deepEqual(remote.setSpheres, {EBP02:mega});
  assert.equal(a.mergeCol({}, {}).setSpheres, undefined);
});

test('Only confirmed set awards with valid, own timestamps can enter a merged shelf', () => {
  const a = app(), now = a.Date.day;
  const map = JSON.parse('{"__proto__":{"bad":true},"constructor":{"bad":true}}');
  map.EBP01 = {earnedAt:now, extra:true};
  map.EBP03 = map.ETD04 = {earnedAt:now};
  const remote = {setSpheres:map};
  for (const bad of [true, {}, [], null, Object.create({earnedAt:now}),
    ...[0, -1, NaN, Infinity, 1.25, String(now), now + 100].map(earnedAt => ({earnedAt}))]) {
    const awards = a.mergeCol({setSpheres:{EBP02:bad}}, remote).setSpheres;
    assert.deepEqual(Object.keys(awards), ['EBP01']);
    assert.deepEqual(Object.keys(awards.EBP01), ['earnedAt']);
    assert.equal(awards.bad, undefined);
  }
  const inherited = {setSpheres:Object.create({EBP02:{earnedAt:now}})};
  assert.deepEqual(Object.keys(a.mergeCol({}, inherited).setSpheres), []);
});
