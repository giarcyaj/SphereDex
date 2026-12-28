'use strict';

// Run with: node tools/test_daily_guess.cjs
// Exercise the shipped daily puzzle logic with bundled art keys and an in-memory daily save.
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

const card = (id, name, extra) => Object.assign({ id, base: id, special: false, nameEn: name, name, set: 'S1', color: 'Red', kind: 'Pal', sub: 'Lucky Pal', cost: '4', power: '400', els: ['Fire'], apt: ['Kindling'], keywords: [], rulesEn: 'When Foxparks attacks, draw a card.' }, extra || {});
const cards = [
  card('A-001', 'Foxparks – Light of Campfires'), card('A-002', 'Suzaku'), card('A-003', 'Bushi'),
  card('A-004', 'Lamball'), card('A-005', 'Cattiva'), card('A-006', 'Chillet'), card('A-007','Mau Cryst'),
  card('A-001SR', 'Foxparks – Light of Campfires', { base: 'A-001', special: true }),
  card('B-099', 'Foxparks – Another Printing'), card('C-001', 'Cup', {kind:'Item'})
];

function app() {
  const data = {}, nodes = {};
  const host = { classList: { toggle() {} }, querySelector: () => null };
  nodes.dailyGuess = host;
  const ctx = vm.createContext({
    SETS:{ S1:{name:'Booster · Alpha'} }, SETTINGS:{}, CARDS:cards,
    PAL_ART:JSON.parse(source.match(/var PAL_ART\s*=\s*(\{.*?\});/)[1]),
    lsGet:key=>data[key], lsSet:(key,value)=>{data[key]=value;},
    todayKey:()=> '2026-11-01', esc:String, sphereSVG:()=>'', renderSphereThemes(){}, renderAchievements(){}, toast(){},
    cardById:id=>cards.find(c=>c.id===id), $:id=>nodes[id]||null
  });
  vm.runInContext(source.match(/var DAILY_MAX_GUESSES=\d+;/)[0], ctx);
  const names = ['fold','palKey','dayKeyAdd','dailyHash','dailyClues','dailyPool','dailyAnswer','dailyNorm','dailyGuessName',
    'dailyCorrect','dailyFinish','dailyLiveStreak','dailyStats','dailyGame','dailySphereRewards','dailyRewardMarkup','renderDailyGuess'];
  vm.runInContext(names.map(appFunction).join('\n'),ctx);
  Object.defineProperty(host,'innerHTML',{set(value){
    host.markup = value;
    for (const id of ['dailyInput','dailyForm','dailyError','dailyResult','dailyApply']) {
      nodes[id] = value.includes('id="'+id+'"') ? { focus(){}, select(){} } : null;
    }
  }});
  const guess = name => {
    nodes.dailyInput.value = name;
    nodes.dailyForm.onsubmit({preventDefault(){}});
  };
  return { ctx, host, data, guess, nodes };
}
const {ctx:box} = app();

test('one answer per Pal with a bundled silhouette, independent of language, reprints and catalogue order', () => {
  const pool = box.dailyPool(cards), reversed = box.dailyPool(cards.slice().reverse());
  assert.equal(pool.length,7);
  assert.equal(pool.find(c=>box.palKey(c)==='Foxparks').id,'A-001');
  assert.deepEqual(Array.from(pool,c=>c.id),Array.from(reversed,c=>c.id));
  const days = new Set();
  for(let i=1;i<=20;i++){
    const day='2026-12-'+String(i).padStart(2,'0');
    const answer=box.dailyAnswer(pool,day);
    assert.equal(answer.id,box.dailyAnswer(reversed,day).id);
    days.add(answer.id);
  }
  assert.ok(days.size>1);
  assert.equal(box.dailyAnswer([], '2026-11-06'), null);
  assert.equal(box.dailyPool([card('A','Soul',{kind:'Soul'}),card('B','No art yet'),card('C','Lamball',{kind:'Item'})]).length,0);
});

test('the six clues do not expose a title, name or rules text', () => {
  const clues=box.dailyClues(cards[0]);
  assert.equal(clues.length,6);
  assert.doesNotMatch(clues.map(c=>c.text).join(' '),/foxparks|light of campfires|attacks/i);
  assert.equal(clues[0].text,'Fire');
  assert.equal(clues[5].text,'F');
  assert.equal(box.dailyPool([card('B','Bushi',{set:'X',els:[],apt:[],cost:'',power:'',sub:''})]).length,0);
});

test('Pal names, full English titles with any dash and Japanese titles resolve to the same Pal', () => {
  const translated = [card('A', 'Suzaku – Hellfire Wings', {name:'灼熱 スザク', nameJa:'灼熱 スザク'})];
  for (const v of [' suzaku  ','Suzaku - Hellfire Wings','suzaku — hellfire wings','灼熱 スザク']) {
    assert.equal(box.dailyGuessName(translated,v),'Suzaku');
  }
  assert.equal(box.dailyCorrect(cards[0],'Foxparks'),true);
  assert.equal(box.dailyCorrect(cards[6],'Mau'),false);
  for(const v of ['Cup','No such Pal',''])assert.equal(box.dailyGuessName(cards,v),'');
});

