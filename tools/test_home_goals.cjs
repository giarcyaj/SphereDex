'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'paldeck.html'), 'utf8');

function appFunction(name) {
  const start = source.indexOf('  function ' + name + '(');
  assert.notEqual(start, -1, name);
  for (let end = source.indexOf('}', start); end >= 0; end = source.indexOf('}', end + 1)) {
    const code = source.slice(start, end + 1);
    try { new vm.Script('(' + code + ')'); } catch { continue; }
    return code;
  }
  throw new Error(name);
}
function app(mocks = {}) {
  const ctx = vm.createContext({ SETTINGS: {}, priceLeadQuote: () => null, ...mocks });
  const names = ['homeCollectionKey', 'savedHomeGoal', 'homeTarget', 'goalAmount', 'goalChoices',
    'chosenSphereGoal', 'recentSetSphere', 'goalCardPrice', 'priceGoalReading', 'resetCardQuery', 'saveMenuOrder', 'clampMoney'];
  vm.runInContext(names.map(appFunction).join('\n'), ctx);
  return ctx;
}

test('specific goals remain selected on empty binders and after reaching the target', () => {
  let col = { id: 'A' };
  const ctx = app({ activeCol: () => col, SETTINGS: { homeGoals: {
    'col:A': { kind: 'pal', target: 'Chillet' }, 'col:B': { kind: 'set', target: 'EBP01' }
  } } });
  assert.equal(ctx.savedHomeGoal().target, 'Chillet');
  col = { id: 'B' };
  assert.equal(ctx.savedHomeGoal().target, 'EBP01');
  col = { id: 'C' };
  assert.equal(ctx.savedHomeGoal().kind, 'auto');
  for (const kind of ['price','pal','set','sphere','master','deck','wishlist']) {
    assert.equal(ctx.homeTarget(kind, 0), kind);
    assert.equal(ctx.homeTarget(kind, 162, null, { remaining: 0, owned: 162 }), kind);
  }
  assert.equal(ctx.homeTarget('auto', 0), 'start');
  assert.equal(ctx.homeTarget('auto', 159, { owned: 159 }), 'sphere');
});

test('the goal picker lists real Pals once, filters by printing and excludes future Spheres', () => {
  const a = { id: 'A1', name: 'Chillet', kind: 'Pal' }, b = { ...a, id: 'A2' };
  const c = { id: 'A3', name: 'Item', kind: 'Item' };
  const ctx = app({ CARDS: [a,b,c], palKey: x => x.name, isWished: id => id === 'A2',
    SET_SPHERE_TRACKS: [{ id: 'A', available: true, sphere: {name:'Blue'} },{id:'B',available:false}] });
  assert.equal(ctx.goalChoices('pal', 'CHIL').length, 1);
  assert.equal(ctx.goalChoices('pal', 'Item').length, 0);
  assert.equal(ctx.goalChoices('price', 'a2')[0][0], 'A2');
  assert.equal(ctx.goalChoices('sphere', '').length, 1);
});

test('the goal summary shows the selected printing and keeps its editor separate', () => {
  const main = {};
  const nodes = {
    homeGoal:{querySelector:()=>main},homeChoose:{},homeGoalSummary:{},homeGoalChoice:{},homeFocus:{}
  };
  const calls = [];
  const card = {id:'A1',name:'Chillet'};
  const goal = {name:'Chillet',total:4,owned:3,remaining:1,percent:75,items:[{card}]};
  const ctx = app({ $:id => nodes[id], esc:String, icon:key=>'<svg>'+key+'</svg>', imgSrc:c=>'img/'+c.id+'.jpg',
    currentHomeProfiles:()=>['collector'], activeCol:()=>({name:'My collection',id:'A'}),
    selectedPalMissingGoal:()=>goal, openGoalPicker:()=>calls.push('edit'),
    openHomeGoal:(kind,chosen)=>calls.push([kind,chosen.name]),
    SETTINGS:{homeGoals:{'col:A':{kind:'pal', target:'Chillet'}}} });
  vm.runInContext(['homeCards','homeSummaryBody','homeTrack','homeIcon','homeGoalDestination',
    'homeGoalCards','renderHomeFocus'].map(appFunction).join('\n'),ctx);
  function draw() {
    ctx.renderHomeFocus(3,null,null,null,null,['homeGoal']);
    assert.equal(nodes.homeFocus.hidden,false);
    return nodes.homeGoal.innerHTML;
  }
  const text=draw();
  assert.match(text,/Pal goal/);
  assert.match(text,/Chillet/);
  assert.match(text,/3 \/ 4/);
  assert.match(text,/1 left/);
  assert.match(text,/width:75%/);
  assert.match(text,/<svg>heart/);
  assert.match(text,/src="img\/A1\.jpg"/);
  assert.equal((text.match(/<button/g)||[]).length,2);
  assert.match(text,/<\/button>\s*<button[^>]*id="homeChoose"/, 'Edit must stay outside the navigation button');
  assert.deepEqual(calls,[]);
  main.onclick();
  assert.deepEqual(calls,[['pal','Chillet']]);
  nodes.homeChoose.onclick();
  assert.deepEqual(calls,[['pal','Chillet'],'edit']);
  Object.assign(goal,{owned:4,remaining:0,percent:100,items:[],cards:[card]});
  const complete=draw();
  assert.match(complete,/Goal complete/);
  assert.match(complete,/4 \/ 4/);
  assert.match(complete,/width:100%/);
  assert.match(complete,/src="img\/A1\.jpg"/,'finished goal still shows the chosen card');
});

