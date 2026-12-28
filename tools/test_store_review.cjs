'use strict';

// Run with: node tools/test_store_review.cjs
// The store rating sheet is the platform's own (Play In-App Review, StoreKit). SphereDex may ask
// after a kept scan, a collection milestone, a first deck, a wishlist find, a Set Sphere, or a
// Daily Pal Guess streak. Never on the first launch, never after a cancelled scan, and at most
// once per 30 days. The Settings row opens the store page directly. There is no
// "are you enjoying this?" step, and the web build has no bridge so it does nothing.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'paldeck.html'), 'utf8');
const gradle = fs.readFileSync(path.join(root, 'app', 'build.gradle.kts'), 'utf8');
const kotlin = fs.readFileSync(path.join(root, 'app', 'src', 'main', 'java', 'app', 'spheredex', 'MainActivity.kt'), 'utf8');
const swift = fs.readFileSync(path.join(root, 'ios', 'SphereDex', 'SphereDex', 'WebViewController.swift'), 'utf8');

const start = source.indexOf('  var REVIEW_KEY=');
const end = source.indexOf('  // The roadmap\'s version history', start);
assert.ok(start > 0 && end > start, 'the review block is in the source');
const slice = source.slice(start, end);
assert.doesNotMatch(slice, /\b(let|const)\s/, 'review block: no let or const');
assert.doesNotMatch(slice, /=>/, 'review block: no arrow functions');
assert.doesNotMatch(slice, /`/, 'review block: no template literals');
assert.doesNotMatch(slice, /\?\.|\?\?|\.includes\(|\.\.\./, 'review block: no ?. ?? includes or spread');

function boot(opts) {
  opts = opts || {};
  const store = {};
  const calls = [];
  const now = { t: opts.now || 1700000000000 };
  const owned = { n: opts.owned || 0 };
  const wished = Object.assign({}, opts.wished || {});
  const scrim = { hidden: opts.busy ? false : true };
  const photo = { hidden: opts.photo ? false : true };
  const detailOpen = { open: !!opts.detail };
  const detail = { classList: { contains(name) { return name === 'open' && detailOpen.open; } } };
  const bridge = opts.bridge === false ? undefined : {
    requestReview() { calls.push('request'); },
    openListing() { calls.push('listing'); },
  };
  const sb = {
    window: bridge ? { AndroidReview: bridge } : {},
    lsGet(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    lsSet(k, v) { store[k] = String(v); },
    $(id) {
      if (id === 'scanScrim' || id === 'scanReviewScrim') return scrim;
      if (id === 'multiScanScrim') return photo;
      if (id === 'scrim') return detail;
      return null;
    },
    SETTINGS: { scanLoop: false },
    collectionMilestoneCount() { return owned.n; },
    isWished(id) { return !!wished[id]; },
    has(e) { return !!(e && (e.qty > 0 || (e.graded && e.graded.length))); },
    JSON,
    Date: { now() { return now.t; } },
    _calls: calls,
    _store: store,
    _now: now,
    _owned: owned,
    _wished: wished,
    _scrim: scrim,
    _photo: photo,
    _detail: detailOpen,
  };
  vm.createContext(sb);
  vm.runInContext(slice, sb);
  return sb;
}

function sessions(sb, n) {
  for (let i = 0; i < n; i++) sb.reviewNoteLaunch();
}

test('the web build and a missing bridge do nothing', () => {
  const sb = boot({ bridge: false });
  sessions(sb, 3);
  sb.reviewNoteScans(40);
  sb._owned.n = 150;
  sb.reviewWatchOwned(0);
  sb.reviewNoteDeck();
  sb.reviewNoteSphere();
  sb.reviewNoteWishOwned('EBP01-001', false);
  sb.openStoreListing();
  sb.window.SDScanClosed(false);
  assert.deepEqual(sb._calls, []);
  assert.deepEqual(sb._store, {}, 'no review record is written without a shell');
});

test('the sheet waits for a second launch and for the 10th kept scan', () => {
  const sb = boot();
  sessions(sb, 1);
  for (let i = 0; i < 10; i++) sb.reviewNoteScans(1);
  assert.deepEqual(sb._calls, [], 'ten scans on the first launch do not ask');
  assert.equal(JSON.parse(sb._store['palvault-review']).scans, 10, 'the scans are remembered');

  const carried = boot();
  carried._store['palvault-review'] = sb._store['palvault-review'];
  sessions(carried, 1);
  carried.reviewNoteScans(1);
  assert.deepEqual(carried._calls, ['request'], 'one more kept scan on a later launch asks');

  const fresh = boot();
  sessions(fresh, 2);
  for (let i = 0; i < 9; i++) fresh.reviewNoteScans(1);
  assert.deepEqual(fresh._calls, [], 'nine scans is not enough');
  fresh.reviewNoteScans(1);
  assert.deepEqual(fresh._calls, ['request'], 'the 10th kept scan asks');
  assert.match(source, /REVIEW_SCANS=10/, 'kept scans stay at 10, a single pack is too soon');
});

test('a cancelled scan is not a success, and closing the camera on a miss does not ask', () => {
  const sb = boot();
  sessions(sb, 2);
  sb.reviewNoteScans(0);
  sb.reviewNoteScans(-3);
  sb.window.SDScanClosed(false);
  assert.deepEqual(sb._calls, []);
  assert.equal(JSON.parse(sb._store['palvault-review']).scans, 0);
  const cancel = source.slice(source.indexOf('$("scanCancel").onclick'), source.indexOf('$("scanConfirm").onclick'));
  assert.doesNotMatch(cancel, /reviewNoteScans/, 'Cancel does not count a scan');
});

test('the camera and the check sheet hold the ask until the person is done', () => {
  const sb = boot();
  sessions(sb, 2);
  for (let i = 0; i < 9; i++) sb.reviewNoteScans(1);
  sb.reviewHold = true;
  sb.reviewNoteScans(1);
  assert.deepEqual(sb._calls, [], 'not while the camera is coming back');
  sb.window.SDScanClosed(true);
  assert.deepEqual(sb._calls, [], 'a delivered card opens the check sheet, so this is not the moment');
  sb.reviewHold = true;
  sb.window.SDScanClosed(false);
  assert.deepEqual(sb._calls, ['request'], 'leaving the camera after a kept run asks once');

  const busy = boot();
  sessions(busy, 2);
  busy._scrim.hidden = false;
  for (let i = 0; i < 10; i++) busy.reviewNoteScans(1);
  assert.deepEqual(busy._calls, [], 'not over the open check sheet');
  busy._scrim.hidden = true;
  busy.reviewQuiet();
  assert.deepEqual(busy._calls, ['request']);
});

test('a collection milestone asks from 10 cards up, and the first launch only remembers it', () => {
  const first = boot({ owned: 10 });
  sessions(first, 1);
  first.reviewWatchOwned(9);
  assert.deepEqual(first._calls, [], 'not on the first launch');
  assert.equal(JSON.parse(first._store['palvault-review']).mileDue, 1);

  const second = boot();
  second._store['palvault-review'] = first._store['palvault-review'];
  sessions(second, 2);
  second._owned.n = 11;
  second.reviewWatchOwned(10);
  assert.deepEqual(second._calls, ['request'], 'the next success on a later launch asks');

  const early = boot({ owned: 1 });
  sessions(early, 2);
  early.reviewWatchOwned(0);
  assert.deepEqual(early._calls, [], 'the first card is too soon');

  const nine = boot({ owned: 9 });
  sessions(nine, 2);
  nine.reviewWatchOwned(8);
  assert.deepEqual(nine._calls, [], 'nine cards is not enough');

  const fresh = boot({ owned: 10 });
  sessions(fresh, 2);
  fresh.reviewWatchOwned(9);
  assert.deepEqual(fresh._calls, ['request']);
  fresh._calls.length = 0;
  fresh._owned.n = 25;
  fresh.reviewWatchOwned(24);
  assert.deepEqual(fresh._calls, [], 'a second milestone inside 30 days does not ask again');
});

test('the same device asks at most once per 30 days', () => {
  const sb = boot();
  sessions(sb, 2);
  for (let i = 0; i < 10; i++) sb.reviewNoteScans(1);
  assert.deepEqual(sb._calls, ['request']);
  sb._now.t += 10 * 24 * 60 * 60 * 1000;
  sb.reviewNoteScans(1);
  assert.deepEqual(sb._calls, ['request'], 'ten days later is still inside the gap');
  sb._now.t += 21 * 24 * 60 * 60 * 1000;
  sb.reviewNoteScans(1);
  assert.deepEqual(sb._calls, ['request', 'request'], 'after 30 days a new success may ask again');
  assert.match(source, /REVIEW_GAP=30\*24\*60\*60\*1000/);
});

test('the Settings row opens the store page and does not call the in app sheet', () => {
  const sb = boot();
  sb.openStoreListing();
  assert.deepEqual(sb._calls, ['listing']);
  const row = source.slice(source.indexOf('id="rateSetRow"'), source.indexOf('Privacy policy'));
  assert.match(row, /Rate SphereDex/);
  assert.match(row, /hidden/);
  assert.match(row, /Built solo and free with no ads\. A quick rating helps other Palworld TCG players find it\./);
  assert.doesNotMatch(row, /[-‐-―]/, 'no hyphens or dashes in the row');
  assert.doesNotMatch(row, /enjoying/i, 'the row does not ask whether someone is enjoying the app');
  assert.match(source, /rb\.onclick=function\(\)\{ openStoreListing\(\); \}/);
  const cap = source.slice(source.indexOf('var cap=$("rateCap")'), source.indexOf('function openSetSphere'));
  assert.doesNotMatch(cap, /Enjoying SphereDex/);
  assert.match(cap, /Rate SphereDex on the/);
  assert.match(cap, /Built solo and free with no ads\. A quick rating helps other Palworld TCG players find it\./);
  assert.match(cap, /reviewStoreUrl/);
  assert.doesNotMatch(cap, /storeUrl\(\)/, 'the achievements link is the review URL, not the update URL');
});

test('Android uses the Play review library and a market:// listing with an https fallback', () => {
  assert.match(gradle, /com\.google\.android\.play:review-ktx:2\.0\.2/);
  assert.match(kotlin, /ReviewManagerFactory/);
  assert.match(kotlin, /addJavascriptInterface\(ReviewBridge\(\), "AndroidReview"\)/);
  assert.match(kotlin, /fun requestReview\(\)/);
  assert.match(kotlin, /fun openListing\(\)/);
  assert.match(kotlin, /market:\/\/details\?id=/);
  assert.match(kotlin, /setPackage\("com\.android\.vending"\)/, 'market:// is pinned to Play, so another handler cannot swallow it');
  assert.match(kotlin, /https:\/\/play\.google\.com\/store\/apps\/details\?id=/);
  assert.match(kotlin, /window\.SDScanClosed && window\.SDScanClosed/);
});

test('the third distinct daily silhouette claim can ask, and the same day does not count twice', () => {
  const web = boot({ bridge: false });
  sessions(web, 3);
  web.reviewNoteDailyClaim('2026-12-01');
  assert.deepEqual(web._calls, []);
  assert.deepEqual(web._store, {}, 'the web build writes no review record');

  const early = boot();
  sessions(early, 2);
  ['2026-12-01', '2026-12-02'].forEach((day) => early.reviewNoteDailyClaim(day));
  early.reviewNoteDailyClaim('2026-12-02');
  assert.equal(JSON.parse(early._store['palvault-review']).claimDays.length, 2, 'a second claim on the same day is not a new day');
  assert.deepEqual(early._calls, [], 'two distinct days is not enough');

  const first = boot();
  sessions(first, 1);
  ['2026-12-01', '2026-12-02', '2026-12-03'].forEach((day) => first.reviewNoteDailyClaim(day));
  assert.equal(JSON.parse(first._store['palvault-review']).claimDays.length, 3);
  assert.deepEqual(first._calls, [], 'the third day on the first launch does not ask');

  const ready = boot();
  sessions(ready, 2);
  ['2026-12-01', '2026-12-02'].forEach((day) => ready.reviewNoteDailyClaim(day));
  ready.reviewNoteDailyClaim('2026-12-03');
  assert.deepEqual(ready._calls, ['request'], 'the third distinct day asks');
  ready._calls.length = 0;
  ready.reviewNoteDailyClaim('2026-12-03');
  assert.deepEqual(ready._calls, [], 'claiming the same day again does not ask inside the cooldown');

  const cool = boot();
  sessions(cool, 2);
  cool._store['palvault-review'] = JSON.stringify({
    sessions: 2, scans: 0, asked: cool._now.t, mileDue: 0,
    claimDays: ['2026-12-01', '2026-12-02'],
  });
  cool.reviewNoteDailyClaim('2026-12-03');
  assert.deepEqual(cool._calls, [], 'a third day inside 30 days does not ask');

  const busy = boot({ busy: true });
  sessions(busy, 2);
  ['2026-12-01', '2026-12-02', '2026-12-03'].forEach((day) => busy.reviewNoteDailyClaim(day));
  assert.deepEqual(busy._calls, [], 'not over the open check sheet');
  busy._scrim.hidden = true;
  busy.reviewQuiet();
  assert.deepEqual(busy._calls, ['request']);

  const win = source.slice(source.indexOf('if(won){ renderSphereThemes()'), source.indexOf('function renderRewards'));
  assert.match(win, /reviewNoteDailyClaim\(day\)/);
  assert.doesNotMatch(win, /enjoying/i);
  assert.match(source, /REVIEW_CLAIMS=3/);
});

test('a photo confirmation does not leave the camera hold stuck, and the photo sheet holds the ask', () => {
  const confirm = source.slice(source.indexOf('$("scanConfirm").onclick'), source.indexOf('var reviewClose='));
  const cancel = source.slice(source.indexOf('$("scanCancel").onclick'), source.indexOf('$("scanConfirm").onclick'));
  assert.match(confirm, /reviewLoopOn\(\) && !resumePhotoScan/);
  assert.match(cancel, /reviewLoopOn\(\) && !resumePhotoScan/);
  assert.doesNotMatch(confirm, /if\(reviewLoopOn\(\)\) reviewHold=true/);

  const photo = boot({ photo: true });
  sessions(photo, 2);
  for (let i = 0; i < 10; i++) photo.reviewNoteScans(1);
  assert.deepEqual(photo._calls, [], 'not over the open photo sheet');
  photo._photo.hidden = true;
  photo.reviewQuiet();
  assert.deepEqual(photo._calls, ['request'], 'closing the photo sheet releases the waiting ask');

  const hide = source.slice(source.indexOf('function hideMulti'), source.indexOf('function closePhoto'));
  assert.match(hide, /reviewQuiet\(\)/);
  const closeScan = source.slice(source.indexOf('function closeScanModal'), source.indexOf('function finishScan'));
  assert.ok(closeScan.indexOf('resume()') < closeScan.indexOf('reviewQuiet'), 'the photo sheet is back before the ask is considered');
});

test('a milestone add waits until the card detail sheet closes', () => {
  const detail = boot({ detail: true, owned: 10 });
  sessions(detail, 2);
  detail.reviewWatchOwned(9);
  assert.deepEqual(detail._calls, [], 'not over the open card sheet');
  detail._detail.open = false;
  detail.reviewQuiet();
  assert.deepEqual(detail._calls, ['request'], 'closing the card sheet releases the waiting ask');
  const close = source.slice(source.indexOf('function closeModal'), source.indexOf('var _sheetKey'));
  assert.match(close, /reviewQuiet\(\)/);
});

test('card detail Add buttons count toward a collection milestone', () => {
  const raw = source.slice(source.indexOf('$("addRawBtn").onclick'), source.indexOf('$("addGradedBtn").onclick'));
  const graded = source.slice(source.indexOf('$("addGradedBtn").onclick'), source.indexOf('$("mClose").onclick'));
  assert.match(raw, /collectionMilestoneCount\(\)/);
  assert.match(raw, /reviewWatchOwned\(ownedBefore\)/);
  assert.ok(raw.indexOf('collectionMilestoneCount') < raw.indexOf('changeRaw'), 'the count is taken before the raw add');
  assert.match(graded, /collectionMilestoneCount\(\)/);
  assert.match(graded, /reviewWatchOwned\(ownedBefore\)/);
  assert.ok(graded.indexOf('collectionMilestoneCount') < graded.indexOf('gwork.push'), 'the count is taken before the graded add');
  assert.match(raw, /reviewNoteWishOwned/);
  assert.match(graded, /reviewNoteWishOwned/);
  assert.doesNotMatch(raw + graded, /enjoying/i, 'the add buttons do not ask whether someone is enjoying the app');
});

test('creating a first deck can ask, and a later deck does not count as the first', () => {
  const first = boot();
  sessions(first, 1);
  first.reviewNoteDeck();
  assert.deepEqual(first._calls, [], 'not on the first launch');
  assert.equal(JSON.parse(first._store['palvault-review']).deckDue, 1);

  const later = boot();
  later._store['palvault-review'] = first._store['palvault-review'];
  sessions(later, 1);
  later.reviewQuiet();
  assert.deepEqual(later._calls, ['request'], 'a later quiet moment after the first deck asks');

  const ready = boot();
  sessions(ready, 2);
  ready.reviewNoteDeck();
  assert.deepEqual(ready._calls, ['request']);

  const busy = boot({ busy: true });
  sessions(busy, 2);
  busy.reviewNoteDeck();
  assert.deepEqual(busy._calls, [], 'not over the open check sheet');
  busy._scrim.hidden = true;
  busy.reviewQuiet();
  assert.deepEqual(busy._calls, ['request']);

  const create = source.slice(source.indexOf('function newDeck()'), source.indexOf('/* EVENT LOG BEGIN */'));
  assert.match(create, /reviewNoteDeck\(\)/);
  assert.match(create, /first=!decks\(\)\.length/);
});

test('marking a wishlisted card as owned can ask, and a second copy does not', () => {
  const miss = boot();
  sessions(miss, 2);
  miss.reviewNoteWishOwned('EBP01-001', false);
  assert.deepEqual(miss._calls, [], 'an unwished card is not a wishlist find');

  const already = boot({ wished: { 'EBP01-001': true } });
  sessions(already, 2);
  already.reviewNoteWishOwned('EBP01-001', true);
  assert.deepEqual(already._calls, [], 'adding another copy of a card already owned does not ask');

  const first = boot({ wished: { 'EBP01-001': true } });
  sessions(first, 1);
  first.reviewNoteWishOwned('EBP01-001', false);
  assert.deepEqual(first._calls, [], 'not on the first launch');
  assert.equal(JSON.parse(first._store['palvault-review']).wishDue, 1);

  const ready = boot({ wished: { 'EBP01-001': true } });
  sessions(ready, 2);
  ready.reviewNoteWishOwned('EBP01-001', false);
  assert.deepEqual(ready._calls, ['request']);

  const add = source.slice(source.indexOf('function addToCollection'), source.indexOf('// ---- Rich scan confirmation'));
  assert.match(add, /reviewWasOwned\(cardId\)/);
  assert.match(add, /reviewNoteWishOwned\(cardId, wasOwned\)/);
  assert.match(slice, /STATE\.cols/);
  const ownedElsewhere = boot({ wished: { 'EBP01-001': true } });
  sessions(ownedElsewhere, 2);
  ownedElsewhere.STATE = {
    cols: [
      { own: { 'EBP01-001': { qty: 1 } } },
      { own: {} },
    ],
  };
  assert.equal(ownedElsewhere.reviewWasOwned('EBP01-001'), true, 'owned in another collection still counts as already owned');
  ownedElsewhere.reviewNoteWishOwned('EBP01-001', ownedElsewhere.reviewWasOwned('EBP01-001'));
  assert.deepEqual(ownedElsewhere._calls, [], 'a wishlisted card already owned elsewhere is not a new find');
});

test('earning a first Set Sphere can ask', () => {
  const first = boot();
  sessions(first, 1);
  first.reviewNoteSphere();
  assert.deepEqual(first._calls, [], 'not on the first launch');
  assert.equal(JSON.parse(first._store['palvault-review']).sphereDue, 1);

  const ready = boot();
  sessions(ready, 2);
  ready.reviewNoteSphere();
  assert.deepEqual(ready._calls, ['request']);

  const rewards = source.slice(source.indexOf('function checkRewards()'), source.indexOf('function celebrateRarity'));
  assert.match(rewards, /reviewNoteSphere\(\)/);
  assert.match(rewards, /if\(changed\) try\{ reviewNoteSphere\(\); \}/, 'a live Set Sphere award can ask');
  assert.doesNotMatch(rewards, /!hadSphere/, 'a skipped baseline award must not block the next live sphere');
  assert.match(source, /setSpheres:\{\}/, 'a new empty collection starts with an empty sphere map');
  assert.ok(source.indexOf('baselineAllSetSpheres()') < source.indexOf('renderHome(); renderReleases();'), 'load baselines older collections before Home checks rewards');

  const once = boot();
  sessions(once, 2);
  once.reviewNoteSphere();
  assert.deepEqual(once._calls, ['request']);
  once._calls.length = 0;
  once._now.t += 31 * 24 * 60 * 60 * 1000;
  once.reviewNoteSphere();
  assert.deepEqual(once._calls, [], 'a later Set Sphere does not ask again');
  assert.equal(JSON.parse(once._store['palvault-review']).sphereNoted, 1);
});

function extractFn(name) {
  const match = new RegExp('\\bfunction\\s+' + name + '\\s*\\(').exec(source);
  assert.ok(match, 'App function exists: ' + name);
  for (let end = source.indexOf('}', match.index); end >= 0; end = source.indexOf('}', end + 1)) {
    const declaration = source.slice(match.index, end + 1);
    try { new vm.Script('(' + declaration + ')'); } catch (_) { continue; }
    return declaration;
  }
  throw new Error('Could not extract ' + name);
}

function bootSpheres(opts) {
  opts = opts || {};
  const sb = boot(opts);
  const cards = [{ id: 'S1', set: 'EBP01' }, { id: 'S2', set: 'EBP01' }];
  const col = {
    id: 'c1',
    own: opts.complete ? { S1: { qty: 1 }, S2: { qty: 1 } } : {},
  };
  if (opts.setSpheres !== undefined) col.setSpheres = opts.setSpheres;
  sb.STATE = { cols: [col], active: 'c1' };
  sb.own = col.own;
  sb.CARDS = cards;
  sb.SET_SPHERE_TRACKS = [{ id: 'EBP01', available: true }];
  sb.activeCol = () => col;
  sb.setSphereCards = (track) => cards.filter((c) => track && c.set === track.id);
  sb.ownsForCompletion = (card) => !!(card && col.own[card.id] && sb.has(col.own[card.id]));
  sb.save = () => {};
  sb.rewardToast = () => {};
  sb.checkSphereUnlock = () => {};
  vm.runInContext([
    extractFn('colOwnsCard'),
    extractFn('baselineSetSpheres'),
    extractFn('baselineAllSetSpheres'),
    extractFn('checkRewards'),
  ].join('\n'), sb);
  sessions(sb, 2);
  return { sb, col };
}

test('a set finished before checkRewards still asks, and pre upgrade backfill stays quiet', () => {
  const live = bootSpheres({ complete: true });
  assert.equal(live.col.setSpheres, undefined, 'the new collection starts with no sphere map');
  live.sb.checkRewards();
  assert.deepEqual(live.sb._calls, ['request'], 'a set completed before Home or Rewards still asks');
  assert.ok(live.col.setSpheres.EBP01, 'the live award is recorded');

  const upgraded = bootSpheres({ complete: true });
  upgraded.sb.baselineAllSetSpheres();
  assert.ok(upgraded.col.setSpheres.EBP01, 'load records the already complete set');
  assert.deepEqual(upgraded.sb._calls, [], 'pre upgrade backfill does not prompt');
  upgraded.sb.checkRewards();
  assert.deepEqual(upgraded.sb._calls, [], 'Home after backfill still does not prompt');
});

test('iOS uses StoreKit on the 15 deployment target and the write-review page from Settings', () => {
  const spec = fs.readFileSync(path.join(root, 'ios', 'SphereDex', 'project.yml'), 'utf8');
  assert.match(spec, /iOS: "15\.0"/);
  assert.match(swift, /import StoreKit/);
  assert.match(swift, /AppStore\.requestReview\(in: scene\)/);
  assert.match(swift, /SKStoreReviewController\.requestReview\(in: scene\)/);
  assert.match(swift, /https:\/\/apps\.apple\.com\/app\/id6804377686\?action=write-review/);
  assert.match(swift, /name: "sdreview"/);
  assert.match(swift, /window\.AndroidReview = \{/);
  assert.match(swift, /requestReview: function \(\) \{ try \{ window\.webkit\.messageHandlers\.sdreview\.postMessage\('request'\)/);
  assert.match(swift, /openListing: function \(\) \{ try \{ window\.webkit\.messageHandlers\.sdreview\.postMessage\('listing'\)/);
  assert.match(swift, /window\.SDScanClosed && window\.SDScanClosed/);
  assert.doesNotMatch(swift, /requestStoreReview\(\)[\s\S]{0,80}openWriteReview/, 'the listing path is not the in app sheet');
});

test('manual iOS review links use the write review composer, and update links stay on the listing', () => {
  assert.match(source, /function reviewStoreUrl\(\)/);
  assert.match(source, /STORE_IOS\+"\?action=write-review"/);
  assert.match(source, /var STORE_IOS = "https:\/\/apps\.apple\.com\/app\/id6804377686"/);
  const update = source.slice(source.indexOf('if(s.kind==="update")'), source.indexOf('if(s.kind==="release"'));
  assert.match(update, /storeUrl\(\)/);
  assert.doesNotMatch(update, /reviewStoreUrl|write-review/, 'the update slide keeps the plain store listing');
  const cap = source.slice(source.indexOf('var cap=$("rateCap")'), source.indexOf('function openSetSphere'));
  assert.match(cap, /reviewStoreUrl\(\)/);
});

test('store review stays ungated, unrewarded, and silent on the web', () => {
  assert.doesNotMatch(slice, /enjoying/i);
  assert.doesNotMatch(source.slice(source.indexOf('id="rateSetRow"'), source.indexOf('Privacy policy')), /enjoying/i);
  const badges = source.slice(source.indexOf('var badges=['), source.indexOf('host.innerHTML=badges'));
  assert.doesNotMatch(badges, /review|rating/i, 'no badge is earned by rating');
  assert.match(source, /rr\.hidden=!nativeReview\(\)/, 'the Settings row stays hidden without a store shell');
  assert.match(source, /if\(!nativeReview\(\)\) return;/, 'every automatic ask no ops without a shell');
});
