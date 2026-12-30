import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as E from '../src/engine/index.js';
import { buildEventTableRow, EVENT_SEARCH_VERSION, CHALLENGE_SEARCH_VERSION } from '../src/engine/event-table.js';
import { goalSongs, topSongs, GOALS, cacheKey, matchingFrontier, marginText, readSkipRanks, skipTeam, eventStatus } from '../web/event-model.js';
import { buildEvent } from '../web/ui-event.js';
import { hasAccount } from '../web/otonote-link.js';
import { autoPlan, balanceQueue, eventRecommendations } from '../web/event-recommend.js';
import { autoValue, lossForPoint } from '../src/engine/event-optimize.js';

const read = name => JSON.parse(fs.readFileSync(new URL('../web/data/' + name,import.meta.url)));
const game = read('game.json'), idx = E.createIndex(game);
const event = game.events.at(-1);
const state = E.emptyState();
state.defaults = {cardsOwned:false,snapsOwned:false};
for (const c of game.cards.slice(0,30)) state.cards[c.id] = {owned:true};
for (const s of game.snaps.slice(0,14)) state.snaps[s.id] = {owned:true};

test('首次使用與舊版自動儲存的全卡池均需先匯入，保留使用者的實際卡庫', () => {
  assert.equal(hasAccount(null,game),false);
  assert.equal(hasAccount({state:E.emptyState(),team:E.emptyTeam()},game),false);
  assert.equal(hasAccount({state:{cards:[],snaps:{}}},game),false);
  assert.equal(hasAccount({state},game),true);
});

test('活動三種手打目標均採用持有卡庫與譜面計分，和引擎核對', () => {
  const song = game.songs.find(s=>s.charts.expert?.file);
  const pc = E.prepareChart(idx,read(song.charts.expert.file));
  const row = buildEventTableRow(idx,state,song,pc,event);
  for (const {id} of GOALS) {
    const [r] = goalSongs({songs:[row]},id);
    assert.equal(r.proven,true);
    assert.equal(r.scoreProven,true);
    const slots = r.team.slots;
    assert.equal(new Set(slots.map(s=>idx.cards.get(s.cardId).characterId)).size,5);
    assert.equal(new Set(slots.map(s=>s.snapId)).size,5);
    assert.ok(slots.every(s=>state.cards[s.cardId] && state.snaps[s.snapId]));
    const ev = E.evaluateEventTeam(idx,state,r.team,song,pc,event);
    assert.equal(r.point,ev.value.point);
    assert.equal(r.item,ev.value.item);
    assert.equal(r.mean,ev.score.total);
    assert.ok(r.point<=row.point.valuePoint && r.item<=row.item.valueItem);
  }
});

test('推薦歌曲與全曲排行只比活動 pt、獎章，平均分與 SS 門檻不影響同收益排名', () => {
  const entry = (valuePoint, valueItem, mean) => ({valuePoint,valueItem,mean,ranks:[[7,1]],bonus:{point:0,item:0}});
  const song = (id, point, item, mean) => ({id, thresholds:[[7,id===2 ? 50 : 100]], point:entry(point,item,mean),
    item:entry(10,1000-id,mean),mix:entry(50,500,mean)});
  const table = {songs:[song(1,100,150,170),song(2,100,180,105),song(3,100+1e-12,180,110),song(4,101,10,120)]};
  for (const rank of [goalSongs, topSongs]) {
    const rows = rank(table,'point',2);
    assert.deepEqual(rows.map(r=>r.id),[4,2,3,1]);
    assert.equal(rows[0].item,100);
    assert.equal(rank(table,'mix')[0].point,50);
    assert.equal(rank(table,'mix')[0].item,500);
    assert.equal(rank(table,'item')[0].point,10);
    assert.equal(rank(table,'point',0,1,id=>id!==4)[0].id,2);
  }
});

test('獎章與兼顧維持獎章優先，兩項收益相同依歌曲 ID 固定顯示順序', () => {
  const row = (id, valuePoint, valueItem, mean) => {
    const entry = { valuePoint, valueItem, mean };
    return { id, thresholds:[[7,id===4 ? 1 : 100]], point:entry, item:entry, balanced:entry };
  };
  const table = { minPoint:90, songs:[
    row(4,100,150,110), row(5,100,150,115), row(3,100,150,115),
    row(2,99,150,160), row(1,90,151,100), row(6,89,160,200),
  ] };
  for (const rank of [goalSongs,topSongs]) {
    assert.deepEqual(rank(table,'point').map(r=>r.id),[3,4,5,2,1,6]);
    assert.deepEqual(rank(table,'item').map(r=>r.id),[6,1,3,4,5,2]);
    assert.deepEqual(rank(table,'mix').map(r=>r.id),[1,3,4,5,2]);
    assert.deepEqual(rank(table,'point',5,2).map(r=>r.id),[3,4]);
  }
});