test('tapping unfinished goals opens the matching checklist without stale searches or staples filters', () => {
  const field = { value:'' };
  const pages = [];
  const ctx = app({missingChoice:{}, missingGoal:'wishlist', missingStaples:true, filters:{},
    $:id=>id==='search'?field:null, showPage:page=>pages.push(page), playerToolsOn:()=>true});
  vm.runInContext(['homeGoalDestination','openHomeGoal'].map(appFunction).join('\n'),ctx);
  for (const kind of ['set','sphere','pal','deck','master']) {
    const goal = {name:'Chillet',set:'EBP01',owned:3,total:4,remaining:1};
    ctx.filters.q = field.value = 'Suzaku';
    ctx.missingStaples = true;
    const destination = ctx.homeGoalDestination(kind, goal, null, false);
    assert.equal(pages.length,0,'just rendering a goal never navigates');
    destination.click();
    assert.deepEqual(pages.splice(0),['missing'],kind);
    assert.equal(ctx.missingStaples,false);
    assert.equal(ctx.filters.q,'');
    assert.equal(field.value,'');
    assert.equal(ctx.missingGoal,kind);
    if (kind==='pal') assert.equal(ctx.missingChoice.pal,goal.name);
    if (kind==='sphere' || kind==='set') assert.equal(ctx.missingChoice[kind],goal.set);
  }
});

test('goal destinations distinguish adding, pricing, wishlisting, and completed sets', () => {
  const calls = [];
  const ctx = app({showPage:page=>calls.push(page), openDetail:c=>calls.push('card '+c.id),
    openSet:id=>calls.push('set '+id), openGoalPicker:()=>calls.push('edit'),
    priceMode:()=>'sold', pdMode:'live', playerToolsOn:()=>true, homeCollectionMode:page=>calls.push(page)});
  vm.runInContext(['homeGoalDestination','homeDestination','homeMarketPage'].map(appFunction).join('\n'),ctx);
  const finished = {set:'EBP01',owned:4,total:4,remaining:0};
  for (const [kind,goal,price,invite,want] of [
    ['start',null,null,false,'scan'],
    ['start',null,null,true,'edit'],
    ['price',null,{card:{id:'A1'}},false,'card A1'],
    ['price',null,{paused:true},false,'edit'],
    ['price',null,{card:null},false,'portfolio'],
    ['wishlist',{remaining:2,total:2},null,false,'wishlist'],
    ['set',finished,null,false,'set EBP01'],
    ['sphere',finished,null,false,'rewards']
  ]) {
    const destination = ctx.homeGoalDestination(kind,goal,price,invite);
    assert.ok(destination.action,kind);
    destination.click();
    assert.deepEqual(calls.splice(0),[want],kind);
  }
});

test('Home shortcuts open the matching collection views, trade tools, rewards and price settings', () => {
  const calls = [];
  const ctx = app({
    showPage:page=>calls.push(page), openDetail:card=>calls.push(card.id),
    openHomeGoal:(kind,g)=>calls.push(kind+' '+g.set), openDay:day=>calls.push(day),
    openAllCards:()=>calls.push('collection'), todayKey:()=>'today', pdMode:'sold',
    revealSettings:(group,row)=>calls.push([group.id,row]), SETTINGS:{mode:'collector'},
    $:id=>({
      id, closest:()=>id, scrollIntoView:()=>calls.push(id), click:()=>calls.push(id),
      querySelector:selector=>({click:()=>calls.push(selector)})
    })
  });
  vm.runInContext(['homeDestination','homeCardView','homeCollectionMode'].map(appFunction).join('\n'),ctx);
  for (const [id,opts,expected] of [
    ['homeSpares',{},['collection','[data-view="extras"]']],
    ['homeRecent',{},['collection','[data-view="recent"]']],
    ['homeInventory',{},['collection','[data-view="owned"]']],
    ['homeSphere',{},['rewards']],
    ['homeClosest',{goal:{set:'EBP02'}},['set EBP02']],
    ['homeClosest',{},['paldex']],
    ['homeTrade',{},['trades']],
    ['homeTrades',{},['trades','tradeHist']],
    ['homeRelease',{},['releases']],
    ['homeDeck',{},['decks']],
    ['homeTopCards',{card:{id:'C1'}},['C1']],
    ['homeAlerts',{},['wishlist','clearFilters']],
    ['homeMovers',{},['today']],
    ['homeMarketCards',{disabled:true},[['settingsMarket','setPrices']]],
    ['homeMarketSealed',{disabled:true},[['settingsMarket','setPrices']]],
    ['homeDeck',{disabled:true},[['settingsDecks',undefined]]]
  ]) {
    const dest = ctx.homeDestination(id,opts);
    assert.ok(dest.action, id);
    assert.deepEqual(calls,[],'no navigation when rendering '+id);
    dest.click();
    assert.deepEqual(calls.splice(0),expected,id);
  }
});

