const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '../src/paldeck.html'), 'utf8');
const tabs = Array.from(src.match(/<nav class="tabs" id="tabs">([\s\S]+?)<\/nav>/)[1]
  .matchAll(/data-page="(\w+)" data-icon="(\w+)"/g), ([,key,icon]) => ({key,icon}));

function setup(actions = {}, disabled = []) {
  const nodes = {homeQuick:{}, hxEditQuick:{}};
  const s = {
    $: id => nodes[id], SETTINGS:{homeActions:actions}, STATE:{fav:{x:true},cols:[{},{}]},
    currentHomeProfiles: () => ['collector','trader'], homeProfileKey: ps => ps.join('+'),
    navPages: () => tabs.map(tab => ({...tab,disabled:disabled.includes(tab.key)})),
    homeExtraHeader: title => title, esc: String, icon: key => '<svg>'+key+'</svg>',
    plainObj: () => true, homePickItems: (title, items, chosen, defaults, save) => {
      s.picker = {title, items, chosen, defaults, save};
    },
    recentIds: () => ({a:true,b:true}), masterSetMissingGoal: () => ({owned:12,remaining:8}),
    wishCount: () => 4, collCounts: () => ({graded:1,sealed:3}), dailyStats: () => ({wins:7}),
    palGroups: () => [{owned:1},{owned:0}], priceMode: () => 'live', priceCoverage: () => ({priced:3}),
    eventList: () => [], allEventRecord: () => ({w:4,d:1,l:2}), homeReleaseGroups: () => [],
    visibleNews: () => [], RARES:['PR','R'], APP_VERSION:'2.1'
  };
  vm.runInNewContext(src.match(/^  function renderHomeQuick\(\)\{[\s\S]*?^  \}/m)[0], s);
  s.renderHomeQuick();
  return {...nodes, s};
}

test('Quick stats shows live session, missing and wishlist counts with no destinations', () => {
  const {homeQuick} = setup();
  assert.match(homeQuick.innerHTML, /Quick stats.*<b>2<\/b><span>Last session.*<b>8<\/b><span>Missing.*<b>4<\/b><span>Wishlist/);
  assert.doesNotMatch(homeQuick.innerHTML, /<(a|button|img)\b|data-quick-index/);
  assert.equal(homeQuick.onclick, undefined);
});

test('Combined profiles retain ordered custom stats, solo preferences and reset', () => {
  const {homeQuick,hxEditQuick,s} = setup({collector:['rewards','collection']});
  assert.match(homeQuick.innerHTML, /<b>7<\/b><span>Daily wins.*<b>12<\/b><span>Collected/);
  hxEditQuick.onclick();
  assert.equal(s.picker.items.length,tabs.length-1);
  s.picker.save(['sealed','scan']);
  assert.match(homeQuick.innerHTML, /<b>3<\/b><span>Sealed.*<b>2<\/b><span>Last session/);
  assert.deepEqual(s.SETTINGS.homeActions.collector, ['rewards','collection']);
  s.picker.save(s.picker.defaults);
  assert.equal(homeQuick.innerHTML,setup().homeQuick.innerHTML);
});

test('Every previous shortcut has a reading and disabled tools never query their data', () => {
  const {homeQuick,s} = setup({collector:tabs.map(t => t.key)}, ['match','decks','portfolio','graded']);
  s.priceCoverage = s.eventList = () => assert.fail('Disabled data was read');
  s.renderHomeQuick();
  assert.equal(homeQuick.innerHTML.match(/<b>/g).length,tabs.length-1);
  assert.equal(homeQuick.innerHTML.match(/<b>Off<\/b>/g).length,4);
  assert.doesNotMatch(homeQuick.innerHTML,/undefined|NaN|<img/);
});
