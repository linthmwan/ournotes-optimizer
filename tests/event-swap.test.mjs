import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as E from '../src/engine/index.js';
import { evaluateEventPick, goalSongs, challengeView, skipReward, trialView } from '../web/event-model.js';
import { applyCard, applySnap } from '../web/workbench-model.js';

const read = file => JSON.parse(fs.readFileSync(new URL('../web/' + file, import.meta.url)));
const idx = E.createIndex(read('data/game.json'));
// 同步帳號不會同步改寫預設總表，測試要用同一份卡庫即時計算。
const state = E.emptyState();
state.defaults = { cardsOwned:false, snapsOwned:false };
for (const c of idx.game.cards.slice(0,30)) state.cards[c.id] = {owned:true};
for (const s of idx.game.snaps.slice(0,14)) state.snaps[s.id] = {owned:true};
const event = E.eventById(idx, 9);
const chart = song => E.prepareChart(idx, read('data/' + song.charts.expert.file));
const example = idx.songs.get(event.challengeMusics[0].songId);
const table = await E.buildEventTableData(idx, state, [{ song:example, pc:chart(example) }], event);

test('活動推薦的試算與同一首總表一致，換快照後自選歌曲依實際設定重算，不改動推薦', () => {
  const row = goalSongs(table, 'point', 5, 1, undefined, idx)[0];
  const song = idx.songs.get(row.id), pc = chart(song);
  const original = structuredClone(row.team);
  const same = evaluateEventPick(idx, state, event, row.team, song, pc, {goal:'point',boost:5});
  for (const key of ['point','item','mean','power','ranks','topProb']) assert.deepEqual(same[key], row[key]);
  const team = applySnap(row.team, 0, null);
  const opts = { goal:'custom', boost:3, perfectRate:0.9, lifeAtActivation:600 };
  const changed = evaluateEventPick(idx, state, event, team, song, pc, opts);
  const expected = E.evaluateEventTeam(idx, state, team, song, pc, event, opts);
  assert.equal(changed.point, expected.expected.point);
  assert.equal(changed.item, expected.expected.item);
  assert.equal(changed.mean, expected.score.total);
  assert.deepEqual(row.team, original);
  assert.throws(() => evaluateEventPick(idx, state, event, team, song, {musicId:-1}, opts), /譜面不符/);
});

test('換團員卡後重新計算綜合力、評價和活動加成，調整加速後保留相同手動隊', () => {
  const row = goalSongs(table, 'item', 0, 1, undefined, idx)[0];
  const song = idx.songs.get(row.id), pc = chart(song);
  const team = E.ownedCardIds(idx, state).filter(id => !row.team.slots.some(s => s.cardId === id))
    .map(id => applyCard(idx, row.team, 0, id)).find(Boolean);
  const result = evaluateEventPick(idx, state, event, team, song, pc, { goal:'item', boost:0 });
  const boosted = evaluateEventPick(idx, state, event, team, song, pc, { goal:'mix', boost:4 });
  assert.equal(result.power, E.computeTeamPower(idx, state, team, song).total);
  assert.deepEqual(result.evaluation.bonus, E.teamEventBonus(idx, state, team, event));
  assert.deepEqual(boosted.ranks, result.ranks);
  // 先乘加速再捨去小數。58.8 × 20 得 1176，不能先捨成 58 再乘。
  for (const [key, base] of [['point',event.livePoint],['item',event.liveItem]]) {
    const bonus = result.evaluation.bonus[key];
    const expected = rate => result.ranks.reduce((sum,[rank,p]) =>
      sum + p * Math.floor(base[rank] * rate * (10000 + bonus) / 10000), 0);
    assert.equal(result[key], expected(1));
    assert.equal(boosted[key], expected(20));
  }
});

test('挑戰演出手動隊用挑戰曲屬性和指定消耗，SKIP 不需要譜面', () => {
  const challenge = challengeView(idx, table, 800);
  const event = challenge ? E.eventById(idx, table.event.id) : E.eventById(idx, 9);
  const row = challenge?.songs[0] ?? {id:event.challengeMusics[0].songId, team:table.songs[0].point.team};
  const song = idx.songs.get(row.id);
  const result = evaluateEventPick(idx, state, event, row.team, song, chart(song), {goal:'challenge', cost:800});
  if (challenge) for (const key of ['point','item','power','ranks','topProb']) assert.deepEqual(result[key], row[key]);
  assert.equal(result.power, E.challengeTeamPower(idx, state, row.team, event, song.id, E.computeTeamPower).total);
  const team = applySnap(skipReward(idx, state, event, {rank:7}).team, 0, null);
  for (const challenge of [true, false]) {
    const opts = {goal:'skip',challenge,rank:5,cost:400,boost:5};
    const reward = evaluateEventPick(idx, state, event, team, song, null, opts);
    const bonus = E.teamEventBonus(idx, state, team, event);
    const expected = (challenge ? E.challengeEventReward : E.liveEventReward)(idx, event, {...opts, bonus});
    assert.equal(reward.point, expected.point);
    assert.equal(reward.item, expected.item);
    assert.deepEqual(reward.team, team);
  }
});

test('試煉高分依指定曲目的能力值加成計分，更新合計與級距', () => {
  const trial = E.eventById(idx, 8), song = idx.songs.get(trial.trialMusics[0].songId);
  const team = table.songs[0].point.team, pc = chart(song);
  const result = evaluateEventPick(idx, state, trial, team, song, pc, {goal:'trial'});
  const power = E.challengeTeamPower(idx, state, team, trial, song.id, E.computeTeamPower);
  assert.equal(result.mean, E.teamOrderScores(idx, state, team, pc, power).average);
  assert.deepEqual(result.stat, E.teamStatBonus(idx, state, team, trial).slots);
  const view = trialView({trial:{songs:[result,{mean:1000}],steps:[result.mean, result.mean+2000]}});
  assert.equal(view.reached, 1);
  assert.equal(view.next - view.total, 1000);
});