test('a completed Sphere is celebrated briefly and a removed printing reopens progress', () => {
  const col = { setSpheres: {A: {earnedAt: 200}} };
  let all = true;
  const ctx = app({ APP_OPENED_AT: 100, activeCol: () => col, SET_SPHERE_TRACKS: [{id:'A',available:true}],
    setSphereCards: () => [{id:1},{id:2}], ownsForCompletion: c => all || c.id === 1, pctOf: (n,d) => 100*n/d });
  assert.equal(ctx.recentSetSphere(201).set, 'A');
  assert.equal(ctx.recentSetSphere(1000000), null);
  assert.equal(ctx.chosenSphereGoal('A').remaining, 0);
  all = false;
  assert.equal(ctx.recentSetSphere(201), null);
  assert.equal(ctx.chosenSphereGoal('A').remaining, 1);
  assert.equal(col.setSpheres.A.earnedAt, 200);
});

test('a reward announcement never replaces a pending Undo for the last card', () => {
  const active = new Set(['show','hasundo']);
  const calls = [];
  const ctx = app({ toastEl: {classList: {contains: k => active.has(k)}}, toast: msg => calls.push(msg) });
  vm.runInContext(appFunction('rewardToast'), ctx);
  ctx.rewardToast('earned');
  assert.deepEqual(calls, []);
  active.delete('show');
  ctx.rewardToast('earned later');
  assert.deepEqual(calls, ['earned later']);
});

test('an offline market switch discards quotes, estimates and timestamps from the prior currency', () => {
  const cleared = [];
  const ctx = app({ STATE: {cols:[]}, PRICEASOF: 123, LIVE_ASOF: 123, SOLD_ASOF: 123,
    PRICEBOOK: {A:10}, PRICEBOOK_SOLD: {A:8}, PRICEMETA: {A:1}, SOURCE_QUOTES:{region:'uk'}, save() {},
    localStorage: {removeItem: k => cleared.push(k)} });
  vm.runInContext(appFunction('clearFetchedPrices'), ctx);
  ctx.clearFetchedPrices();
  assert.equal(ctx.PRICEBOOK.A, undefined);
  assert.equal(ctx.PRICEBOOK_SOLD.A, undefined);
  assert.equal(ctx.PRICEMETA.A, undefined);
  assert.equal(ctx.SOURCE_QUOTES, null);
  assert.equal(ctx.SOLD_ASOF, 0);
  assert.equal(ctx.LIVE_ASOF, 0);
  for (const k of ['pricebook','pricebook-sold','live-asof','sold-asof']) assert.ok(cleared.includes('palvault-' + k));
});

test('price targets validate decimal input and never treat missing data as a bargain', () => {
  let price = 0;
  const ctx = app({ CUR: {code:'GBP'}, priceMode: () => 'live', money: n => '£' + n,
    cardById: id => ({id,name:'Chillet'}), alertPriceOf: () => price });
  for (const raw of ['', '0', '-1', '2x', 'NaN', '1.010', '1,000.00', '1e6']) assert.equal(ctx.goalAmount(raw,2), 0);
  assert.equal(ctx.goalAmount(' 4,50 ',2), 4.5);
  const pref = {direction:'below',amount:4.5,target:'A2',currency:'GBP'};
  assert.equal(ctx.priceGoalReading(pref).met, false);
  price = 4.50;
  assert.equal(ctx.priceGoalReading(pref).met, true);
  price = 4.51;
  assert.equal(ctx.priceGoalReading(pref).met, false);
  assert.equal(ctx.priceGoalReading({...pref,direction:'above'}).met, true);
  ctx.CUR.code = 'USD';
  assert.equal(ctx.priceGoalReading(pref).paused, true);
  ctx.CUR.code = 'GBP'; ctx.SETTINGS.mode = 'collector';
  assert.equal(ctx.priceGoalReading(pref).reading, undefined);
});

test('card targets use the selected source for each price mode and fall back to the market book', () => {
  const pref = {direction:'below',amount:4,target:'A2',currency:'GBP'};
  for (const mode of ['live','sold']) {
    const ctx = app({CUR:{code:'GBP'}, priceMode:()=>mode, money:String,
      cardById:id=>({id,name:'Chillet'}), alertPriceOf:()=>6,
      priceLeadQuote:(id,side)=>id==='A2' && side===mode ? {market:3} : null});
    assert.equal(ctx.priceGoalReading(pref).met,true);
    assert.equal(ctx.priceGoalReading(pref).reading,'3');
    ctx.priceLeadQuote=()=>null;
    assert.equal(ctx.priceGoalReading(pref).met,false);
    assert.equal(ctx.priceGoalReading(pref).reading,'6');
  }
});

test('collection value uses priced cards and sealed holdings and labels incomplete totals', () => {
  const ctx = app({ CUR: {code:'GBP'}, priceMode: () => 'sold', money: String,
    priceCoverage: () => ({priced:2,total:3}), cardsValue: () => 70, sealedValue: () => 30 });
  const pref = {direction:'value',amount:200,currency:'GBP'};
  const r = ctx.priceGoalReading(pref);
  assert.equal(r.percent, 50);
  assert.match(r.note, /Last sold.*2 of 3 priced/);
  assert.equal(ctx.priceGoalReading({...pref,amount:99}).met, true);
});

test('changing visible shortcuts preserves the positions of hidden tools', () => {
  const noop = () => {};
  const ctx = app({ SETTINGS: {menuOrderCustom:true,menuOrder:['decks','match','missing','portfolio','wishlist']},
    _curPage:'settings', saveSettings:noop, buildNavMenu:noop, buildQuickMenuSettings:noop, updateNavMenu:noop });
  ctx.saveMenuOrder(['wishlist','missing']);
  assert.deepEqual(Array.from(ctx.SETTINGS.menuOrder), ['decks','match','wishlist','portfolio','missing']);
});

