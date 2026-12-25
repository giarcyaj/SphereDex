'use strict';

// Release dates for Eternal Ascent. The EN booster moved from 29 Jan 2027 to 30 Jan 2027.
// Trial decks stay 18 Dec 2026. A stale sweep row must not put the booster back, and an
// uncoded duplicate must not become a second product.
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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONIX = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

function releaseSandbox(sealed, expansions) {
  const store = {};
  const sb = {
    SEALED: sealed,
    BROWSE_EXPANSIONS: expansions,
    RELEASE_OVERRIDES: {},
    RO_KEY: 'palvault-release-dates',
    MONTHS, _MONIX: MONIX,
    Date, Math, isNaN, isFinite, Number, String, JSON,
    decodeEntities: (x) => String(x == null ? '' : x),
    apiBase: () => '',
    lsGet: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    lsSet: (k, v) => { store[k] = String(v); },
    window: {}
  };
  vm.createContext(sb);
  vm.runInContext([
    'monDateTime', 'releaseDayTime', 'monthOverTime', 'sealKind', 'sweepOwnsDisplayedDay', 'retireHeadlineDay',
    'saveReleaseOverrides', 'loadReleaseOverrides', 'sealDate', 'sealPreRaw', 'asofMs', 'adoptServerDate',
    'releaseAlias', 'relNews', 'applyReleases', 'parseNewsDate', 'buildReleaseOverrides'
  ].map(appFunction).join('\n'), sb);
  return sb;
}

function baked() {
  return [
    { id: 'td-ea-rg', set: 'Eternal Ascent', name: 'Trial Deck, Red · Green', code: 'TD03', pre: true, date: 'Dec 18, 2026', nk: ['TD03', 'Red・Green'] },
    { id: 'td-ea-bp', set: 'Eternal Ascent', name: 'Trial Deck, Blue · Purple', code: 'TD04', pre: true, date: 'Dec 18, 2026', nk: ['TD04', 'Blue・Purple'] },
    { id: 'box-bp03', set: 'Eternal Ascent', name: 'Booster Box', code: 'BP03', pre: true, date: 'Jan 30, 2027', banner: 'BOX_BANNER_BP03', nk: ['BP03', 'Eternal Ascent'], link: 'https://en.palworld-official-cardgame.com/news/post-15', srcAt: '2026-11-06T03:13:14Z' },
    { id: 'pack-bp03', set: 'Eternal Ascent', name: 'Booster Pack', pre: true, date: 'Jan 30, 2027', nk: ['BP03', 'Eternal Ascent'], link: 'https://en.palworld-official-cardgame.com/news/post-15', srcAt: '2026-11-06T03:13:14Z' },
    { id: 'box-bp02', set: 'Legends Awaken', name: 'Booster Box', code: 'BP02', pre: true, date: 'Oct 30, 2026', nk: ['Legends Awaken'] }
  ];
}

test('timeline dates keep the local day and year, and only precise days can be next', () => {
  const sb = releaseSandbox([], []);
  const today = new Date(2026, 11, 24, 17);
  sb.Date = class extends Date {
    constructor(...args) { super(...(args.length ? args : [today.getTime()])); }
    static now() { return today.getTime(); }
  };
  sb.esc = String;
  vm.runInContext(['releaseYmd', 'releaseDaysUntil', 'releaseTrackDate'].map(appFunction).join('\n'), sb);
  const past = sb.releaseTrackDate('Dec 18, 2026');
  const now = sb.releaseTrackDate('2026-12-24');
  const future = sb.releaseTrackDate('Jan 30, 2027');
  assert.equal(past.live, true);
  assert.equal(past.upcoming, false);
  assert.equal(now.status, 'Releases today');
  assert.equal(now.upcoming, true);
  assert.equal(now.live, true);
  assert.equal(future.live, false);
  assert.equal(future.upcoming, true);
  assert.equal(future.status, 'Releases in 37 days');
  assert.match(future.html, /datetime="2027-01-30"/);
  assert.match(future.html.replace(/<[^>]*>/g, ''), /30 Jan 2027/);
  assert.ok(past.order < now.order && now.order < future.order);
  const month = sb.releaseTrackDate('late Oct 2026');
  const tba = sb.releaseTrackDate('');
  assert.match(month.html, /late Oct 2026/);
  assert.match(tba.html, /Date TBA/);
  assert.ok(month.order < past.order && tba.order > future.order);
  for (const partial of [month, tba]) {
    assert.doesNotMatch(partial.html, /datetime=/);
    assert.equal(partial.status, 'Day unconfirmed');
    assert.ok(!partial.upcoming && !partial.live);
  }
});

