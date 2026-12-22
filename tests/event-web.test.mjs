import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as E from '../src/engine/index.js';
import { buildEventTableRow } from '../src/engine/event-table.js';
import { goalSongs, topSongs, GOALS } from '../web/event-model.js';
import { hasAccount } from '../web/otonote-link.js';
import { balanceQueue, eventRecommendations } from '../web/event-recommend.js';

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

test('兩個排行都以同一隊的報酬排序，同 pt 時先比獎章，再比 SS 餘裕', () => {
  const entry = (valuePoint, valueItem, mean) => ({valuePoint,valueItem,mean,ranks:[[7,1]],bonus:{point:0,item:0}});
  const song = (id, point, item, mean) => ({id, thresholds:[[7,100]], point:entry(point,item,mean),
    item:entry(10,1000-id,mean),mix:entry(50,500,mean)});
  const table = {songs:[song(1,100,150,170),song(2,100,180,105),song(3,100+1e-12,180,110),song(4,101,10,120)]};
  for (const rank of [goalSongs, topSongs]) {
    const rows = rank(table,'point',2);
    assert.deepEqual(rows.map(r=>r.id),[4,3,2,1]);
    assert.equal(rows[0].item,100);
    assert.equal(rank(table,'mix')[0].point,50);
    assert.equal(rank(table,'mix')[0].item,500);
    assert.equal(rank(table,'item')[0].point,10);
    assert.equal(rank(table,'point',0,1,id=>id!==4)[0].id,3);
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
      this.onmessage({data:this.task.special?{special:true,challenge:{songs:[]},trial:{songs:[]}}:
        {row:{id:this.task.id,point:{team,proven:true,valuePoint:100},item:{team,proven:true,valuePoint:70}}}});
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
  for(const {row} of messages) assert.ok(row.point.proven && row.item.proven);
  const {point}=messages[0].row;
  await self.onmessage({data:{id:songs[0].id,minPoint:point.valuePoint*0.95,pointTeam:point.team}});
  assert.ok(messages.at(-1).entry.proven);
  assert.ok(messages.at(-1).entry.valuePoint>=point.valuePoint*0.95-1e-9);
  await self.onmessage({data:{special:true}});
  assert.ok(messages.at(-1).special);
  assert.equal(messages.at(-1).challenge?.songs.length,event.challengeMusics?.length || undefined);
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