test('the overview uses the same set counts as Cards and excludes unlisted sets', () => {
  const ctx = app({
    SET_ORDER: ['A','B','future'],
    SETS: {A:{name:'Booster · One'},B:{name:'Promo'}},
    setProgress: () => ({tot:{A:162,B:38,future:0},owned:{A:161,B:38,future:0}})
  });
  vm.runInContext(['homeSetStats','pctOf'].map(appFunction).join('\n'), ctx);
  const data = ctx.homeSetStats();
  assert.equal(data.total, 200);
  assert.equal(data.owned, 199);
  assert.equal(data.percent, 99);
  assert.deepEqual(Array.from(data.sets, s => s.name), ['One','Promo']);
  ctx.setProgress = () => ({tot:{},owned:{}});
  assert.equal(ctx.homeSetStats().percent, 0);
  assert.equal(ctx.homeSetStats().sets.length, 0);
});

function homeLayout(settings = {}) {
  const ctx = app({SETTINGS:settings, playerToolsOn:()=>true, saveSettings:()=>{}});
  vm.runInContext(['homeSections','homeTemplates','validHomeProfiles','currentHomeProfiles','homeProfileKey',
    'homeProfileName','combineHomeOrders','cleanHomeOrder','defaultHomeOrder','homeSectionOrder',
    'saveHomeOrder','applyHomeOrder'].map(appFunction).join('\n'), ctx);
  return { ctx, order: () => Array.from(ctx.homeSectionOrder(ctx.homeSections())) };
}

test('each Home profile uses a distinct bundled item icon and keeps its text label', () => {
  const { ctx } = homeLayout();
  ctx.esc = String;
  vm.runInContext(['homeTemplateIcon','homeTemplateContent'].map(appFunction).join('\n'), ctx);
  const icons = new Set();
  const templates = Object.values(ctx.homeTemplates());
  for (const template of templates) {
    const row = ctx.homeTemplateContent(template, template.order, ctx.homeSections());
    const match = row.match(/<img src="img\/(ITEM_\w+\.png)" alt="">/);
    assert.ok(match && row.includes(template.label), template.label);
    icons.add(match[1]);
    const load = dir => fs.readFileSync(path.join(__dirname, '..', dir, 'img', match[1]));
    const web = load('docs/app');
    assert.equal(web.toString('hex', 0, 8), '89504e470d0a1a0a');
    assert.deepEqual(load('app/src/main/assets'), web);
    assert.deepEqual(load('ios/SphereDex/SphereDex/Resources'), web);
  }
  assert.equal(icons.size, templates.length);
});