test('the release track matches packs and boxes to their sets and keeps reprints separate', () => {
  const sb = releaseSandbox([], []);
  sb.OPEN_WORTH = {
    'box-bp03': { set: 'EBP03' },
    'pack-bp03': { set: 'EBP03' },
    'box-ebp01-2e': { set: 'EBP01', reprint: 1 }
  };
  sb.TRIAL_DECKS = { ETD01: { sealed: 'td-rb' } };
  vm.runInContext(['trialDeckSetOfSealed', 'releaseProductSet'].map(appFunction).join('\n'), sb);
  assert.equal(sb.releaseProductSet({ id: 'td-rb' }), 'ETD01');
  assert.equal(sb.releaseProductSet({ id: 'box-ebp01-2e' }), '');
  assert.deepEqual(baked().map(sb.releaseProductSet), ['ETD03', 'ETD04', 'EBP03', 'EBP03', 'EBP02']);
});

const DELAY = 'Notice of Release Date Delay for Booster Pack "Eternal Ascent" The booster was originally scheduled for release on Friday, January 29, 2027. (Before) Scheduled for release on Friday, January 29, 2027 (After) Scheduled for release on Saturday, January 30, 2027';
const MIXED = 'Trial Deck "Eternal Ascent Red・Green" release date December 18, 2026. Booster Pack Eternal Ascent release date January 30, 2027.';

test('a delay notice adopts 30 Jan and a mixed post does not give the booster the trial deck day', () => {
  const sb = releaseSandbox(baked(), []);
  const box = sb.SEALED.filter((p) => p.id === 'box-bp03')[0];
  const deck = sb.SEALED.filter((p) => p.id === 'td-ea-rg')[0];
  assert.equal(sb.parseNewsDate(DELAY, '2026-11-06', box), 'Jan 30, 2027');
  assert.equal(sb.parseNewsDate(MIXED, '2026-11-06', box), 'Jan 30, 2027');
  assert.equal(sb.parseNewsDate(MIXED, '2026-11-06', deck), 'Dec 18, 2026');
  // One date, unchanged: the first day in the item.
  assert.equal(sb.parseNewsDate('Sleeve set will ship October 16, 2026', '2026-10-01', { name: '', nk: ['Card Set Vol'] }), 'Oct 16, 2026');
});

test('news keeps the booster on 30 Jan when a trial deck post is newer', () => {
  // Live /api/news on 6 Nov led with the trial deck post. It names the set and only 18 Dec.
  // The booster post is the next item. Newest match must not borrow the trial deck day.
  const sealed = baked();
  const sb = releaseSandbox(sealed, []);
  const changed = sb.buildReleaseOverrides([
    { date: '2026-11-06', title: 'Trial Decks Eternal Ascent', summary: 'Trial Decks Eternal Ascent Red・Green and Blue・Purple descend into stores on December 18! Preorder at your local game store.' },
    { date: '2026-11-06', title: 'Booster Pack Eternal Ascent', summary: 'Booster Pack Eternal Ascent arrives in stores on January 30, 2027!' },
    { date: '2026-11-06', title: 'Delay', summary: DELAY }
  ]);
  assert.equal(changed, true);
  // The boosters already carry the announcement clock, so a headline cannot cover them.
  assert.equal(sb.RELEASE_OVERRIDES['box-bp03'], undefined);
  assert.equal(sb.RELEASE_OVERRIDES['pack-bp03'], undefined);
  assert.equal(sb.sealDate(sealed.filter((p) => p.id === 'box-bp03')[0]), 'Jan 30, 2027');
  assert.equal(sb.sealDate(sealed.filter((p) => p.id === 'pack-bp03')[0]), 'Jan 30, 2027');
  assert.equal(sb.RELEASE_OVERRIDES['td-ea-rg'], 'Dec 18, 2026');
  assert.equal(sb.RELEASE_OVERRIDES['td-ea-bp'], 'Dec 18, 2026');
  assert.equal(sb.RELEASE_OVERRIDES['box-bp02'], undefined);
});