test('活動 pt 以加速後逐評價捨去的期望報酬排序，當場同 pt 先比獎章', () => {
  const ev = E.eventById(idx, 7);
  const row = (id, point, item, mean) => {
    const entry = { valuePoint:ev.livePoint[5]*(1+point/10000), valueItem:ev.liveItem[5]*(1+item/10000),
      bonus:{point,item}, ranks:[[5,1]], mean };
    return {id, point:entry, item:entry};
  };
  const table = {event:ev,songs:[row(1,100,0,200),row(2,0,1000,110),row(3,0,1000,120)]};
  for (const rank of [goalSongs,topSongs]) {
    assert.deepEqual(rank(table,'point',0,10,undefined,idx).map(r=>r.id),[2,3,1]);
    assert.deepEqual(rank(table,'point',5,10,undefined,idx).map(r=>r.id),[1,2,3]);
  }
});

test('背景搜尋逐首更新，隔離舊帳號、略過快速推薦快取，重試與重新載入只補缺歌', t => {
  const jobs=[], storage = new Map();
  globalThis.localStorage = {getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)};
  globalThis.Worker = class {
    constructor(){jobs.push(this)}
    postMessage(task){this.task=task}
    terminate(){this.stopped=true}
    finish(){
      const team=E.emptyTeam();
      this.onmessage({data:this.task.special?{special:true,challenge:{searchVersion:CHALLENGE_SEARCH_VERSION,songs:[]},trial:{songs:[]}}:
        {row:{id:this.task.id,point:{team,proven:true,scoreProven:true,valuePoint:100,valueItem:50},item:{team,proven:true,scoreProven:true,valuePoint:70,valueItem:100}}}});
    }
  };
  t.after(()=>{delete globalThis.Worker; delete globalThis.localStorage;});
  const small = E.createIndex({...game,songs:game.songs.filter(s=>s.charts.expert?.file).slice(0,3)});
  const A = {songId:small.game.songs[1].id,state:structuredClone(state),event:{status:{event}}};
  const ui=eventRecommendations(small,A,()=>ui.ensure(A.event.status.event));
  ui.ensure(event);
  assert.deepEqual(ui.progress(),{done:0,total:3});
  assert.equal(jobs[0].task.id,A.songId);
  const firstJobs=jobs.slice();
  A.state.account.tgwCardRank++;
  ui.ensure(event);
  assert.ok(firstJobs.every(w=>w.stopped));
  firstJobs[0].finish();
  assert.equal(A.event.table.songs.length,0);
  const first=jobs.find(w=>!w.stopped);
  first.finish();
  assert.deepEqual(ui.progress(),{done:1,total:3});
  assert.match(ui.message(),/1 \/ 3/);
  jobs.find(w=>!w.stopped).onmessage({data:{error:'讀譜失敗'}});
  assert.ok(ui.failed());
  assert.ok(jobs.every(w=>w.stopped));
  ui.retry();
  assert.equal(ui.progress().done,1);
  assert.ok(jobs.filter(w=>!w.stopped).every(w=>w.task.id!==A.songId));
  for (let k=0;k<4 && ui.progress();k++) jobs.find(w=>!w.stopped).finish();
  assert.equal(ui.progress(),null);
  assert.equal(A.event.table.songs.length,3);
  assert.ok(jobs.every(w=>w.stopped));
  if (event.challengeMusics?.length) {
    // 升級挑戰演出時只補挑戰曲。尚未回傳前不能顯示舊版的推薦。
    const firstSong=A.event.table.songs[0];
    A.event.table.challenge={songs:[{id:123}]};
    ui.ensure(event);
    assert.equal(A.event.table.challenge,null);
    const queued=jobs.filter(w=>!w.stopped);
    assert.equal(queued.length,1);
    assert.ok(queued[0].task.special);
    queued[0].finish();
    assert.equal(A.event.table.challenge.searchVersion,CHALLENGE_SEARCH_VERSION);
    assert.equal(A.event.table.songs[0],firstSong);
    assert.equal(ui.progress(),null);
  }
  const n=jobs.length;
  A.event.table=null;
  ui.ensure(event);
  assert.equal(jobs.length,n);
  assert.equal(A.event.table.songs.length,3);
  ui.ensure(event, 5);
  assert.equal(ui.progress().total,3);
  const old=jobs.find(w=>!w.stopped);
  ui.ensure(event, 0);
  assert.ok(old.stopped);
  old.onmessage({data:{id:old.task.id,entry:{proven:true,valuePoint:95}}});
  assert.equal(ui.progress(),null);
  assert.ok(A.event.table.songs.every(r=>r.balanced===r.point));
  ui.ensure(event,'auto');
  assert.match(ui.message(),/最划算/);
  const cancelled = jobs.find(w=>!w.stopped);
  assert.deepEqual(cancelled.task.norm,{point:100,item:100});
  ui.ensure(event,0);
  assert.ok(cancelled.stopped);
  const entry={team:E.emptyTeam(),proven:true,scoreProven:true,valuePoint:94.5,valueItem:93};
  cancelled.onmessage({data:{id:cancelled.task.id,entry}});
  assert.ok(A.event.table.songs.every(r=>!r.auto));
  ui.ensure(event,'auto');
  for (let k=0;k<3;k++) {
    const w=jobs.find(w=>!w.stopped);
    w.onmessage({data:{id:w.task.id,entry}});
  }
  ui.ensure(event,'auto');
  assert.equal(A.event.table.autoLoss,6);
  assert.equal(A.event.table.pointLoss,6);
  assert.ok(A.event.table.songs.every(r=>r.balanced===entry));
  assert.equal(ui.progress(),null);
  A.event.table.quick=true;
  storage.clear();
  ui.ensure(event);
  assert.equal(ui.progress().done,0);
  A.event.status.event=game.events[0];
  ui.ensure(A.event.status.event);
  assert.equal(A.event.table.event.id,game.events[0].id);
});

