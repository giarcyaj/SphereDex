const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '../src/paldeck.html'), 'utf8');
const code = src.match(/var SPHERE_TIERS\s*=\s*\[[^\]]+\];/)[0] + '\n' +
  src.slice(src.indexOf('  function dailySphereRewards(){'), src.indexOf('  function applyWebIcon('));

function app(rank = 0, wins = 0) {
  const scope = vm.createContext({
    SETTINGS: {}, maxTierReached: () => rank, dailyStats: () => ({wins, streak: 0})
  });
  vm.runInContext(code, scope);
  return scope;
}

test('Both header Spheres briefly turn between long pauses when motion is enabled', () => {
  const motion = src.match(/@media \(prefers-reduced-motion:no-preference\)\{\s*#brandClassic, #brandSphere \{([^}]+)\}\s*@keyframes sphereTurn \{([\s\S]*?)\n    \}/);
  assert.ok(motion);
  const timing = motion[1].match(/animation:sphereTurn (\d+)s .*? (\d+)s infinite/);
  assert.ok(timing && +timing[1] >= 20 && +timing[2] > 0);
  const rest = motion[2].match(/(\d+)%, 100% \{ transform:rotate\(360deg\)/);
  assert.ok(rest && +rest[1] * +timing[1] / 100 <= 1.5);
});

test('Collection progress and daily wins unlock separate sets of Spheres', () => {
  for (const [rank, wins, count] of [[0,0,1], [5,0,6], [0,14,5], [5,14,10]]) {
    const s = app(rank, wins);
    const available = s.updateRewardTotals();
    assert.equal(s._rewardsN, count);
    assert.equal(s._rewardsT, 10);
    available.forEach((unlocked, i) => assert.equal(s.sphereUnlocked(i), unlocked));
  }
});

test('Each daily theme is permanent at its cumulative win threshold, even with no streak', () => {
  [1, 3, 7, 14].forEach((wins, i) => {
    const s = app(0, wins);
    s.SETTINGS.sphere = 6 + i;
    assert.equal(s.rewardThemeIndex(), 6 + i);
    assert.equal(app(5, wins - 1).sphereUnlocked(6 + i), false);
  });
});

test('Unavailable or invalid selections use Classic and earned ranks remain selectable', () => {
  const s = app();
  for (const value of [undefined, null, '0', -1, 0.5, 1, 6, 10, NaN]) {
    s.SETTINGS.sphere = value;
    assert.equal(s.rewardThemeIndex(), -1);
  }
  s.SETTINGS.sphereSeen = 4;
  s.SETTINGS.sphere = 4;
  assert.equal(s.rewardThemeIndex(), 4);
  assert.equal(s.sphereUnlocked(5), false);
});

function luminance(hex) {
  const [r,g,b] = hex.slice(1).match(/../g).map(x => parseInt(x,16)/255)
    .map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4);
  return .2126*r + .7152*g + .0722*b;
}

test('All Sphere themes keep text, links and button labels readable in both modes', () => {
  const s = app();
  for (const {name, c} of s.sphereThemes()) {
    for (const dark of [false, true]) {
      const p = s.spherePalette(c, dark);
      const check = (fg, bg) => {
        const a = luminance(p[fg]), b = luminance(p[bg]);
        const ratio = (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
        assert.ok(ratio >= 4.5, [name, dark ? 'dark' : 'light', fg, bg, ratio].join(' '));
      };
      for (const bg of ['--bg', '--surface', '--surface-2']) {
        for (const fg of ['--ink', '--ink-soft', '--ink-faint', '--accent']) check(fg, bg);
      }
      check('--on-accent', '--accent');
    }
  }
});
