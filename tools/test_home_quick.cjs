const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '../src/paldeck.html'), 'utf8');
const tabs = Array.from(src.match(/<nav class="tabs" id="tabs">([\s\S]+?)<\/nav>/)[1]
  .matchAll(/data-page="(\w+)" data-icon="(\w+)"/g), ([,key,icon]) => ({key,icon}));

function setup(actions = {}, disabled = []) {
  const nodes = {homeQuick:{}, hxEditQuick:{}, settingsDecks:{id:'decks'}, settingsMarket:{id:'market'}};
  const pages = [];
  const s = {
    $: id => nodes[id], SETTINGS:{homeActions:actions}, STATE:{fav:{x:true},cols:[{},{}]},
    showPage: page => pages.push(page), revealSettings:section=>pages.push('settings '+section.id),
    homeCardView:view=>pages.push('cards '+view), openHomeGoal:kind=>pages.push('missing '+kind),
    homeCollectionMode:page=>pages.push('unfiltered '+page),
    currentHomeProfiles: () => ['collector','trader'], homeProfileKey: ps => ps.join('+'),
    navPages: () => tabs.map(tab => ({...tab,disabled:disabled.includes(tab.key)
      ? (['decks','match'].includes(tab.key)?'settingsDecks':'settingsMarket') : ''})),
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
  function tap(key) {
    const html = nodes.homeQuick.innerHTML.match(new RegExp('<button[^>]*data-page="'+key+'"[^>]*>'));
    assert.ok(html,key);
    const button = {getAttribute:name=>html[0].match(new RegExp(name+'="([^"]+)"'))?.[1] || null};
    nodes.homeQuick.onclick({target:{closest:()=>button}});
  }
  return {...nodes, s, pages, tap};
}

test('Quick stats links its live counts to independent destinations', () => {
  const {homeQuick,pages,tap} = setup();
  assert.match(homeQuick.innerHTML, /Quick stats.*<b>2<\/b><span>Last session.*<b>8<\/b><span>Missing.*<b>4<\/b><span>Wishlist/);
  const keys = Array.from(homeQuick.innerHTML.matchAll(/<button[^>]*data-page="(\w+)"/g), m=>m[1]);
  assert.deepEqual(keys,['scan','missing','wishlist']);
  assert.deepEqual(pages,[]);
  keys.forEach(tap);
  assert.deepEqual(pages,['cards recent','missing master','unfiltered wishlist']);
});

test('Combined profiles retain ordered custom stats, solo preferences and reset', () => {
  const {homeQuick,hxEditQuick,s,tap,pages} = setup({collector:['rewards','collection']});
  assert.match(homeQuick.innerHTML, /<b>7<\/b><span>Daily wins.*<b>12<\/b><span>Collected/);
  tap('collection');
  assert.deepEqual(pages,['cards owned']);
  hxEditQuick.onclick();
  assert.equal(s.picker.items.length,tabs.length-1);
  s.picker.save(['graded','favourites']);
  tap('graded');
  tap('favourites');
  assert.deepEqual(pages.slice(1),['unfiltered graded','unfiltered favourites']);
  s.picker.save(['sealed','scan']);
  assert.match(homeQuick.innerHTML, /<b>3<\/b><span>Sealed.*<b>2<\/b><span>Last session/);
  assert.match(homeQuick.innerHTML, /data-page="sealed".*data-page="scan"/);
  assert.deepEqual(s.SETTINGS.homeActions.collector, ['rewards','collection']);
  s.picker.save(s.picker.defaults);
  assert.equal(homeQuick.innerHTML,setup().homeQuick.innerHTML);
});

test('Every previous shortcut has a reading and disabled tools never query their data', () => {
  const {homeQuick,s,tap,pages} = setup({collector:tabs.map(t => t.key)}, ['match','decks','portfolio','graded']);
  s.priceCoverage = s.eventList = () => assert.fail('Disabled data was read');
  s.renderHomeQuick();
  assert.equal(homeQuick.innerHTML.match(/<b>/g).length,tabs.length-1);
  assert.equal(homeQuick.innerHTML.match(/<b>Off<\/b>/g).length,4);
  assert.equal(homeQuick.innerHTML.match(/<button[^>]*data-disabled=[^>]*>/g).length,4);
  ['match','decks','portfolio','graded'].forEach(tap);
  assert.deepEqual(pages,['settings decks','settings decks','settings market','settings market']);
  assert.doesNotMatch(homeQuick.innerHTML,/undefined|NaN|<img/);
});