test('推薦 worker 用完整搜尋並跨歌曲重用同一份卡庫', async t => {
  const messages=[], originalFetch=globalThis.fetch;
  globalThis.self={postMessage:m=>messages.push(m)};
  globalThis.fetch=async path=>({ok:true,json:async()=>read(path.slice(5))});
  t.after(()=>{delete globalThis.self; globalThis.fetch=originalFetch;});
  await import('../web/event-recommend-worker.js');
  const songs=game.songs.filter(s=>s.charts.expert?.file).slice(0,2);
  await self.onmessage({data:{game,state,eventId:event.id,id:songs[0].id}});
  await self.onmessage({data:{id:songs[1].id}});
  assert.deepEqual(messages.map(m=>m.row?.id),songs.map(s=>s.id));
  for(const {row} of messages) {
    assert.ok(row.point.proven && row.item.proven);
    assert.ok(row.frontier.every(e=>e.scoreProven));
    assert.deepEqual(row.frontier[0].team,row.point.team);
    assert.deepEqual(row.frontier.at(-1).team,row.item.team);
  }
  const {point}=messages[0].row;
  await self.onmessage({data:{id:songs[0].id,minPoint:point.valuePoint*0.95,pointTeam:point.team}});
  assert.ok(messages.at(-1).entry.proven && messages.at(-1).entry.scoreProven);
  assert.ok(messages.at(-1).entry.valuePoint>=point.valuePoint*0.95-1e-9);
  const norm={point:point.valuePoint,item:messages[0].row.item.valueItem};
  await self.onmessage({data:{id:songs[0].id,norm,pointTeam:point.team,itemTeam:messages[0].row.item.team}});
  const auto=messages.at(-1).entry;
  assert.ok(auto.proven && auto.scoreProven);
  assert.ok(auto.valuePoint<=norm.point+1e-9 && auto.valueItem<=norm.item+1e-9);
  await self.onmessage({data:{special:true}});
  assert.ok(messages.at(-1).special);
  assert.equal(messages.at(-1).challenge?.songs.length,event.challengeMusics?.length || undefined);
});

test('自動比例採用整數門檻，同分時少損失 pt，保留剛好達標的解', () => {
  const norm={point:100,item:100};
  assert.equal(lossForPoint(94-1e-12,100),6);
  assert.equal(lossForPoint(93.99999,100),7);
  assert.equal(lossForPoint(0,0),0);
  assert.equal(lossForPoint(0,100),100);
  assert.ok(autoValue(94,90,norm)>autoValue(93,91,norm));
  assert.ok(autoValue(94,90,norm)<autoValue(93,91.00001,norm));
});

