'use strict';

// Run with: node tools/test_portfolio_chart.cjs
// The portfolio day chart's hover index. A chart that has not been laid out reports width 0,
// and (clientX - left) / 0 is NaN (or Infinity, which becomes NaN once multiplied by 0 on a
// one point series). Math.max and Math.min leave NaN alone, series[NaN] is undefined, and
// the value helper then crashes reading s.v. iOS 2.4.10 reported that from the touch handler.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'paldeck.html'), 'utf8');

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

function chartEl(width) {
  const el = {
    width,
    hidden: true,
    innerHTML: '',
    style: {},
    onclick: null,
    onmousemove: null,
    onmouseleave: null,
    ontouchstart: null,
    ontouchmove: null,
    getBoundingClientRect() { return { left: 0, top: 0, width: this.width, height: this.width ? 150 : 0 }; },
  };
  return el;
}

function mount(series, width, ids) {
  const wrap = chartEl(width);
  const tip = chartEl(width);
  const mark = chartEl(width);
  const els = { pcWrap: wrap, pcTip: tip, pcMark: mark };
  const box = {
    $: (id) => els[id] || null,
    money: (v) => '$' + Number(v).toFixed(2),
    fmtFull: (d) => String(d),
  };
  vm.createContext(box);
  vm.runInContext(appFunction('wireChart'), box);
  box.wireChart(series, ids || {});
  return { box, wrap, tip, mark };
}

const days = [
  { d: '2026-10-01', v: 10, cards: 2 },
  { d: '2026-10-02', v: 12, cards: 2 },
  { d: '2026-10-03', v: 9, cards: 3 },
];

test('the only callers of the chart value helper are the hover, click and touch handlers', () => {
  const body = appFunction('wireChart');
  const callers = body.match(/show\(at\([^)]*\)\)/g) || [];
  assert.deepEqual(callers, ['show(at(e.clientX))', 'show(at(e.clientX))', 'show(at(t.clientX))']);
  assert.equal(body.includes('lv(s)'), true);
  // lv is local. Nothing outside wireChart names it.
  assert.equal(source.split('function lv(').length, 2);
});

test('a laid out chart still shows the day under the pointer', () => {
  const ui = mount(days, 300);
  ui.wrap.onmousemove({ clientX: 300 });
  assert.equal(ui.tip.hidden, false);
  assert.match(ui.tip.innerHTML, /\$9\.00/);
  assert.match(ui.tip.innerHTML, /2026-10-03/);
  assert.equal(ui.mark.hidden, false);
  ui.wrap.onmouseleave();
  assert.equal(ui.tip.hidden, true);
  assert.equal(ui.mark.hidden, true);
});

test('a zero width chart does not crash, including a single point where Infinity times 0 is NaN', () => {
  const wide = mount(days, 0);
  assert.doesNotThrow(() => wide.wrap.onmousemove({ clientX: 40 }));
  assert.doesNotThrow(() => wide.wrap.onclick({ clientX: 0 }));
  assert.doesNotThrow(() => wide.wrap.ontouchmove({ touches: [{ clientX: 12 }] }));
  // Width 0 resolves to the first day rather than a NaN index.
  assert.match(wide.tip.innerHTML, /\$10\.00/);
  assert.match(wide.tip.innerHTML, /2026-10-01/);

  const one = mount([{ d: '2026-10-07', v: 4 }], 0);
  assert.doesNotThrow(() => one.wrap.ontouchstart({ touches: [{ clientX: 80 }] }));
  assert.match(one.tip.innerHTML, /\$4\.00/);
});

test('a missing clientX is NaN and still resolves to a real day', () => {
  const ui = mount(days, 300);
  assert.doesNotThrow(() => ui.wrap.onmousemove({}));
  assert.match(ui.tip.innerHTML, /\$10\.00/);
  assert.doesNotThrow(() => ui.wrap.ontouchmove({ touches: [{}] }));
  assert.match(ui.tip.innerHTML, /\$10\.00/);
});

test('a hole in the series does not crash the value read', () => {
  const series = [days[0], , days[2]];
  const ui = mount(series, 200);
  // Index 1 is the empty slot: halfway across a 3 point series.
  assert.doesNotThrow(() => ui.wrap.onmousemove({ clientX: 100 }));
  assert.equal(ui.tip.hidden, true, 'a missing point leaves the tip alone');
  assert.doesNotThrow(() => ui.wrap.onclick({ clientX: 0 }));
  assert.match(ui.tip.innerHTML, /\$10\.00/);
});

test('an empty series attaches nothing and does not throw', () => {
  const ui = mount([], 0);
  assert.equal(ui.wrap.onmousemove, null);
  assert.equal(ui.wrap.ontouchmove, null);
});

test('the day chart click bails on a zero width chart instead of reading a missing day', () => {
  // This handler replaces wireChart's click on the day page. It does not call lv or show,
  // but it uses the same width division, and a NaN index crashes on win[k].d.
  const body = appFunction('renderDayView');
  assert.match(body, /if\(!r\.width\) return;/);
  assert.match(body, /if\(isNaN\(k\)\) return;/);
  assert.match(body, /if\(win\[k\] && win\[k\]\.d!==_dayD\)/);
});

test('dual mode still reads the live value when the point exists', () => {
  const series = [{ d: '2026-10-01', v: 1, vLive: 8, bSold: 3 }, { d: '2026-10-02', v: 2, vLive: 9, bSold: 4 }];
  const ui = mount(series, 200, { dual: true });
  ui.wrap.onmousemove({ clientX: 200 });
  assert.match(ui.tip.innerHTML, /\$9\.00/);
  assert.match(ui.tip.innerHTML, /Last sold \$4\.00/);
});
