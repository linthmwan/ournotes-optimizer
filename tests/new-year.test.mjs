import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine/index.js';
import { searchEventFrontier } from '../src/engine/event-frontier.js';

const read = name => JSON.parse(readFileSync(new URL('../web/data/' + name, import.meta.url)));
const idx = E.createIndex(read('game.json'));
const ev = E.eventById(idx, 10);
const mygo = [2,3,93,4,5], ave = [6,7,94,8,9], mixed = [2,3,93,4,94];
const snapIds = [97,98,99,100,101];
const team = (ids, sids = snapIds, leaderSlot = 2) => ({
  slots: ids.map((cardId, i) => ({cardId, snapId: sids[i]})), leaderSlot,
});
const songAndChart = id => {
  const s = idx.songs.get(id);
  return [s, E.prepareChart(idx, read(s.charts.expert.file))];
};

test('新春活動的樂團、屬性和指定 ID 加成按等級相加，極夜不吃指定 ID 加成', () => {
  const state = E.emptyState();
  assert.equal(ev.effects.length, 66);
  assert.deepEqual(ev.challengeMusics.map(m => idx.songs.get(m.songId).charts.expert.notes).sort((a,b)=>a-b), [441,689,720,785,1574]);
  for (let rank = 1; rank <= 5; rank++) {
    const check = (ids, isSnap, expected) => {
      for (const id of ids) {
        (isSnap ? state.snaps : state.cards)[id] = {rank};
        const get = isSnap ? E.snapEventBonus : E.cardEventBonus;
        assert.equal(get(idx, state, ev, id).value, expected);
      }
    };
    check([93,94,95,96,97], false, 5000 + 1000*rank);
    check(snapIds, true, 5000 + 1000*rank);
    check([98,99], false, 3750 + 750*rank);
    check([102], true, 3750 + 750*rank);
    check([96], true, 2500 + 500*rank);
  }
});

test('新春隊長排除自己，純團和混團的分數 UP 擇一，快照只看歌曲樂團', () => {
  for (const [ids, songId, rate, ext, leader] of [
    [mygo, 100048, 16000, [3,6], [4600,5300,5300,4600,4600]],
    [ave, 100024, 16000, [6,3], [5300,4600,5300,4600,4600]],
    [mixed, 100024, 12500, [6,3], [3450,4150,4150,3450,3450]],
  ]) {
    const state = E.emptyState();
    const run = () => E.evaluateTeam(idx, state, team(ids), ...songAndChart(songId), {skillOrder:[0,1,2,3,4]});
    const {power, score} = run();
    assert.deepEqual(score.unsupported, []);
    assert.deepEqual(power.members.map(m => m.bonuses.find(b => b.key === 'leader').rate), leader.map(n=>[n,n,n]));
    assert.equal(score.windows[2].rateAll, rate);
    assert.deepEqual(score.windows.slice(0,2).map(w=>w.extendSec), ext);
    state.cards[ids[2]] = {liveSkillLevel:1};
    assert.equal(run().score.windows[2].rateAll, ids === mixed ? 6500 : 10000);
  }
});

function* orders(ids) {
  if (!ids.length) yield [];
  for (const id of ids) for (const tail of orders(ids.filter(x=>x!==id))) yield [id,...tail];
}

test('限定五張卡的搜尋結果與逐一試算所有隊長和快照排法一致', () => {
  const state = E.emptyState();
  for (const cardIds of [mygo, mixed, ave]) {
    const [song, pc] = songAndChart(cardIds === mygo ? 100048 : 100024);
    let best = 0;
    for (const snaps of orders(snapIds)) for (let i=0; i<5; i++) {
      const { score } = E.evaluateTeam(idx, state, team(cardIds, snaps, i), song, pc);
      best = Math.max(best, score.total);
    }
    const opts = {cardIds, snapIds, topN:5};
    const opt = E.optimizeTeam(idx, state, song, pc, opts);
    assert.equal(opt.stats.mismatch, 0);
    assert.equal(opt.proven, true);
    assert.equal(opt.score.total, best);
    assert.ok(searchEventFrontier(idx, state, song, pc, ev, opts).frontier.length);
  }
});

test('新春 JUST 激奏的純團加成只影響指定樂團，歌曲加成只看歌曲', () => {
  const state = E.emptyState();
  const [song, pc] = songAndChart(100024);
  const withTeam = (ids, sid, musicId = song.id) => {
    const t = team(ids, [sid]);
    return E.estimateGekisouScore(idx, state, t, {...pc,musicId}, {total:1000000},
      {missions:[3,3,3], justRate:1, perfectRate:1});
  };
  const full = withTeam(mygo,97);
  const partial = withTeam([2,3,93,4,6],97);
  const otherSong = withTeam(mygo,97,100048);
  assert.deepEqual(full.unsupported, []);
  assert.deepEqual(full.points,otherSong.points);
  assert.ok(full.points.every((v,i)=>v>partial.points[i]));
  assert.ok(full.total > otherSong.total);
});

test('一般演出在每個評價套用加速和百分比後才捨去小數', async () => {
  const {goalSongs} = await import('../web/event-model.js');
  const entry = {ranks:[[7,1]], bonus:{point:25000,item:37800}, valuePoint:350, valueItem:573.6};
  const table = {event:ev, songs:[{id:100065,point:entry,item:entry}]};
  const result = boost => goalSongs(table,'item',boost,1,undefined,idx)[0];
  assert.equal(result(0).item,573);
  assert.equal(result(1).item,2868);
  assert.equal(result(0).point,350);
});
