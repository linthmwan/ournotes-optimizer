import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as E from '../src/engine/index.js';
import { quickEventSearch } from '../src/engine/event-quick.js';
import { goalSongs, GOALS } from '../web/event-model.js';
import { hasAccount } from '../web/otonote-link.js';
import { eventRecommendations } from '../web/event-recommend.js';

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
  const row = quickEventSearch(idx,state,event)(song,pc);
  for (const {id} of GOALS) {
    const [r] = goalSongs({songs:[row]},id);
    assert.equal(r.proven,false);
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
  assert.throws(()=>quickEventSearch(idx,{...state,cards:{}},event),/不足五人/);
});

test('中途換帳號不接受舊隊伍，完整結果可復用，換期重新計算', t => {
  const jobs=[], storage = new Map();
  globalThis.localStorage = {getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)};
  globalThis.Worker = class { postMessage(){jobs.push(this)} terminate(){this.stopped=true} };
  t.after(()=>{delete globalThis.Worker; delete globalThis.localStorage;});
  const A = {state:structuredClone(state),event:{status:{event}}};
  const jobsUI=eventRecommendations(idx,A,()=>{});
  jobsUI.ensure(event);
  const batch = {data:{rows:[{point:{},item:{},mix:{}}],total:1}};
  jobs[0].onmessage(batch);
  assert.equal(storage.size,0);
  A.state.account.tgwCardRank++;
  jobsUI.ensure(event);
  assert.equal(jobs[0].stopped,true);
  jobs[0].onmessage(batch);
  assert.equal(A.event.table.songs.length,0);
  jobs[1].onmessage(batch);
  jobs[1].onmessage({data:{complete:true,challenge:{songs:[]},trial:{songs:[]}}});
  assert.equal(storage.size,1);
  A.event.table=null;
  jobsUI.ensure(event);
  assert.equal(jobs.length,2);
  assert.equal(A.event.table.songs.length,1);
  jobsUI.ensure(game.events[0]);
  assert.equal(jobs.length,3);
});