test('the baked UTC instant matches a millisecond stamp and the same moment with an offset', () => {
  const sb = releaseSandbox(baked(), []);
  const bakedAt = sb.asofMs('2026-11-06T03:13:14Z');
  assert.ok(bakedAt > 0);
  assert.equal(sb.asofMs('2026-11-06T03:13:14.000Z'), bakedAt);
  assert.equal(sb.asofMs('2026-11-06T12:13:14+09:00'), bakedAt);
  assert.equal(sb.asofMs('2026-11-06T03:13:14'), 0, 'naive, including a raw _gmt value, is not a stamp');
  const realNow = sb.Date.now;
  try {
    sb.Date.now = function() { return Date.parse('2026-11-06T12:00:00Z'); };
    assert.equal(sb.asofMs('2026-11-07T12:00:01Z'), 0, 'more than 24 hours ahead is rejected');
    assert.ok(sb.asofMs('2026-11-07T11:00:00Z') > 0, 'a stamp inside 24 hours is still a stamp');
  } finally {
    sb.Date.now = realNow;
  }
  const sealed = baked();
  const app = releaseSandbox(sealed, []);
  app.applyReleases({
    version: 2,
    products: [
      { id: 'box-bp03', set: 'Eternal Ascent', name: 'Booster Box', code: 'BP03', date: 'Jan 29, 2027', asOf: '2026-11-06T03:13:14.000Z', link: 'https://en.palworld-official-cardgame.com/news/post-15' }
    ]
  });
  assert.equal(sealed.filter((p) => p.id === 'box-bp03')[0].date, 'Jan 30, 2027', 'the same instant does not replace the day');
});

test('a headline correction to an earlier day is the new day, not the original one', () => {
  // Synthetic. Not an Eternal Ascent date. The corrected day is earlier than the day it replaces.
  const sb = releaseSandbox(baked(), []);
  const box = sb.SEALED.filter((p) => p.id === 'box-bp03')[0];
  const text = 'Booster Pack "Sample Set" release date corrected to March 2, 2027, instead of the original date of June 20, 2027.';
  assert.equal(sb.parseNewsDate(text, '2026-10-01', box), 'Mar 2, 2027');
});

test('a stale earlier sweep date and an uncoded duplicate do not move the baked booster', () => {
  const sealed = baked();
  const expansions = [{ name: 'Eternal Ascent', upcoming: true, release: 'Dec 18, 2026', logo: 'LOGO_BP03' }];
  const sb = releaseSandbox(sealed, expansions);
  const changed = sb.applyReleases({
    version: 1793951111865,
    products: [
      { id: 'box-bp03', set: 'Eternal Ascent', name: 'Booster Box', code: 'BP03', date: 'Jan 29, 2027', link: 'https://en.palworld-official-cardgame.com/news/post-10' },
      { id: 'pack-bp03', set: 'Eternal Ascent', name: 'Booster Pack', date: 'Jan 29, 2027' },
      { id: 'box-eternal-ascent', set: 'Eternal Ascent', name: 'Booster Box', date: 'Dec 18, 2026' },
      { id: 'pack-eternal-ascent', set: 'Eternal Ascent', name: 'Booster Pack', date: 'Dec 18, 2026' }
    ],
    sets: { 'Eternal Ascent': { logo: '', release: 'Jan 29, 2027' } }
  });
  assert.equal(changed, false);
  assert.equal(sealed.map((p) => p.id).join(','), 'td-ea-rg,td-ea-bp,box-bp03,pack-bp03,box-bp02');
  assert.equal(sealed.filter((p) => p.id === 'box-bp03')[0].date, 'Jan 30, 2027');
  assert.equal(sealed.filter((p) => p.id === 'pack-bp03')[0].date, 'Jan 30, 2027');
  assert.equal(sealed.filter((p) => p.id === 'td-ea-rg')[0].date, 'Dec 18, 2026');
  assert.equal(sealed.filter((p) => p.id === 'box-bp02')[0].date, 'Oct 30, 2026');
  assert.equal(expansions[0].release, 'Dec 18, 2026', 'an existing expansion keeps its first street date');
});