test('Carousel precedes the editable Home sections and is never a layout option', () => {
  const html = source.slice(source.indexOf('id="page-home"'), source.indexOf('id="page-missing"'));
  assert.match(html, /id="page-home">\s*<div id="homeSpotlight">.*id="homeFeatured".*<\/div>\s*<div id="homeContent">/);
  const sections = ['homeGoal', 'homeCollection', 'homeRecent', 'homeRelease', 'homeAway'];
  const positions = sections.map(id => html.indexOf('id="' + id + '"'));
  assert.ok(positions.every((pos, i) => pos >= 0 && (!i || pos > positions[i - 1])));
  assert.deepEqual(homeLayout().order(), sections.slice(0,2));
  assert.equal(homeLayout().ctx.homeSections().homeFeatured, undefined);
  assert.match(appFunction('applyHomeOrder'), /place\(\$\("homeContent"\)/);
  assert.doesNotMatch(appFunction('renderFeatured'), /SETTINGS\.homeFeatured/);
  const legacy = homeLayout({homeFeatured:false, homeOverview:false, homeRecent:true, homeRelease:true, homeAway:true});
  assert.deepEqual(legacy.order(), sections);
  assert.equal(legacy.ctx.SETTINGS.homeOverview,false);
});

test('old hidden and moved carousel preferences preserve the relative order of the other sections', () => {
  const settings = {homeFeatured:false, homeOrder:['homeWishlist','homeFeatured','homeCollection','homeGoal','homeFeatured']};
  const {ctx,order} = homeLayout(settings);
  assert.deepEqual(order(),['homeWishlist','homeCollection','homeGoal']);
  ctx.saveHomeOrder(order(),false);
  assert.equal(settings.homeFeatured,undefined);
  assert.deepEqual(settings.homeOrder,['homeWishlist','homeCollection','homeGoal']);
  assert.deepEqual(homeLayout({homeOrder:['homeFeatured']}).order(),[]);
  assert.deepEqual(homeLayout({homeOrder:[],homeFeatured:false}).order(),[]);
});

test('saved Home sections can be reordered, removed, restored or reset without changing goals or Pals', () => {
  const settings = {homeOverview:false, homeRecent:true, homeGoals:{'col:A':{kind:'master'}},ringPals:{'col:A':'Nox'}};
  const { ctx, order } = homeLayout(settings);
  const draft = ['homeWishlist','homeCollection','homeAway','homeGoal'];
  ctx.saveHomeOrder(draft,false);
  assert.equal(settings.homeFeatured,undefined);
  assert.equal(settings.homeOverview,false);
  assert.deepEqual(order(),draft);
  draft.pop();
  assert.equal(order().length,4);
  ctx.saveHomeOrder([],false);
  assert.deepEqual(order(),[]);
  ctx.saveHomeOrder(['homeRecent','homeGoal'],false);
  assert.deepEqual(order(),['homeRecent','homeGoal']);
  ctx.saveHomeOrder(ctx.defaultHomeOrder(),true);
  assert.deepEqual(order(),['homeGoal','homeCollection']);
  assert.equal(settings.homeOverview,true);
  assert.equal(settings.homeGoals['col:A'].kind,'master');
  assert.equal(settings.ringPals['col:A'],'Nox');
});

test('ignore unknown and duplicate Home sections and retain temporarily disabled tools', () => {
  const {ctx,order} = homeLayout({mode:'collector',homeOrder:['constructor',null,'homeMarket','homeDeck','homeDeck','homeGoal','unknown']});
  ctx.playerToolsOn=()=>false;
  assert.deepEqual(order(),['homeMarketCards','homeMarketSealed','homeDeck','homeGoal']);
  assert.equal(ctx.homeSections().homeMarketCards.off,true);
  assert.equal(ctx.homeSections().homeMarketSealed.off,true);
  assert.equal(ctx.homeSections().homeDeck.off,true);
  ctx.SETTINGS.homeOrder = ['unknown'];
  assert.deepEqual(order(),['homeGoal','homeCollection']);
});

test('older installs keep their first valid interest and both market graphs can be arranged', () => {
  const starts = {
    collector: ['homeGoal','homeCollection'],
    trader: ['homeTrade','homeSpares','homeWishlist'],
    seller: ['homeInventory','homeSpares','homeMarketCards','homeMarketSealed'],
    player: ['homeDeck','homeWishlist','homeCollection'],
    market: ['homeMarketCards','homeMarketSealed','homeGoal','homeRecent']
  };
  for (const [role,start] of Object.entries(starts)) {
    const {ctx,order} = homeLayout({onboardIntents:['constructor',role,'player']});
    assert.deepEqual(order(), start);
    const sections = ctx.homeSections();
    assert.equal(Object.keys(sections).length,21);
    const markup = source.slice(source.indexOf('id="page-home"'),source.indexOf('id="page-missing"'));
    for (const [id, section] of Object.entries(sections)) {
      assert.equal(markup.split('id="' + (section.id || id) + '"').length,2, id);
    }
    ctx.saveHomeOrder([...Object.keys(sections).reverse(),'homeFeatured','homeMarket'],false);
    assert.deepEqual(order(),Object.keys(sections).reverse());
  }
});

test('new profiles combine their sections once in selection order, including after onboarding', () => {
  const { ctx, order } = homeLayout();
  Object.assign(ctx, {
    $: () => null, saveSettings: () => {}, applyMode: () => {}, buildNavMenu: () => {},
    buildQuickMenuSettings: () => {}, render: () => {}, toast: () => {}, setTimeout: () => {}, LS_OK: true
  });
  vm.runInContext(['onboardingPrices','finishOnboard'].map(appFunction).join('\n'), ctx);
  const selected = ['trader','seller','player','collector','market'];
  ctx.finishOnboard(selected,'home');
  selected.pop();
  assert.equal(ctx.SETTINGS.homeTemplate,'trader');
  assert.equal(ctx.SETTINGS.playerTools,true);
  assert.equal(ctx.SETTINGS.trackPaid,true);
  assert.equal(ctx.SETTINGS.mode,'trader');
  assert.deepEqual(order(),['homeTrade','homeSpares','homeWishlist','homeInventory','homeMarketCards','homeMarketSealed',
    'homeDeck','homeCollection','homeGoal','homeRecent']);
  assert.deepEqual(homeLayout(JSON.parse(JSON.stringify(ctx.SETTINGS))).order(),order());
  assert.equal(ctx.homeProfileName(ctx.currentHomeProfiles()),'Trader, Seller, Player, Collector, Tracker');
  ctx.finishOnboard([],'home');
  assert.deepEqual(order(),['homeGoal','homeCollection']);
});

test('combined layouts remember edits separately from solo profiles and keep custom orders on extension', () => {
  const prefs = {homeTemplate:'collector', homeOrder:['homeCollection','homeQuick','homeGoal'],
    mode:'collector', playerTools:false, homeGoals:{a:{kind:'set'}}, ringPals:{a:'Foxparks'}};
  const {ctx,order} = homeLayout(prefs), sections = ctx.homeSections();
  const pair = ['collector','trader'], triple = pair.concat('seller');
  const combined = ctx.homeSectionOrder(sections,pair);
  assert.deepEqual(Array.from(combined),['homeCollection','homeQuick','homeGoal','homeTrade','homeSpares','homeWishlist']);
  const draft = ['homeQuick','homeSpares','homeGoal'];
  ctx.saveHomeOrder(draft,false,pair);
  assert.deepEqual(order(),draft);
  assert.deepEqual(Array.from(ctx.homeSectionOrder(sections,triple,{},pair)),
    draft.concat('homeInventory','homeMarketCards','homeMarketSealed'));
  assert.deepEqual(Array.from(ctx.homeSectionOrder(sections,['trader','seller','collector'],{},pair)),
    draft.concat('homeInventory','homeMarketCards','homeMarketSealed'), 'reselecting a template preserves the original combination');
  ctx.saveHomeOrder([],false,triple);
  ctx.saveHomeOrder(['homeDeck'],false,'player');
  const next = homeLayout(JSON.parse(JSON.stringify(prefs)));
  const read = roles => Array.from(next.ctx.homeSectionOrder(next.ctx.homeSections(),roles));
  assert.deepEqual(read(['trader','collector']),draft);
  assert.deepEqual(read(triple),[]);
  assert.deepEqual(read('collector'),['homeCollection','homeQuick','homeGoal']);
  assert.deepEqual(read('trader'),['homeTrade','homeSpares','homeWishlist']);
  assert.deepEqual(Array.from(ctx.defaultHomeOrder(pair)),['homeGoal','homeCollection','homeTrade','homeSpares','homeWishlist']);
  assert.equal(prefs.mode,'collector');
  assert.equal(prefs.playerTools,false);
  assert.equal(prefs.homeGoals.a.kind,'set');
  assert.equal(prefs.ringPals.a,'Foxparks');
});

test('Switch templates saves multiple choices directly or lets the user review the draft first', () => {
  const settings={homeTemplate:'collector'};
  const {ctx,order}=homeLayout(settings);
  const nodes={};
  const $=id=>nodes[id]||=({id, hidden:true, focus(){}, scrollIntoView(){}, setAttribute(){}});
  let dismiss, saves=0;
  Object.assign(ctx,{$,esc:String,icon:String,wireMenuDrag(){},renderHome(){},toast(){},saveSettings(){saves++;},
    openOverlay(fn){dismiss=fn;},dismissOverlay(){dismiss();},requestAnimationFrame(){}});
  vm.runInContext(['homeTemplateIcon','homeTemplateContent','openHomeLayout'].map(appFunction).join('\n'),ctx);
  function open(){
    ctx.openHomeLayout({currentTarget:$('homeEdit')});
    $('homeTemplateChoice').onclick();
    assert.equal($('homeLayoutTitle').textContent,'Switch templates');
  }
  function toggle(template){
    const b={getAttribute:()=>template,setAttribute(){}};
    $('homeTemplates').onclick({target:{closest:()=>b}});
  }
  open();
  toggle('collector');
  assert.equal($('homeTemplatesSave').disabled,true);
  assert.equal($('homeProfilesApply').disabled,true);
  toggle('collector');toggle('trader');toggle('seller');
  assert.equal($('homeProfilesCount').textContent,'3 selected · 8 sections');
  assert.equal(saves,0);
  $('homeTemplatesSave').onclick();
  assert.equal(saves,1);
  assert.equal($('homeLayoutScrim').hidden,true);
  assert.deepEqual(Array.from(settings.homeProfiles),['collector','trader','seller']);
  assert.deepEqual(order(),['homeGoal','homeCollection','homeTrade','homeSpares','homeWishlist','homeInventory','homeMarketCards','homeMarketSealed']);
  open();
  toggle('seller');
  $('homeProfilesApply').onclick();
  assert.equal($('homeEditor').hidden,false);
  $('homeLayoutCancel').onclick();
  assert.equal(saves,1);
  assert.equal(order().length,8);
});

test('profile changes discard invalid keys and do not mutate saved layouts while previewing', () => {
  const prefs = {homeProfiles:['seller','seller','constructor','__proto__',null,'trader'],
    homeLayouts:{seller:['homeSpares','homeInventory'],trader:['homeTrade','homeFeatured','homeSpares']}};
  const before = JSON.stringify(prefs);
  const {ctx,order} = homeLayout(prefs);
  assert.deepEqual(order(),['homeSpares','homeInventory','homeTrade']);
  const unsaved = {trader:['homeQuick','homeInventory']};
  const preview = ctx.homeSectionOrder(ctx.homeSections(),ctx.currentHomeProfiles(),unsaved);
  assert.deepEqual(Array.from(preview),['homeSpares','homeInventory','homeQuick']);
  preview.pop();
  assert.deepEqual(unsaved.trader,['homeQuick','homeInventory']);
  assert.equal(JSON.stringify(prefs),before);
  assert.deepEqual(homeLayout({homeProfiles:[null,'__proto__'],homeTemplate:'player'}).order(),
    ['homeDeck','homeWishlist','homeCollection']);
});

test('a saved combined market tile splits in place and either graph can stay hidden across reloads', () => {
  const prefs={homeTemplate:'market', homeLayouts:{market:['homeQuick','homeMarket','homeGoal']}};
  const {ctx,order}=homeLayout(prefs);
  assert.deepEqual(order(),['homeQuick','homeMarketCards','homeMarketSealed','homeGoal']);
  for (const id of ['homeMarketSealed','homeMarketCards']) {
    ctx.saveHomeOrder(['homeGoal',id],false);
    assert.deepEqual(homeLayout(JSON.parse(JSON.stringify(prefs))).order(),['homeGoal',id]);
    assert.deepEqual(Array.from(prefs.homeOrder),['homeGoal','homeMarket']);
  }
});

test('switching templates keeps separate layouts including an empty one and leaves visibility settings alone', () => {
  const prefs={homeOrder:['homeCollection','homeGoal'],mode:'collector',playerTools:false};
  const {ctx,order}=homeLayout(prefs);
  const edited=['homeSpare','homeTrades','homeQuick','homeFavouritePals','homeAlerts'];
  ctx.saveHomeOrder(edited,false,'trader');
  assert.deepEqual(order(),edited.slice(1));
  ctx.saveHomeOrder([],false,'seller');
  assert.deepEqual(order(),[]);
  const next=homeLayout(JSON.parse(JSON.stringify(prefs)));
  const layout=key=>Array.from(next.ctx.homeSectionOrder(next.ctx.homeSections(),key));
  assert.deepEqual(layout('seller'),[]);
  assert.deepEqual(layout('trader'),edited.slice(1));
  assert.deepEqual(layout('collector'),['homeCollection','homeGoal']);
  assert.deepEqual(layout('player'),['homeDeck','homeWishlist','homeCollection']);
  assert.equal(prefs.mode,'collector');
  assert.equal(prefs.playerTools,false);
});

test('unselected sections stay parked and the first visible section leads even if a release is unavailable', () => {
  const {ctx}=homeLayout(), sections=ctx.homeSections();
  const nodes={};
  ctx.$=id=>nodes[id] ||= {id,hidden:id==='homeRelease',children:[],
    classList:{toggle(cls,on){nodes[id][cls]=on;}},
    insertBefore(child,before){
      if(child.parent) child.parent.children.splice(child.parent.children.indexOf(child),1);
      this.children.splice(before?this.children.indexOf(before):this.children.length,0,child);
      child.parent=this;
    }};
  for(const order of [['homeRelease','homeDeck','homeGoal'],['homeTrade','homeQuick'],[],['homeCollection']]){
    ctx.applyHomeOrder(sections,order);
    const expected=order.filter(k=>k!=='homeRelease').map(k=>sections[k].id||k);
    assert.deepEqual(nodes.homeContent.children.map(x=>x.id),expected);
    assert.equal(nodes.homeLinks.children.length,Object.keys(sections).length-expected.length);
    assert.equal(nodes.homeEmpty.hidden,!!expected.length);
    for(const node of nodes.homeContent.children) assert.equal(node['home-lead'],node.id===expected[0]);
    assert.equal(nodes.homeFeatured,undefined);
  }
});

test('Home evaluates alert targets against their market, ignores missing quotes and includes wishlist prices', () => {
  const ctx=app({STATE:{wishlist:{D:true,E:true}}, priceWatch:()=>[
    {id:'A',r:'uk',c:'GBP',k:'up',b:10,v:10},
    {id:'B',r:'uk',c:'GBP',k:'below',v:7},
    {id:'C',r:'us',c:'USD',k:'above',v:2}
  ],cardById:id=>({id,name:id}),ebayReg:()=>'uk',REGION_CUR:{uk:'GBP',us:'USD'},
  alertPriceOf:id=>id==='B'?0:11,priceAlertText:()=>'',moneyIn:String,money:String,
  wishTarget:()=>5,mktOf:id=>id==='D'?4:0});
  vm.runInContext(appFunction('homeAlertRows'),ctx);
  const rows=ctx.homeAlertRows();
  assert.deepEqual(Array.from(rows.filter(r=>r.reached),r=>r.title),['A','D']);
  assert.equal(rows.find(r=>r.title==='C').value,'Other market');
  assert.equal(rows.find(r=>r.title==='B').value,'Waiting');
});

test('movers use both directions, top cards compare single copies, and an unpriced holding is never a loss', () => {
  let summary,items;
  const ctx=app({homeExtraPricesOff:()=>false,priceMode:()=>'live',money:n=>'£'+n,
    homeFeature:(_,opts)=>{summary=opts;},homeExtraList:(_,opts,rows)=>{summary=opts;items=rows;},
    PRICEBOOK:{A:20,B:3,C:20},PRICEPREV:{A:19,B:6},own:{A:{qty:5},B:{qty:1},C:{qty:0,graded:[{value:50}]}},
    rawCount:n=>n,unitOf:id=>id==='A'?20:3,
    collectionCostBasis:()=>({copies:1,gain:-25,cost:25,value:0}),priceCoverage:()=>({total:1,priced:0})});
  vm.runInContext(appFunction('renderHomeMoney'),ctx);
  const cards=['A','B','C'].map(id=>({name:id,id}));
  ctx.renderHomeMoney('homeMovers',cards);
  assert.deepEqual(Array.from(items,r=>r.title),['B','A']);
  assert.equal(items[0].value,'Down 50.0%');
  ctx.renderHomeMoney('homeTopCards',cards);
  assert.deepEqual(Array.from(items,r=>r.title),['C','A','B']);
  assert.equal(summary.card,cards[2],'summary opens the highest valued card');
  assert.deepEqual(Array.from(items,r=>r.card.id),['C','A','B'],'artwork follows the price ranking');
  ctx.renderHomeMoney('homeProfit',cards);
  assert.equal(summary.title,'Waiting for prices');
});

test('collection icon choices are scoped to their collection and independent of old Pals or goals', () => {
  let id='A';
  const ctx = app({activeCol:()=>({id}), SETTINGS:{
    homeIcons:{'col:A':'heart','col:B':'award','col:C':'constructor','col:D':'Foxparks'},
    ringPals:{'col:A':'Chillet'}, homeGoals:{'col:A':{kind:'pal', target:'Foxparks'}}
  }});
  vm.runInContext(source.match(/var HOME_ICONS=\{[^}]+\};/)[0]+'\n'+appFunction('collectionIcon'),ctx);
  assert.equal(ctx.collectionIcon(),'heart');
  assert.equal(ctx.savedHomeGoal().target,'Foxparks');
  assert.equal(ctx.SETTINGS.ringPals['col:A'],'Chillet');
  id='B';
  assert.equal(ctx.collectionIcon(),'award');
  for (id of ['C','D','E']) assert.equal(ctx.collectionIcon(),'grid');
  assert.doesNotMatch(source, /homeBinderRing|homeSphereOrb|binder-ring/);
});