test('自動比例排除未開放歌曲，單項最高值改變會重算，已達兩個最高值就選 0%', () => {
  const entry=(valuePoint,valueItem)=>({valuePoint,valueItem,proven:true,team:E.emptyTeam()});
  const table={songs:[
    {id:1,point:entry(100,40),item:entry(50,100)},
    {id:2,point:entry(65,45),item:entry(40,60)},
    {id:3,point:entry(120,120),item:entry(120,120)},
  ]};
  const playable=id=>id!==3;
  const plan=autoPlan(table,playable);
  assert.deepEqual(plan.queue.map(t=>t.id),[1]);
  assert.deepEqual(table.autoNorm,{point:100,item:100});
  assert.equal(table.autoLoss,null);
  table.songs[0].auto=entry(88,95);
  assert.equal(autoPlan(table,playable).queue.length,0);
  assert.equal(table.autoLoss,12);
  assert.equal(autoPlan(table,()=>true).queue.length,0);
  assert.equal(table.autoLoss,0);
  assert.ok(!table.songs[0].auto);
});

test('兼顧只用已開放歌曲的最高 pt，排除未達標者並按獎章排行', () => {
  const entry=(valuePoint,valueItem)=>({valuePoint,valueItem,proven:true,team:E.emptyTeam()});
  const songs=[
    {id:1,point:entry(100,20),item:entry(60,110)},
    {id:2,point:entry(95,30),item:entry(50,120)},
    {id:3,point:entry(94.99,115),item:entry(90,160)},
    {id:4,point:entry(120,240),item:entry(100,300)},
  ];
  const table={songs}, playable=id=>id!==4;
  const rank=()=>goalSongs(table,'mix',0,10,playable).map(r=>r.id);
  assert.deepEqual(balanceQueue(table,0,playable),[]);
  assert.deepEqual(rank(),[1]);
  assert.deepEqual(balanceQueue(table,5,playable).map(t=>t.id),[1]);
  assert.equal(table.minPoint,95);
  assert.deepEqual(rank(),[2]);
  songs[0].balanced=entry(96,55);
  assert.deepEqual(rank(),[1,2]);
  assert.deepEqual(balanceQueue(table,5,playable),[]);
  assert.deepEqual(balanceQueue(table,100,playable),[]);
  assert.deepEqual(rank(),[3,2,1]);
  assert.throws(()=>balanceQueue(table,-1,playable),/0～100/);
  assert.throws(()=>balanceQueue(table,101,playable),/0～100/);
});

test('完整前緣即使重載後也不會為兼顧另派工，手動與自動共用全曲基準', () => {
  const row = (id, pairs) => {
    const frontier = pairs.map(([valuePoint,valueItem]) => ({valuePoint,valueItem,team:E.emptyTeam(),proven:true}));
    return {id,frontier,point:frontier[0],item:frontier.at(-1)};
  };
  const table = JSON.parse(JSON.stringify({songs:[
    row(1,[[100,50],[94,96],[70,100]]),
    row(2,[[95,85],[91,97]]),
    row(3,[[110,200]]),
  ]}));
  const playable = id => id !== 3;
  assert.deepEqual(autoPlan(table, playable).queue,[]);
  assert.equal(table.autoLoss,6);
  for (let loss = 0; loss <= 100; loss++) {
    assert.deepEqual(balanceQueue(table,loss,playable),[]);
    for (const r of table.songs.filter(r => playable(r.id))) {
      const expected = r.frontier.filter(e => e.valuePoint >= 100-loss).at(-1);
      assert.equal(r.balanced?.valueItem,expected?.valueItem);
    }
  }
  assert.deepEqual(autoPlan(table,()=>true).queue,[]);
  assert.equal(table.autoLoss,0);
});