test('an equal asOf replay does not replace an existing set logo or street day', () => {
  const sealed = baked();
  const expansions = [{ name: 'Eternal Ascent', upcoming: true, release: 'Dec 18, 2026', logo: 'LOGO_BP03' }];
  const sb = releaseSandbox(sealed, expansions);
  const changed = sb.applyReleases({
    version: 9,
    products: [
      { id: 'box-bp03', set: 'Eternal Ascent', name: 'Booster Box', code: 'BP03', date: 'Jan 29, 2027', asOf: '2026-11-06T03:13:14.000Z', link: 'https://en.palworld-official-cardgame.com/news/post-15' }
    ],
    sets: { 'Eternal Ascent': { logo: 'LOGO_OTHER', release: 'Jan 29, 2027' } }
  });
  assert.equal(changed, false);
  assert.equal(sealed.filter((p) => p.id === 'box-bp03')[0].date, 'Jan 30, 2027');
  assert.equal(expansions[0].logo, 'LOGO_BP03');
  assert.equal(expansions[0].release, 'Dec 18, 2026');
});

test('a newer announcement moves the day in either direction, and an older source does not', () => {
  const sealed = baked();
  const sb = releaseSandbox(sealed, [{ name: 'Eternal Ascent', upcoming: true, release: 'Dec 18, 2026', logo: '' }]);
  // Synthetic later delay. The clock is newer than post-15, so the later day applies.
  sb.applyReleases({
    version: 2,
    products: [
      { id: 'box-bp03', set: 'Eternal Ascent', name: 'Booster Box', code: 'BP03', date: 'Feb 6, 2027', asOf: '2026-11-06T04:00:00.000Z', link: 'https://en.example/later' },
      { id: 'pack-bp03', set: 'Eternal Ascent', name: 'Booster Pack', date: 'Feb 6, 2027', asOf: '2026-11-06T04:00:00.000Z', link: 'https://en.example/later' }
    ]
  });
  assert.equal(sealed.filter((p) => p.id === 'box-bp03')[0].date, 'Feb 6, 2027');
  // Synthetic earlier correction, newer again than the delay above.
  sb.applyReleases({
    version: 3,
    products: [
      { id: 'box-bp03', set: 'Eternal Ascent', name: 'Booster Box', code: 'BP03', date: 'Jan 15, 2027', asOf: '2026-11-06T14:00:00+09:00', link: 'https://en.example/earlier' },
      { id: 'pack-bp03', set: 'Eternal Ascent', name: 'Booster Pack', date: 'Jan 15, 2027', asOf: '2026-11-06T14:00:00+09:00', link: 'https://en.example/earlier' }
    ]
  });
  assert.equal(sealed.filter((p) => p.id === 'box-bp03')[0].date, 'Jan 15, 2027');
  assert.equal(sealed.filter((p) => p.id === 'td-ea-rg')[0].date, 'Dec 18, 2026');
  // The original preorder is older and has no asOf. It must not undo the correction.
  sb.applyReleases({
    version: 4,
    products: [
      { id: 'box-bp03', set: 'Eternal Ascent', name: 'Booster Box', code: 'BP03', date: 'Jan 29, 2027', link: 'https://en.palworld-official-cardgame.com/news/post-10' }
    ]
  });
  assert.equal(sealed.filter((p) => p.id === 'box-bp03')[0].date, 'Jan 15, 2027');
});

test('the same URL without asOf cannot roll back a stamped day, and a stamped edit can', () => {
  const sealed = baked();
  const sb = releaseSandbox(sealed, [{ name: 'Eternal Ascent', upcoming: true, release: 'Dec 18, 2026', logo: '' }]);
  const link = 'https://en.palworld-official-cardgame.com/news/post-15';
  sb.applyReleases({
    version: 2,
    products: [
      { id: 'box-bp03', set: 'Eternal Ascent', name: 'Booster Box', code: 'BP03', date: 'Jan 29, 2027', link: link },
      { id: 'pack-bp03', set: 'Eternal Ascent', name: 'Booster Pack', date: 'Jan 29, 2027', link: link }
    ]
  });
  assert.equal(sealed.filter((p) => p.id === 'box-bp03')[0].date, 'Jan 30, 2027');
  assert.equal(sealed.filter((p) => p.id === 'box-bp03')[0].srcAt, '2026-11-06T03:13:14Z');
  // Naive site-local time is not a revision.
  sb.applyReleases({
    version: 3,
    products: [
      { id: 'box-bp03', set: 'Eternal Ascent', name: 'Booster Box', code: 'BP03', date: 'Jan 20, 2027', asOf: '2026-11-06T03:13:14', link: link }
    ]
  });
  assert.equal(sealed.filter((p) => p.id === 'box-bp03')[0].date, 'Jan 30, 2027');
  sb.applyReleases({
    version: 4,
    products: [
      { id: 'box-bp03', set: 'Eternal Ascent', name: 'Booster Box', code: 'BP03', date: 'Jan 20, 2027', asOf: '2026-11-06T06:00:00.000Z', link: link },
      { id: 'pack-bp03', set: 'Eternal Ascent', name: 'Booster Pack', date: 'Jan 20, 2027', asOf: '2026-11-06T06:00:00.000Z', link: link },
      { id: 'box-newset', set: 'Brand New', name: 'Booster Box', code: 'BP09', date: 'Mar 1, 2027' }
    ],
    sets: { 'Brand New': { release: 'Mar 1, 2027', logo: '' } }
  });
  assert.equal(sealed.filter((p) => p.id === 'box-bp03')[0].date, 'Jan 20, 2027');
  assert.equal(sealed.filter((p) => p.id === 'pack-bp03')[0].date, 'Jan 20, 2027');
  assert.equal(sealed.filter((p) => p.id === 'td-ea-rg')[0].date, 'Dec 18, 2026');
  assert.ok(sealed.some((p) => p.id === 'box-newset' && p.date === 'Mar 1, 2027'));
  assert.equal(sb.BROWSE_EXPANSIONS.filter((x) => x.name === 'Eternal Ascent')[0].release, 'Dec 18, 2026');
  assert.equal(sb.BROWSE_EXPANSIONS.filter((x) => x.name === 'Brand New')[0].release, 'Mar 1, 2027');
});

