import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as E from '../src/engine/index.js';
import { skipReward, skipTeam } from '../web/event-model.js';
import { alignLineup } from '../web/ui-lineup.js';

const read = name => JSON.parse(fs.readFileSync(new URL('../web/'+name,import.meta.url)));
const idx = E.createIndex(read('data/game.json'));
const { state } = read('presets/my-account.json');
const event = E.eventById(idx,9);
test('SKIP 只按持有加成選五位不同角色和五張快照，評價只影響報酬',()=>{
  const team=skipTeam(idx,state,event);
  const values=new Map();
  for (const id of E.ownedCardIds(idx,state)) {
    const key=idx.cards.get(id).characterId;
    values.set(key,Math.max(values.get(key) || 0,E.cardEventBonus(idx,state,event,id).value));
  }
  const top5=arr=>arr.sort((a,b)=>b-a).slice(0,5).reduce((a,b)=>a+b,0);
  const bonus=E.teamEventBonus(idx,state,team,event);
  assert.equal(bonus.point,top5([...values.values()]));
  assert.equal(bonus.item,top5(E.ownedSnapIds(idx,state).map(id=>E.snapEventBonus(idx,state,event,id).value)));
  assert.equal(new Set(team.slots.map(x=>idx.cards.get(x.cardId).characterId)).size,5);
  assert.equal(new Set(team.slots.map(x=>x.snapId)).size,5);
  for (const challenge of [true,false]) {
    const opts={challenge,boost:5,cost:800};
    const ss=skipReward(idx,state,event,{...opts,rank:7});
    const c=skipReward(idx,state,event,{...opts,rank:3});
    assert.deepEqual(ss.team,team);
    assert.deepEqual(c.team,team);
    assert.ok(ss.point>c.point && ss.item>c.item);
    const expected=(challenge?E.challengeEventReward:E.liveEventReward)(idx,event,{...opts,rank:7,bonus});
    assert.equal(ss.item,expected.item);
    assert.equal(ss.point,expected.point);
  }
});
test('比較卡面先對齊相同角色，再區分換卡、快照、換人與換隊長',()=>{
  const base={leaderSlot:2,slots:[1,2,3,4,55].map((cardId,i)=>({cardId,snapId:i+1}))};
  const alt={leaderSlot:0,slots:[{cardId:72,snapId:5},base.slots[2],base.slots[0],{cardId:6,snapId:4},{cardId:2,snapId:7}]};
  assert.deepEqual(alignLineup(idx,alt,base).map(x=>x.changes),[[],['換快照'],['卸任隊長'],['換人'],['換卡','新隊長']]);
});
test('激奏各區 BONUS 相加等於總加分，演出分加上 BONUS 得到預估總分',()=>{
  const song=idx.songs.get(100001);
  const pc=E.prepareChart(idx,read('data/'+song.charts.expert.file));
  const r=E.optimizeGekisouTeam(idx,state,song,pc,{musicType:3,mission:3,ranks:[2,3,5]});
  const { score }=r.best;
  assert.equal(score.sectionBonuses.length,3);
  assert.equal(score.sectionBonuses.reduce((a,b)=>a+b),score.bonus);
  assert.equal(score.play+score.bonus,score.total);
});