test('collection opens all cards while the independent By set control opens a specific set', () => {
  const nodes = {};
  for (const id of ['homeBinder','homeOverview','homeOverviewBtn','homeSetRows','homeSetCount','collectionIcon']) {
    nodes[id] = {setAttribute(name,value){this[name]=value;}};
  }
  const calls = [];
  const data = {owned:25,total:100,percent:25,sets:[{id:'A',owned:25,total:100,name:'Set A'}]};
  const ctx = app({
    $:id=>nodes[id], homeSetStats:()=>data, collectionIcon:()=>'heart', icon:key=>key,
    homeOwnedCards:()=>[{id:'A1'}], imgSrc:c=>'img/'+c.id+'.jpg', openAllCards:()=>calls.push('all'),
    openSet:id=>calls.push(id), saveSettings(){}, SETTINGS:{homeCardColours:true}
  });
  vm.runInContext(['esc','pctOf','homeSetRows','homeTrack','homeSummaryBody','homeIcon','homeCards',
    'renderHomeBinder'].map(appFunction).join('\n'),ctx);
  ctx.renderHomeBinder();
  assert.match(nodes.homeBinder.innerHTML,/heart.*25 \/ 100 cards/);
  assert.match(nodes.homeBinder.innerHTML,/src="img\/A1\.jpg"/);
  assert.equal((nodes.homeBinder.innerHTML.match(/class="hctrack"/g)||[]).length,1);
  assert.match(nodes.homeBinder.innerHTML,/width:25%/);
  assert.match(source,/<button\b[^>]*id="homeBinder"[^>]*><\/button>\s*<button\b[^>]*id="homeOverviewBtn"/);
  assert.equal(nodes.homeOverview.hidden,true);
  assert.equal(nodes.homeSetRows.innerHTML,'');
  nodes.homeOverviewBtn.onclick();
  assert.equal(nodes.homeOverview.hidden,false);
  assert.equal(nodes.homeOverviewBtn['aria-expanded'],'true');
  assert.match(nodes.homeSetRows.innerHTML,/width:25%/);
  assert.deepEqual(calls,[],'expanding the set list stays on Home');
  nodes.homeSetRows.onclick({target:{closest:()=>({getAttribute:()=> 'A'})}});
  nodes.homeBinder.onclick();
  assert.deepEqual(calls,['A','all']);
  ctx.homeOwnedCards = ()=>[];
  ctx.cardsForSetView = ()=>[{id:'A2'}];
  Object.assign(data,{owned:0,percent:0});
  ctx.renderHomeBinder();
  assert.match(nodes.homeBinder.innerHTML,/0 \/ 100 cards/);
  assert.match(nodes.homeBinder.innerHTML,/Explore/,'sample artwork is labelled for an empty collection');
  assert.match(nodes.homeBinder.innerHTML,/src="img\/A2\.jpg"/);
  assert.match(nodes.homeBinder.innerHTML,/width:0%/);
  Object.assign(data,{total:0,sets:[]});
  ctx.renderHomeBinder();
  assert.doesNotMatch(nodes.homeBinder.innerHTML,/hctrack|<img /);
  assert.equal(nodes.homeOverviewBtn.hidden,true);
  assert.equal(nodes.homeOverview.hidden,true);
});