test('a feed that repeats the baked day keeps the sweep in charge of that day', () => {
  const headline = [{ date: '2026-11-07', title: 'Eternal Ascent booster', summary: 'The booster release date is January 29, 2027. Preorder now.' }];
  const openSealed = baked();
  delete openSealed.filter((p) => p.id === 'box-bp03')[0].srcAt;
  const open = releaseSandbox(openSealed, []);
  open.buildReleaseOverrides(headline);
  assert.equal(open.RELEASE_OVERRIDES['box-bp03'], 'Jan 29, 2027');
  const sealed = baked();
  const sb = releaseSandbox(sealed, []);
  const changed = sb.applyReleases({
    version: 2,
    products: [
      { id: 'box-bp03', set: 'Eternal Ascent', name: 'Booster Box', code: 'BP03', date: 'Jan 30, 2027', asOf: '2026-11-06T03:13:14.000Z' }
    ]
  });
  const box = sealed.filter((p) => p.id === 'box-bp03')[0];
  assert.equal(changed, true);
  assert.equal(box.date, 'Jan 30, 2027');
  assert.equal(box.srv, true);
  assert.equal(box.srcAt, '2026-11-06T03:13:14Z');
  sb.buildReleaseOverrides(headline);
  assert.equal(sb.RELEASE_OVERRIDES['box-bp03'], undefined);
  assert.equal(sb.sealDate(box), 'Jan 30, 2027');
});

test('a headline that arrives first cannot stay on screen once the sweep owns the day', () => {
  const headline = [{ date: '2026-11-07', title: 'Eternal Ascent booster', summary: 'The booster release date is January 29, 2027. Preorder now.' }];
  const sealed = baked();
  delete sealed.filter((p) => p.id === 'box-bp03')[0].srcAt;
  const sb = releaseSandbox(sealed, []);
  const box = () => sealed.filter((p) => p.id === 'box-bp03')[0];
  sb.buildReleaseOverrides(headline);
  sb.saveReleaseOverrides();
  assert.equal(sb.sealDate(box()), 'Jan 29, 2027');
  sb.applyReleases({
    version: 2,
    products: [
      { id: 'box-bp03', set: 'Eternal Ascent', name: 'Booster Box', code: 'BP03', date: 'Jan 30, 2027', asOf: '2026-11-06T03:13:14.000Z' }
    ]
  });
  assert.equal(box().date, 'Jan 30, 2027');
  assert.equal(box().srv, true);
  assert.equal(sb.sealDate(box()), 'Jan 30, 2027');
  assert.equal(sb.RELEASE_OVERRIDES['box-bp03'], undefined);
  assert.equal(JSON.parse(sb.lsGet('palvault-release-dates') || '{}')['box-bp03'], undefined);
  // Reload with the stale headline still in storage. The owned day stays the one on screen.
  sb.lsSet('palvault-release-dates', JSON.stringify({ 'box-bp03': { d: 'Jan 29, 2027', base: 'Jan 30, 2027' } }));
  sb.RELEASE_OVERRIDES = {};
  sb.loadReleaseOverrides();
  assert.equal(sb.sealDate(box()), 'Jan 30, 2027');
  assert.equal(sb.RELEASE_OVERRIDES['box-bp03'], undefined);
  assert.equal(JSON.parse(sb.lsGet('palvault-release-dates') || '{}')['box-bp03'], undefined);
  // A later news pass must not put the headline back, and a newer clock moves the displayed day.
  sb.buildReleaseOverrides(headline);
  assert.equal(sb.sealDate(box()), 'Jan 30, 2027');
  sb.applyReleases({
    version: 3,
    products: [
      { id: 'box-bp03', set: 'Eternal Ascent', name: 'Booster Box', code: 'BP03', date: 'Feb 6, 2027', asOf: '2026-11-06T08:00:00.000Z' }
    ]
  });
  assert.equal(sb.sealDate(box()), 'Feb 6, 2027');
  sb.RELEASE_OVERRIDES['box-bp03'] = 'Jan 29, 2027';
  assert.equal(sb.sealDate(box()), 'Feb 6, 2027', 'an owned day stays on screen even if a headline key is put back');
  sb.applyReleases({
    version: 4,
    products: [
      { id: 'box-bp03', set: 'Eternal Ascent', name: 'Booster Box', code: 'BP03', date: 'Jan 15, 2027', asOf: '2026-11-06T08:00:00.000Z' }
    ]
  });
  assert.equal(box().date, 'Feb 6, 2027');
  assert.equal(sb.sealDate(box()), 'Feb 6, 2027');
});

