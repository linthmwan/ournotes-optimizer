import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as E from '../src/engine/index.js';
import { arenaSlotDetails, arenaSnapInfo, sameLineup, rescoreArenaTeam, optimizeArenaRows, swapArenaMembers } from '../web/arena-swap.js';
import { applyCard, applySnap } from '../web/workbench-model.js';

const read = path => JSON.parse(fs.readFileSync(new URL('../web/' + path, import.meta.url)));
const idx = E.createIndex(read('data/game.json'));
import { arenaFixture } from './arena-fixture.mjs';
const state = arenaFixture(idx);
const chart = song => E.prepareChart(idx, read('data/' + song.charts.expert.file));

test('激奏角色欄依實際技能、快照突破和樂團顯示，未裝備或無激奏技能皆可辨識', () => {
  const team = { leaderSlot: 0, slots: [{ cardId: 87, snapId: 90 }, { cardId: 53, snapId: 61 }, { cardId: 28 }] };
  const [soyo, other, bare] = arenaSlotDetails(idx, state, team);
  assert.ok(soyo.isLeader);
  assert.equal(soyo.liveSkillLevel, 5);
  assert.deepEqual(soyo.arenaSkill, { name: 'COMBO', level: 3, assumed: false });
  assert.match(soyo.skillText, /COMBO 獲得量 \+5.*達 40/);
  assert.deepEqual(soyo.snap.skillLevels, [1]);
  assert.match(soyo.snap.skillText, /MyGO!!!!!（生效中）.*MISS／BAD 最多 5 次 · 2 秒\n屬性連結/);
  assert.ok(soyo.snap.guard);
  assert.deepEqual(other.snap.skillLevels, []);
  assert.equal(bare.snap, undefined);
});

test('從未見過的景色同時說明兩種倍率，實際效果僅採用裝備者符合的條件', () => {
  for (const bandId of [1, 4]) {
    const info = arenaSnapInfo(idx, state, idx.game.cards.find(c => c.bandId === bandId), 41);
    assert.equal(info.details.length, 2);
    assert.match(info.details[0], /^一般.*JUST 分數 \+1% · 最高 \+30%/);
    assert.match(info.details[1], /^millsage.*JUST 分數 \+3% · 最高 \+30%/);
    assert.deepEqual(info.details.map(s => s.includes('生效中')), [bandId === 1, bandId === 4]);
    assert.equal(info.effects.length, 1);
    assert.ok(info.text.includes(bandId === 1 ? '+1%' : '+3%'));
  }
});

test('各激奏技能依 LIFE 和裝備者取得效果，不顯示未填入的文字參數', () => {
  const { cards, snaps } = idx.game;
  const slots = Array.from({ length: Math.max(cards.length, snaps.length) }, (_, i) =>
    ({ cardId: cards[i % cards.length].id, snapId: snaps[i % snaps.length].id }));
  const team = { leaderSlot: 0, slots };
  const low = arenaSlotDetails(idx, state, team, 500);
  const high = arenaSlotDetails(idx, state, team, 1000);
  for (const d of [...low, ...high]) {
    assert.match(d.skillText, /｜.*\d/);
    assert.doesNotMatch(d.skillText + d.snap.skillText, /undefined|NaN|\{|99999 秒/);
    if (idx.snaps.get(d.snapId).gekisouSkillIds.length) assert.ok(d.snap.effects.length);
  }
  assert.notEqual(low.find(d => d.cardId === 74).skillText, high.find(d => d.cardId === 74).skillText);
});

test('舞台換卡沿用本排假設名次與舞台屬性，原隊伍可直接還原', () => {
  const song = idx.songs.get(100001), pc = chart(song);
  const opts = { bandId: 1, mission: 3, musicType: 3, ranks: [3, 2, 4], justRate: 0.55, perfectRate: 0.97, lifeAtActivation: 800 };
  const { best } = E.optimizeGekisouTeam(idx, state, song, pc, opts);
  const backup = structuredClone(best);
  const newCaptain = swapArenaMembers(best.team, 0, 2);
  assert.equal(newCaptain.leaderSlot, 2);
  assert.deepEqual(newCaptain.slots[2], backup.team.slots[0]);
  assert.deepEqual(newCaptain.slots[0], backup.team.slots[2]);
  assert.deepEqual(swapArenaMembers(newCaptain, 2, 0), backup.team);
  const reordered = swapArenaMembers(best.team, 0, 1);
  assert.equal(rescoreArenaTeam(idx, state, song, pc, opts, best, reordered).score.total, best.score.total);
  const next = applyCard(idx, best.team, 0, best.team.slots[2].cardId);
  assert.equal(sameLineup(next, best.team), false);
  const row = rescoreArenaTeam(idx, state, song, pc, opts, best, next);
  assert.deepEqual(row.score.ranks, [3, 2, 4]);
  assert.deepEqual(row.score.missions, [3, 3, 3]);
  assert.equal(row.power, E.computeTeamPower(idx, state, next, E.arenaSong(idx, song, opts)).total);
  const restored = applyCard(idx, next, 0, best.team.slots[0].cardId);
  assert.ok(sameLineup(restored, best.team));
  assert.deepEqual(rescoreArenaTeam(idx, state, song, pc, opts, best, restored).score, best.score);
  assert.deepEqual(best, backup);
  const other = E.ownedCardIds(idx, state).find(id => idx.cards.get(id).bandId !== opts.bandId);
  assert.throws(() => rescoreArenaTeam(idx, state, song, pc, opts, best, applyCard(idx, next, 0, other)), /同團/);
});

test('歌曲判定下兩隊獨立設定名次，挑戰隊換快照保留各區判定及名次', () => {
  const song = idx.songs.get(100080), pc = chart(song);
  const opts = { bandId: 5, useSongRules: true, ranks: [3, 2, 4], challengeRanks: [1, 3, 2] };
  const { best, challenge } = optimizeArenaRows(idx, state, song, pc, opts);
  assert.deepEqual(best.score.ranks, [3, 2, 4]);
  assert.deepEqual(best.score.rankPercents, [250, 290, 170]);
  assert.deepEqual(challenge.score.ranks, [1, 3, 2]);
  const next = applySnap(challenge.team, 2, challenge.team.slots[0].snapId);
  assert.equal(sameLineup(next, challenge.team), false);
  assert.equal(next.slots[0].snapId, challenge.team.slots[2].snapId);
  const row = rescoreArenaTeam(idx, state, song, pc, opts, challenge, next);
  assert.deepEqual(row.score.ranks, [1, 3, 2]);
  assert.deepEqual(row.score.missions, [1, 3, 2]);
  assert.deepEqual(row.score.rankPercents, [370, 250, 290]);
  const power = E.computeTeamPower(idx, state, next, song);
  assert.equal(row.power, power.total);
  assert.deepEqual(row.score, E.estimateGekisouScore(idx, state, next, pc, power, {
    ranks: opts.challengeRanks, missions: song.gekisouMissions,
  }));
  assert.equal(row.score.total, row.score.bonus + row.score.play);
  assert.throws(() => rescoreArenaTeam(idx, state, song, chart(idx.songs.get(100001)), opts, challenge, next), /譜面/);
});