test('自選搜尋共用目標快取，卡庫、譜面、活動、判定、體力或鎖定不同均隔離', async t => {
  const messages=[], fetchBefore=globalThis.fetch;
  globalThis.self={postMessage:m=>messages.push(m)};
  globalThis.fetch=async path=>({ok:true,json:async()=>read(path.slice(5))});
  t.after(()=>{delete globalThis.self; globalThis.fetch=fetchBefore;});
  const song=game.songs.find(s=>s.charts.expert?.file);
  const input={songId:song.id,diff:'expert',eventId:event.id,life:1000,perfectRate:1,locks:[],fingerprint:E.stateFingerprint(state)};
  await import('../web/event-worker.js');
  await self.onmessage({data:{...input,id:1,state,opts:{perfectRate:1,lifeAtActivation:1000}}});
  const result=messages.at(-1).result;
  assert.ok(result?.frontier?.length,messages.at(-1).error);
  assert.ok(result.compare.scoreBest);
  const table={event,version:'v1',searchVersion:EVENT_SEARCH_VERSION,perfectRate:1,accountFingerprint:input.fingerprint,
    songs:[{id:song.id,frontier:result.frontier}]};
  const find=opts=>matchingFrontier(table,'v1',EVENT_SEARCH_VERSION,opts);
  assert.equal(find(input),result.frontier);
  assert.equal(matchingFrontier({...table,searchVersion:EVENT_SEARCH_VERSION-1},'v1',EVENT_SEARCH_VERSION,input),null);
  const oldRow = {id:song.id,frontier:result.frontier.map(e=>({...e,scoreProven:undefined}))};
  assert.equal(matchingFrontier({...table,songs:[oldRow]},'v1',EVENT_SEARCH_VERSION,input),null);
  const key=cacheKey(input);
  for(const objective of ['point','item','mix'])for(const pointLoss of [0,5,100,'auto'])
    assert.equal(cacheKey({...input,objective,pointLoss}),key);
  for(const change of [{songId:-1},{diff:'hard'},{eventId:-1},{perfectRate:.9},{life:600},{locks:[{cardId:1}]},{fingerprint:'other'}]){
    const other={...input,...change};
    assert.notEqual(cacheKey(other),key);
    assert.equal(find(other),null);
  }
  await self.onmessage({data:{...input,id:2,state,opts:{},knownFrontier:find(input)}});
  assert.equal(messages.at(-1).result.stats.fromTable,true);
  assert.deepEqual(messages.at(-1).result.frontier,result.frontier);
  const slot = result.frontier[0].team.slots[0];
  await self.onmessage({data:{...input,id:3,state,opts:{locks:[slot],perfectRate:.9,lifeAtActivation:600}}});
  const locked=messages.at(-1).result;
  assert.ok(locked?.frontier.length,messages.at(-1).error);
  for(const x of locked.frontier)
    assert.ok(x.team.slots.some(s=>s.cardId===slot.cardId && s.snapId===slot.snapId));
});

test('SS 門檻差距：高出多少都寫出來，低於門檻不當成「差一點」，也不改變排序', () => {
  const song = (id, mean) => { const e = {valuePoint:100,valueItem:100,mean,ranks:[[7,1]]}; return {id,thresholds:[[6,500],[7,1000]],point:e,item:e}; };
  const rows = goalSongs({songs:[song(1,1100),song(2,1006.6),song(3,600)]},'point');
  assert.deepEqual(rows.map(r=>r.id),[1,2,3]);
  assert.deepEqual(rows.map(r=>r.tight),[false,true,false]);
  assert.deepEqual(rows.map(marginText),['平均分高於 SS 門檻 10.0%','平均分高於 SS 門檻 0.7%，需接近全 PERFECT','平均分低於 SS 門檻 40.0%']);
  assert.equal(marginText({margin:null,tight:false}),'');
});

test('SKIP 最高評價讀回時略過壞掉的內容、不存在的評價與已移除的活動', () => {
  assert.equal(readSkipRanks(idx,null).size,0);
  assert.equal(readSkipRanks(idx,'{oops').size,0);
  const kept = {'live-100001':7,['challenge-'+event.id+'-100001']:5};
  assert.deepEqual(Object.fromEntries(readSkipRanks(idx,JSON.stringify({...kept,'live-100002':0,'live-100003':'7','challenge-9999-100001':6,other:7}))),kept);
});