test('an empty day clock does not retire a headline, and stating the day then does', () => {
  const sealed = baked();
  const sb = releaseSandbox(sealed, []);
  const box = () => sealed.filter((p) => p.id === 'box-bp03')[0];
  sb.RELEASE_OVERRIDES['box-bp03'] = 'Jan 29, 2027';
  sb.applyReleases({
    version: 2,
    products: [
      { id: 'box-bp03', set: 'Eternal Ascent', name: 'Booster Box', code: 'BP03', date: '', asOf: '2026-11-06T08:00:00.000Z' }
    ]
  });
  assert.equal(box().srv, undefined);
  assert.equal(box().date, 'Jan 30, 2027');
  assert.equal(sb.sealDate(box()), 'Jan 30, 2027');
  sb.applyReleases({
    version: 3,
    products: [
      { id: 'box-fresh', set: 'Fresh Set', name: 'Booster Box', code: 'BP10', date: '', asOf: '2026-11-08T00:00:00.000Z' }
    ]
  });
  const fresh = () => sealed.filter((p) => p.id === 'box-fresh')[0];
  sb.RELEASE_OVERRIDES['box-fresh'] = 'Mar 1, 2027';
  assert.equal(sb.sealDate(fresh()), 'Mar 1, 2027');
  sb.applyReleases({
    version: 4,
    products: [
      { id: 'box-fresh', set: 'Fresh Set', name: 'Booster Box', code: 'BP10', date: 'Apr 2, 2027', asOf: '2026-11-08T00:00:00.000Z' }
    ]
  });
  assert.equal(fresh().date, 'Apr 2, 2027');
  assert.equal(fresh().srv, true);
  assert.equal(sb.sealDate(fresh()), 'Apr 2, 2027');
  assert.equal(sb.RELEASE_OVERRIDES['box-fresh'], undefined);
});

test('a stamped official day drops a saved older headline without a new sweep', () => {
  const sealed = baked();
  const sb = releaseSandbox(sealed, []);
  const box = () => sealed.filter((p) => p.id === 'box-bp03')[0];
  const deck = () => sealed.filter((p) => p.id === 'td-ea-rg')[0];
  assert.equal(box().srv, undefined);
  assert.ok(box().srcAt);
  sb.lsSet('palvault-release-dates', JSON.stringify({
    'box-bp03': { d: 'Jan 29, 2027', base: 'Jan 30, 2027' },
    'td-ea-rg': { d: 'Dec 11, 2026', base: 'Dec 18, 2026' },
  }));
  sb.loadReleaseOverrides();
  assert.equal(sb.RELEASE_OVERRIDES['box-bp03'], undefined);
  assert.equal(sb.sealDate(box()), 'Jan 30, 2027');
  assert.equal(sb.RELEASE_OVERRIDES['td-ea-rg'], 'Dec 11, 2026');
  assert.equal(sb.sealDate(deck()), 'Dec 11, 2026');
  assert.equal(JSON.parse(sb.lsGet('palvault-release-dates'))['box-bp03'], undefined);
  assert.equal(JSON.parse(sb.lsGet('palvault-release-dates'))['td-ea-rg'].d, 'Dec 11, 2026');
  sb.RELEASE_OVERRIDES = {};
  sb.loadReleaseOverrides();
  assert.equal(sb.sealDate(box()), 'Jan 30, 2027');
  assert.equal(sb.sealDate(deck()), 'Dec 11, 2026');
  const headline = [{ date: '2026-11-07', title: 'Eternal Ascent', summary: 'Eternal Ascent Red・Green and the booster release date is January 29, 2027. Preorder now.' }];
  sb.buildReleaseOverrides(headline);
  assert.equal(sb.sealDate(box()), 'Jan 30, 2027');
  assert.notEqual(sb.sealDate(deck()), 'Jan 30, 2027');
});