test('a win on consecutive days grows the streak, a loss or a gap resets it', () => {
  let s = box.dailyFinish({}, '2026-11-01', true);
  assert.deepEqual(JSON.parse(JSON.stringify(s)), { streak: 1, best: 1, wins: 1, played: 1, last: '2026-11-01' });
  s = box.dailyFinish(s, '2026-11-02', true);
  assert.equal(s.streak, 2); assert.equal(s.best, 2);
  assert.equal(box.dailyFinish(s, '2026-11-02', false).streak, 2, 'a day only counts once');
  assert.equal(box.dailyFinish(s, '2026-11-01', true).wins, 2, 'moving the date back does not give a second reward');
  const lost = box.dailyFinish(s, '2026-11-03', false);
  assert.equal(lost.streak, 0); assert.equal(lost.best, 2);
  assert.equal(box.dailyFinish(lost, '2026-11-04', true).streak, 1);
  assert.equal(box.dailyFinish(s, '2026-11-05', true).streak, 1, 'a missed day starts again');
  assert.equal(box.dailyLiveStreak(s, '2026-11-03'), 2, 'still alive the day after');
  assert.equal(box.dailyLiveStreak(s, '2026-11-05'), 0, 'lapsed after a missed day');
});

test('a correct guess reveals the silhouette, unlocks the first theme and cannot be scored twice', () => {
  const {ctx,host,guess,nodes}=app();
  ctx.renderDailyGuess();
  const day=ctx.todayKey(), game=ctx.dailyGame(day), name=ctx.palKey(ctx.cardById(game.answer));
  assert.match(host.markup,/alt="Mystery Pal silhouette" class="dgshadow" src="img\/PAL_/);
  assert.match(host.markup,/Aurora Sphere/);
  const oldSubmit=nodes.dailyForm.onsubmit;
  guess(name);
  assert.equal(ctx.dailyGame(day).won,true);
  assert.equal(ctx.dailyStats().wins,1);
  assert.doesNotMatch(host.markup,/dgshadow|dailyInput/);
  assert.ok(host.markup.includes('class="dgend">'+name));
  assert.ok(nodes.dailyApply);
  assert.match(host.markup,/data-reward="6"/);
  oldSubmit({preventDefault(){}});
  assert.equal(ctx.dailyStats().wins,1);
  ctx.SETTINGS.sphere=6;
  ctx.renderDailyGuess();
  assert.match(host.markup,/theme is active/);
  assert.equal(nodes.dailyApply,null);
});

test('invalid or repeated answers cost nothing, six misses reveal the Pal, and later plays stay closed', () => {
  const {ctx,host,nodes,guess}=app();
  ctx.renderDailyGuess();
  const day=ctx.todayKey(), answer=ctx.cardById(ctx.dailyGame(day).answer);
  const wrong=Array.from(ctx.dailyPool(cards),ctx.palKey).filter(n=>n!==ctx.palKey(answer));
  guess('invalid');
  assert.equal(ctx.dailyGame(day).guesses.length,0);
  guess(wrong[0]); guess(wrong[0].toUpperCase());
  assert.match(nodes.dailyError.textContent,/already/);
  assert.equal(ctx.dailyGame(day).guesses.length,1);
  assert.equal((host.markup.match(/<li>/g)||[]).length,2);
  for (const n of wrong.slice(1)) guess(n);
  assert.equal(ctx.dailyGame(day).won,false);
  assert.equal(ctx.dailyStats().played,1);
  assert.equal(ctx.dailyStats().wins,0);
  assert.match(host.markup,/Out of guesses/);
  assert.doesNotMatch(host.markup,/dgshadow|dailyInput|dailyApply/);
});

test('stored puzzles survive a refresh and a guess over midnight starts a fresh day without a score', () => {
  const {ctx,guess,host}=app();
  ctx.renderDailyGuess();
  const id=ctx.dailyGame(ctx.todayKey()).answer;
  host._dailyKey='';
  ctx.renderDailyGuess();
  assert.equal(ctx.dailyGame(ctx.todayKey()).answer,id);
  ctx.todayKey=()=> '2026-11-02';
  guess(ctx.palKey(ctx.cardById(id)));
  assert.equal(ctx.dailyGame(ctx.todayKey()).guesses.length,0);
  assert.equal(ctx.dailyStats().played,undefined);
});

test('older completed non Pal puzzles stay complete on upgrade and past wins count toward milestones', () => {
  const {ctx,host,data,nodes}=app();
  data['palvault-daily']=JSON.stringify({day:ctx.todayKey(),answer:'C-001',guesses:['Cup'],over:true,won:true});
  data['palvault-daily-stats']=JSON.stringify({last:ctx.todayKey(),wins:3,played:8});
  ctx.renderDailyGuess();
  assert.equal(nodes.dailyInput,null);
  assert.equal(ctx.dailyStats().wins,3);
  assert.match(host.markup,/Cup/);
  assert.match(host.markup,/Sunset Sphere/);
  assert.match(host.markup,/data-reward="7"/);
  assert.match(ctx.dailyRewardMarkup({wins:6},false),/6 of 7 wins/);
  assert.match(ctx.dailyRewardMarkup({wins:7},true),/data-reward="8"/);
  assert.match(ctx.dailyRewardMarkup({wins:14},true),/data-reward="9"/);
  assert.match(ctx.dailyRewardMarkup({wins:15},true),/All daily icons and themes unlocked/);
});

test('the game appears in Rewards with reduced motion support and no dashes in intro copy', () => {
  assert.match(source, /id="dailyGuess"/);
  assert.match(source, /renderDailyGuess\(\);\s*\n\s*renderSphereThemes\(\);/);
  assert.match(source, /@media \(prefers-reduced-motion:no-preference\)\s*\{\s*\.dgplayed/);
  const copy=source.slice(source.indexOf('>Daily Pal guess<'),source.indexOf('id="dailyGuess"'));
  assert.doesNotMatch(copy.replace(/<[^>]+>/g,''),/[-‐-―]/);
});