// ---- 活動頁的畫面（最小的假 DOM，焦點和節點沿用照瀏覽器的規則） ----
class Element {
  constructor(tag) { this.tag = tag; this.tagName = tag.toUpperCase(); this.childNodes = []; this.attrs = {}; this.on = {}; this.style = {setProperty(){}}; this.dataset = {}; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(k, f) { this.on[k] = f; }
  append(...nodes) { for (const n of nodes) this.insertBefore(n, null); }
  insertBefore(node, before) {
    if (node instanceof Element) node.remove();
    const at = before ? this.childNodes.indexOf(before) : this.childNodes.length;
    this.childNodes.splice(at, 0, node);
    if (node instanceof Element) node.parent = this;
  }
  replaceChildren(...nodes) { for (const c of [...this.childNodes]) if (c instanceof Element) c.remove(); this.childNodes = []; this.append(...nodes); }
  remove() {
    if (!this.parent) return;
    if (this.contains(document.activeElement)) document.activeElement = document.body;
    this.parent.childNodes.splice(this.parent.childNodes.indexOf(this), 1);
    this.parent = null;
  }
  contains(node) { for (let n = node; n; n = n.parent) if (n === this) return true; return false; }
  focus() { if (document.body.contains(this)) document.activeElement = this; }
  // 只往上傳到有掛處理的祖先，夠這裡用
  fire(type) { for (let n = this; n; n = n.parent) n.on[type]?.({ target:this, currentTarget:n }); }
  get textContent() { return this.childNodes.map(c => c instanceof Element ? c.textContent : c).join(''); }
  set textContent(text) { this.replaceChildren(String(text)); }
  all(test) { return this.childNodes.filter(c => c instanceof Element).flatMap(c => [...(test(c) ? [c] : []), ...c.all(test)]); }
  querySelector(selector) { const [, k, v] = selector.match(/^\[([\w-]+)="(.*)"\]$/); return this.all(e => e.attrs[k] === v)[0] ?? null; }
}
function eventPage(t, patch = {}) {
  const storage = new Map(), jobs = [], calls = [];
  const body = new Element('body');
  Object.assign(globalThis, { Node:Element, window:{ scrollTo() {} },
    document:{ body, activeElement:body, createElement:tag => new Element(tag), createElementNS:(ns, tag) => new Element(tag),
      createTextNode:String, contains:n => body.contains(n) },
    localStorage:{ getItem:k => storage.get(k) ?? null, setItem:(k, v) => storage.set(k, v) },
    Worker:class { constructor() { jobs.push(this); } postMessage(task) { this.task = task; } terminate() { this.stopped = true; } } });
  t.after(() => { for (const k of ['Node','window','document','localStorage','Worker']) delete globalThis[k]; });
  t.mock.timers.enable({ apis:['setTimeout','Date'], now:E.gameTimeMs(event.startAt) + 3600000 });
  const small = E.createIndex({...game,songs:game.songs.filter(s => s.charts.expert?.file).slice(0,3)});
  const A = { songId:small.game.songs[0].id, song:() => small.songs.get(A.songId), diff:'expert', state, team:skipTeam(small,state,event), pc:null, loadErr:'',
    evalOpts:() => ({perfectRate:1,lifeAtActivation:1000}),
    event:{ on:true, adv:false, objective:'point', pointLoss:5, boost:0, pick:{}, challengeCost:200, table:null, status:eventStatus(small) }, ...patch };
  let page;
  const act = { setEventPick(goal, id) { A.event.pick[goal] = id; page.render(); }, setEventBoost(n) { A.event.boost = n; page.render(); }, retryLoad() { calls.push('retry'); } };
  const build = () => { page = buildEvent({ idx:small, A, act, update:new Element('div') }); body.replaceChildren(page.el, page.library); page.render(); return page; };
  const at = key => body.querySelector('[data-focus="' + key + '"]');
  // 回傳一首的結果。分數越高的歌排越前面。
  function finish(point) {
    const job = jobs.find(w => !w.stopped && w.task);
    const { id, special } = job.task;
    job.task = null;
    const e = { team:A.team, proven:true, scoreProven:true, valuePoint:point, valueItem:50, mean:1006000, power:1, ranks:[[7,1]] };
    job.onmessage({ data:special ? {special,challenge:{searchVersion:CHALLENGE_SEARCH_VERSION,songs:[]},trial:{songs:[]}}
      : {row:{id,title:small.songs.get(id).title,thresholds:[[7,1000000]],point:e,item:e}} });
    return special ? finish(point) : id;
  }
  return { A, build, at, finish, storage, calls, body, idx:small };
}

test('搜尋途中只更新進度和列表，開著的選單、明細和焦點都保留，做完一定換成最後結果', t => {
  const p = eventPage(t), page = p.build();
  const status = () => page.el.all(e => e.className === 'note event-status')[0]?.textContent;
  const title = () => page.el.all(e => e.tag === 'h1')[0]?.textContent;
  assert.match(status(), /0 \/ 3/);
  const first = p.finish(100);
  t.mock.timers.tick(1000);
  assert.equal(title(), p.idx.songs.get(first).title);
  // 門檻差距寫在結果和列表，差一點的歌要提醒
  assert.match(page.el.textContent, /SS 100%　平均分高於 SS 門檻 0\.6%，需接近全 PERFECT/);
  assert.match(p.at('song-' + first).textContent, /\+0\.6%/);
  const report = page.el.all(e => e.className === 'report')[0];
  report.open = true;
  report.fire('toggle');
  // 較差的歌算好：主畫面不變，原本的選單不能被換掉
  const boost = p.at('boost');
  boost.focus();
  boost.fire('pointerdown');
  p.finish(90);
  t.mock.timers.tick(1000);
  assert.ok(p.at('boost') === boost && document.activeElement === boost);
  assert.match(status(), /2 \/ 3/);
  assert.equal(page.library.all(e => e.className?.startsWith('songrow')).length, 2);
  assert.deepEqual(p.at('song').childNodes.map(o => o.textContent.slice(0,9)), ['1. 100 pt','2. 90 pt ']);
  // 選單還開著，最後一首就算換了第一名也要畫出來
  const best = p.finish(200);
  assert.equal(title(), p.idx.songs.get(best).title);
  assert.equal(status(), undefined);
  assert.equal(document.activeElement, p.at('boost'));
  assert.equal(page.el.all(e => e.className === 'report')[0].attrs.open, '');
  p.at('goal-item').focus();
  p.at('goal-item').fire('click');
  assert.equal(document.activeElement, p.at('goal-item'));
  assert.equal(p.at('goal-item').attrs['aria-pressed'], 'true');
});

test('途中換了第一名：選單開著先不動，選完或離開後就更新', t => {
  const p = eventPage(t), page = p.build();
  const title = () => page.el.all(e => e.tag === 'h1')[0]?.textContent;
  const first = p.finish(100);
  t.mock.timers.tick(1000);
  p.at('boost').focus();
  p.at('boost').fire('pointerdown');
  const second = p.finish(150);
  t.mock.timers.tick(1000);
  assert.equal(title(), p.idx.songs.get(first).title);
  p.at('boost').fire('focusout');
  t.mock.timers.tick(1000);
  assert.equal(title(), p.idx.songs.get(second).title);
});

test('SKIP 可以直接選 SS，重新整理後保留，選回未設定就刪除', t => {
  const p = eventPage(t);
  p.build();
  p.at('goal-skip').fire('click');
  const pick = value => { const s = p.at('rank'); s.value = value; s.fire('change'); };
  assert.equal(p.at('rank').value, '');
  assert.equal(p.at('rank').childNodes[0].textContent, '未設定（以 SS 試算）');
  pick('7');
  const key = 'ournotes-optimizer:skip-ranks', id = p.idx.game.songs[0].id;
  assert.deepEqual(JSON.parse(p.storage.get(key)), {['live-' + id]:7});
  p.build();
  p.at('goal-skip').fire('click');
  assert.equal(p.at('rank').value, 7);
  assert.match(p.at('song').childNodes[0].textContent, /^SS · /);
  pick('');
  assert.deepEqual(JSON.parse(p.storage.get(key)), {});
});

test('自選歌曲：譜面還沒到或載入失敗時不留舊隊伍，失敗可以重試', t => {
  const p = eventPage(t);
  p.A.event.adv = true;
  p.A.event.curEval = {rankProbs:[],bonus:{point:0,item:0},score:{total:1},power:{total:1}};
  const page = p.build();
  assert.match(page.el.textContent, /正在載入譜面…/);
  assert.doesNotMatch(page.el.textContent, /目前的隊伍/);
  p.A.loadErr = '譜面載入失敗：offline';
  page.render();
  const alert = page.el.all(e => e.attrs.role === 'alert')[0];
  assert.match(alert.textContent, /offline/);
  assert.doesNotMatch(page.el.textContent, /目前的隊伍|正在載入/);
  alert.all(e => e.tag === 'button')[0].fire('click');
  assert.deepEqual(p.calls, ['retry']);
  Object.assign(p.A, {loadErr:'',pc:{musicId:p.A.songId}});
  page.render();
  assert.match(page.el.textContent, /目前的隊伍/);
});