test('a product that is already out is not moved by the sweep or a headline', () => {
  const sealed = baked();
  const held = sealed.filter((p) => p.id === 'box-bp02')[0];
  held.pre = false;
  held.preRaw = false;
  const sb = releaseSandbox(sealed, []);
  sb.applyReleases({
    version: 2,
    products: [
      { id: 'box-bp02', set: 'Legends Awaken', name: 'Booster Box', code: 'BP02', date: 'Nov 2, 2026', asOf: '2026-11-08T00:00:00.000Z' }
    ]
  });
  sb.buildReleaseOverrides([{ date: '2026-11-07', title: 'Legends Awaken', summary: 'Legends Awaken release date is November 2, 2026. Now available.' }]);
  assert.equal(held.date, 'Oct 30, 2026');
  assert.equal(sb.RELEASE_OVERRIDES['box-bp02'], undefined);
  assert.equal(sb.sealDate(held), 'Oct 30, 2026');
});

test('a newer clock that repeats the day is stored and does not change the day', () => {
  const sealed = baked();
  const sb = releaseSandbox(sealed, []);
  sb.applyReleases({
    version: 2,
    products: [
      { id: 'box-bp03', set: 'Eternal Ascent', name: 'Booster Box', code: 'BP03', date: 'Jan 30, 2027', asOf: '2026-11-06T08:00:00.000Z' }
    ]
  });
  const box = sealed.filter((p) => p.id === 'box-bp03')[0];
  assert.equal(box.date, 'Jan 30, 2027');
  assert.equal(box.srcAt, '2026-11-06T08:00:00.000Z');
  assert.equal(box.srv, true);
});

test('an empty day clock does not freeze the product, and the same instant can fill the day', () => {
  const sealed = baked();
  const sb = releaseSandbox(sealed, []);
  sb.applyReleases({
    version: 2,
    products: [
      { id: 'box-fresh', set: 'Fresh Set', name: 'Booster Box', code: 'BP10', date: '', asOf: '2026-11-08T00:00:00.000Z' }
    ]
  });
  const fresh = sealed.filter((p) => p.id === 'box-fresh')[0];
  assert.equal(fresh.date, '');
  assert.equal(fresh.srcAt, '2026-11-08T00:00:00.000Z');
  assert.equal(fresh.srv, false);
  sb.applyReleases({
    version: 3,
    products: [
      { id: 'box-fresh', set: 'Fresh Set', name: 'Booster Box', code: 'BP10', date: 'Mar 1, 2027', asOf: '2026-11-07T00:00:00.000Z' }
    ]
  });
  assert.equal(fresh.date, '', 'an older instant cannot fill a day after a newer empty clock');
  sb.applyReleases({
    version: 4,
    products: [
      { id: 'box-fresh', set: 'Fresh Set', name: 'Booster Box', code: 'BP10', date: 'Apr 2, 2027', asOf: '2026-11-08T00:00:00.000Z' }
    ]
  });
  assert.equal(fresh.date, 'Apr 2, 2027');
  sb.applyReleases({
    version: 5,
    products: [
      { id: 'box-fresh', set: 'Fresh Set', name: 'Booster Box', code: 'BP10', date: 'Apr 9, 2027', asOf: '2026-11-08T00:00:00.000Z' }
    ]
  });
  assert.equal(fresh.date, 'Apr 2, 2027');
});