test('inline lists keep expanded details visible during a refresh and escape imported data', () => {
  const details = {};
  const node={querySelector:()=>details,insertAdjacentHTML:(_,html)=>{node.html=html;}};
  const card = {id:'A1',name:'Chillet'};
  const opened = [];
  const ctx=app({$:()=>node, homeFeature:()=>{}, icon:()=>'<svg></svg>',
    imgSrc:c=>'img/'+c.id+'.jpg', cardById:id=>id===card.id?card:null, openDetail:c=>opened.push(c.id)});
  vm.runInContext(['esc','homeExtraList'].map(appFunction).join('\n'),ctx);
  ctx.homeExtraList('homeTrades',{details:'History'},[{title:'<test>',sub:'A & B',value:'<img>'}]);
  assert.match(node.html,/<details class="hx-list" open>/);
  assert.match(node.html,/&lt;test&gt;.*A &amp; B.*&lt;img&gt;/);
  assert.doesNotMatch(node.html,/<button|<img|<a /);
  ctx.homeExtraList('homeRecent',{details:'Last session'},[{card,title:card.name,sub:card.id}]);
  assert.match(node.html,/<button[^>]*data-home-card="A1".*src="img\/A1\.jpg"/);
  details.onclick({target:{closest:()=>null}});
  assert.deepEqual(opened,[],'a disclosure click never opens a detail page');
  details.onclick({target:{closest:()=>({getAttribute:()=>card.id})}});
  assert.deepEqual(opened,['A1']);
});
