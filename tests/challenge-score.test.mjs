import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine/index.js';
import { buildEventChallenge, CHALLENGE_SEARCH_VERSION } from '../src/engine/event-table.js';
import { challengeView, orderRecommendation, teamKey } from '../web/event-model.js';

const read = path => JSON.parse(readFileSync(new URL('../web/' + path, import.meta.url)));
const idx = E.createIndex(read('data/game.json'));
const event = E.eventById(idx, 10);
const id = event.challengeMusics[0].songId;
const chart = songId => E.prepareChart(idx, read('data/' + idx.songs.get(songId).charts.expert.file));
const pc = chart(id);
const state = E.emptyState();
const solve = (opts, ev = event) => E.optimizeChallengeTeam(idx, state, ev, id, pc, opts);

// 小卡池只用完整引擎逐一計分，不引用搜尋器的簡化公式或剪枝。
function brute(opts) {
  let best = null;
  for (const omit of opts.cardIds) {
    const cards = opts.cardIds.filter(c => c !== omit);
    if (new Set(cards.map(c => idx.cards.get(c).characterId)).size !== 5) continue;
    const slots = [];
    function assign(left) {
      if (slots.length === 5) {
        for (let leaderSlot = 0; leaderSlot < 5; leaderSlot++) {
          const e = E.evaluateChallengeTeam(idx, state, { slots, leaderSlot }, event, id, pc, opts);
          if (!e.allTop) continue;
          if (!best || e.expected.point > best.expected.point || (e.expected.point === best.expected.point &&
            (e.expected.item > best.expected.item || (e.expected.item === best.expected.item && e.average > best.average)))) best = e;
        }
        return;
      }
      for (const snapId of left) {
        slots.push({ cardId: cards[slots.length], snapId });
        assign(left.filter(s => s !== snapId));
        slots.pop();
      }
    }
    assign(opts.snapIds);
  }
  return best;
}

test('挑戰演出保留雙收益上限後最大化平均分，與完整枚舉相符（純團、混團、必裝快照）', () => {
  const opts = {cardIds:[52,53,93,54,55,60], snapIds:[61,97,98,28,51,53], cost:1600, perfectRate:0.94, maxSets:1, finalists:1};
  const expected = brute(opts);
  const r = solve(opts);
  assert.ok(r.scoreProven && r.proven);
  assert.equal(r.eval.average,expected.average);
  assert.deepEqual(r.eval.expected,expected.expected);
  assert.ok(r.team.slots.some(s=>s.cardId===93));
  assert.ok(r.team.slots.some(s=>s.snapId===61));
  assert.equal(r.team.leaderSlot,2);
  const verify = E.estimateScore(idx, state, r.team, pc, r.eval.power, {...opts, orderRange:true});
  assert.deepEqual(r.eval.scores120,verify.range.scores);
  const reversed = solve({...opts, cardIds:opts.cardIds.toReversed(), snapIds:opts.snapIds.toReversed()});
  assert.deepEqual(reversed.team, r.team);
});

test('依角色分組，快照不足、加成為零、沒有快照均能精確搜尋，預算不足不誤報', () => {
  const ev = {...event, effects:[]};
  const cardIds = [1,2,3,4,5,51];
  assert.equal(solve({cardIds:[1,2,3,4,51], snapIds:[]},ev).team,null);
  const low = E.createIndex({...idx.game, songs:idx.game.songs.map(song=>song.id===id
    ? {...song,scoreRanks:[[2,0],[7,1]]} : song)});
  for (const snapIds of [[],[28,51]]) {
    const r = E.optimizeChallengeTeam(low,state,ev,id,pc,{cardIds,snapIds});
    assert.ok(r.proven && r.scoreProven);
    assert.equal(new Set(r.team.slots.map(s=>idx.cards.get(s.cardId).characterId)).size,5);
    assert.deepEqual(r.team.slots.map(s=>s.snapId).filter(Boolean).sort(),[...snapIds].sort());
    assert.deepEqual(r.maxBonus,{point:0,item:0});
  }
  const incomplete = solve({cardIds:[93,94,95,96,97],snapIds:[97,98,99,100,101],maxNodes:0});
  assert.ok(incomplete.proven && !incomplete.scoreProven);
});

test('最低分掉出 SS 時保留收益搜尋，無法滿額不誤報最佳', () => {
  const high = E.createIndex({...idx.game, songs:idx.game.songs.map(song=>song.id===id
    ? {...song,scoreRanks:[[2,0],[7,1e9]]} : song)});
  const r = E.optimizeChallengeTeam(high,state,event,id,pc,{cardIds:[1,2,3,4,5,6],snapIds:[28,51,53],maxSets:2,lambdas:[0]});
  assert.ok(r.team && !r.proven && !r.scoreProven);
  assert.equal(r.eval.allTop,false);
  assert.deepEqual(r.eval,E.evaluateChallengeTeam(high,state,r.team,event,id,pc));
});

test('推薦位置固定且快照及試煉標籤跟著團員移動，原隊不變', () => {
  const slots = [5,1,3,4,2].map(cardId=>({cardId,snapId:10+cardId}));
  const row = {team:{slots,leaderSlot:2},stat:slots.map(s=>({card:s.cardId*100}))};
  const saved = structuredClone(row);
  const ordered = orderRecommendation(idx,row);
  const other = orderRecommendation(idx,{team:{slots:[slots[2],slots[3],slots[4],slots[0],slots[1]],leaderSlot:0}});
  assert.deepEqual(ordered.team,other.team);
  assert.equal(ordered.team.slots[2].cardId,3);
  assert.equal(teamKey(ordered.team),teamKey(row.team));
  assert.deepEqual(ordered.stat,ordered.team.slots.map(s=>({card:s.cardId*100})));
  assert.deepEqual(row,saved);
});

test('公開範例五首挑戰曲同隊同位置，總表、各消耗與 120 種順序重算相符', () => {
  const account = read('presets/my-account.json').state;
  const challenge = buildEventChallenge(idx,account,event,chart);
  assert.equal(challenge.searchVersion,CHALLENGE_SEARCH_VERSION);
  assert.equal(challenge.songs.length,5);
  const table = {challenge,event};
  for (const cost of [200,400,800,1600]) {
    const view = challengeView(idx,table,cost);
    for (const row of view.songs) {
      assert.ok(row.scoreProven && row.proven);
      assert.deepEqual(row.team,view.songs[0].team);
      const songPc = chart(row.id);
      const e = E.evaluateChallengeTeam(idx,account,row.team,event,row.id,songPc,{cost});
      assert.equal(e.average,row.mean);
      assert.equal(e.minScore,row.min);
      assert.equal(e.maxScore,row.max);
      assert.ok(e.allTop && e.scores120.length===120);
      assert.deepEqual(e.expected,{point:row.point,item:row.item});
    }
  }
});