test('a new product keeps the clock it arrived with', () => {
  const sealed = baked();
  const sb = releaseSandbox(sealed, []);
  sb.applyReleases({
    version: 2,
    products: [
      { id: 'box-clocked', set: 'Clocked', name: 'Booster Box', code: 'BP12', date: 'Jun 1, 2027', asOf: '2026-11-08T00:00:00.000Z' }
    ]
  });
  const row = sealed.filter((p) => p.id === 'box-clocked')[0];
  assert.equal(row.srcAt, '2026-11-08T00:00:00.000Z');
  assert.equal(row.srv, true);
  sb.applyReleases({
    version: 3,
    products: [
      { id: 'box-clocked', set: 'Clocked', name: 'Booster Box', code: 'BP12', date: 'Jun 8, 2027', asOf: '2026-11-07T00:00:00.000Z' }
    ]
  });
  assert.equal(row.date, 'Jun 1, 2027');
});

test('an empty set clock can be filled by the same instant, and a stated day and logo stay', () => {
  const expansions = [
    { name: 'Eternal Ascent', upcoming: true, release: 'Dec 18, 2026', logo: 'LOGO_BP03' },
    { name: 'Unstamped', upcoming: true, release: 'Date TBA', logo: '' }
  ];
  const sb = releaseSandbox(baked(), expansions);
  sb.applyReleases({
    version: 2,
    products: [
      { id: 'box-unstamped', set: 'Unstamped', name: 'Booster Box', code: 'BP11', date: '', asOf: '2026-11-08T00:00:00.000Z' }
    ],
    sets: {
      'Eternal Ascent': { logo: 'LOGO_OTHER', release: 'Jan 29, 2027', asOf: '2026-11-06T03:13:14.000Z' },
      'Unstamped': { logo: 'LOGO_NEW', release: '', asOf: '2026-11-08T00:00:00.000Z' }
    }
  });
  assert.equal(expansions[0].release, 'Dec 18, 2026');
  assert.equal(expansions[0].logo, 'LOGO_BP03');
  assert.equal(expansions[1].release, 'Date TBA');
  assert.equal(expansions[1].srcAt, '2026-11-08T00:00:00.000Z');
  assert.equal(expansions[1].logo, 'LOGO_NEW');
  sb.applyReleases({
    version: 3,
    sets: { 'Unstamped': { release: 'Apr 1, 2027', asOf: '2026-11-07T00:00:00.000Z', logo: 'LOGO_NEWER' } }
  });
  assert.equal(expansions[1].release, 'Date TBA');
  assert.equal(expansions[1].logo, 'LOGO_NEW');
  sb.applyReleases({
    version: 4,
    sets: { 'Unstamped': { release: 'May 1, 2027', asOf: '2026-11-08T00:00:00.000Z', logo: 'LOGO_NEWER' } }
  });
  assert.equal(expansions[1].release, 'May 1, 2027');
  assert.equal(expansions[1].logo, 'LOGO_NEW');
});

test('an unstamped legacy product still accepts an unstamped feed day', () => {
  const sealed = baked();
  const sb = releaseSandbox(sealed, []);
  sb.applyReleases({
    version: 2,
    products: [
      { id: 'box-bp02', set: 'Legends Awaken', name: 'Booster Box', code: 'BP02', date: 'Nov 2, 2026' }
    ]
  });
  assert.equal(sealed.filter((p) => p.id === 'box-bp02')[0].date, 'Nov 2, 2026');
  assert.equal(sealed.filter((p) => p.id === 'box-bp02')[0].srcAt, undefined);
  assert.equal(sealed.filter((p) => p.id === 'box-bp03')[0].date, 'Jan 30, 2027');
});

test('a product dated only by its month is not put back on pre order by later news', () => {
  const box = { id: 'box-ebp01-2e', set: 'Dawn of Palpagos', name: 'Booster Box', preRaw: true, pre: false, date: 'late Oct 2026', nk: ['2nd Edition'] };
  const sb = releaseSandbox([box], []);
  const news = (date) => [{ title: '2nd Edition reprint ships January 22, 2027', summary: '', date }];
  sb.buildReleaseOverrides(news('2026-12-10T00:00:00Z'));
  assert.equal(sb.RELEASE_OVERRIDES[box.id], undefined, 'it is already out');
  sb.buildReleaseOverrides(news('2026-10-20T00:00:00Z'));
  assert.ok(sb.RELEASE_OVERRIDES[box.id], 'a delay announced before the month was over still counts');
});
