import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as E from '../src/engine/index.js';
import { compareArenaTeams } from '../src/engine/gekisou-optimize.js';

const read = name => JSON.parse(fs.readFileSync(new URL('../web/' + name, import.meta.url), 'utf8'));
const idx = E.createIndex(read('data/game.json'));
import { arenaFixture } from './arena-fixture.mjs';
const state = arenaFixture(idx);
const song = idx.songs.get(100001);
const when = E.gameTimeMs('2026/12/20 12:00:00');
const pc = E.prepareChart(idx, read('data/' + song.charts.expert.file));

test('JUST 分數快照逐顆累加，角色使挑戰數變十倍也不會一次疊十層', () => {
  const chart = E.prepareChart(idx, { musicId: song.id, difficulty: 'expert', totalJudgements: 90,
    groups: Array.from({ length: 90 }, (_, i) => [100 * i, 1, 1]), skillTimesMs: [], feverMs: [[0,3000],[3000,6000],[6000,9000]] });
  const simulate = (ids, snapId) => E.estimateGekisouScore(idx, state,
    { slots: ids.map((cardId, i) => ({ cardId, snapId: i ? null : snapId })) }, chart, { total: 500000 },
    { missions: [3,3,3], perfectRate: 1, justRate: 1, lifeAtActivation: 1000 });
  const one = simulate([87], 41), ten = simulate([87, 51, 55, 3], 41);
  assert.deepEqual(one.points, [30,30,30]);
  assert.deepEqual(ten.points, [300,300,300]);
  assert.deepEqual(ten.sectionScores, one.sectionScores);
  assert.ok(ten.play > simulate([87, 51, 55, 3], null).play);
});

test('舞台套用當期樂團規則，台灣時間切題與換屬性，空窗不借用一般歌曲設定', () => {
  const at = s => E.arenaRuleAt(idx, 1, E.gameTimeMs('2026/12/' + s));
  assert.equal(at('19 13:59:59').musicType, 2);
  assert.equal(at('19 14:00:00').musicType, 3);
  assert.equal(at('20 02:59:59').missions[0], 2);
  assert.equal(at('20 03:00:00').missions[0], 3);
  assert.equal(at('28 14:00:00'), null);
  assert.deepEqual([1,2,3,4,5].map(id => E.arenaRuleAt(idx, id, when).missions[0]), [3,2,1,3,2]);
  const stage = E.arenaSong(idx, song, { when });
  assert.equal(stage.musicType, 3);
  assert.deepEqual(stage.gekisouMissions, [3,3,3]);
  assert.deepEqual(song.gekisouMissions, [1,1,1]);
  assert.throws(() => E.arenaSong(idx, song, { when: 0 }), /排程/);
  assert.throws(() => E.arenaSong(idx, song, { when, bandId: 2 }), /樂團/);
  assert.deepEqual(E.arenaSong(idx, song, { when: 0, mission: 2, musicType: 5 }).gekisouMissions, [2,2,2]);
});

test('這首歌的判定逐曲帶入屬性與三區順序，保留同團限制及原本舞台排程', () => {
  const opts = { useSongRules: true, when, mission: 3, musicType: 3, ranks: [1, 2, 3] };
  const original = E.arenaSong(idx, song, opts);
  assert.equal(original.musicType, 1);
  assert.deepEqual(original.gekisouMissions, [1, 1, 1]);
  const mixed = idx.songs.get(100080);
  const chart = E.prepareChart(idx, read('data/' + mixed.charts.expert.file));
  const result = E.optimizeGekisouTeam(idx, state, mixed, chart, opts);
  assert.equal(result.musicType, 5);
  for (const row of [result.best, result.challenge]) {
    assert.deepEqual(row.score.missions, [1, 3, 2]);
    assert.deepEqual(row.score.rankPercents, [370, 290, 250]);
    assert.ok(row.team.slots.every(s => idx.cards.get(s.cardId).bandId === 5));
    assert.equal(row.power, E.computeTeamPower(idx, state, row.team, mixed).total);
  }
  assert.deepEqual(E.arenaSong(idx, song, { when }).gekisouMissions, [3, 3, 3]);
  assert.equal(E.arenaSong(idx, mixed, { useSongRules: true, when: 0 }).musicType, 5);
  assert.throws(() => E.arenaSong(idx, { ...mixed, gekisouMissions: [] }, opts), /三區判定/);
});

for (const mission of [1, 2, 3]) test('舞台 ' + E.MISSION_NAMES[mission] + ' 只用本團角色，快照可跨團，名次和挑戰獨立', () => {
  const opts = { mission, when, locks: [{ cardId: 51, snapId: 56 }] };
  const r = E.optimizeGekisouTeam(idx, state, song, pc, opts);
  assert.ok(r.best.score.total >= r.normal.score.total && r.best.score.total >= r.challenge.score.total);
  assert.ok(r.challenge.metric >= r.best.metric);
  const stage = E.arenaSong(idx, song, opts);
  for (const { team, score, power } of [r.best, r.normal, r.challenge]) {
    const cards = team.slots.map(s => idx.cards.get(s.cardId));
    assert.equal(new Set(cards.map(c => c.characterId)).size, 5);
    assert.ok(cards.every(c => c.bandId === 1 && state.cards[c.id].owned));
    assert.equal(team.leaderSlot, 2);
    assert.equal(team.slots.find(s => s.cardId === 51).snapId, 56);
    assert.equal(new Set(team.slots.map(s => s.snapId)).size, 5);
    assert.ok(team.slots.every(s => state.snaps[s.snapId].owned));
    assert.equal(power, E.computeTeamPower(idx, state, team, stage).total);
    assert.deepEqual(score.unsupported, []);
    assert.deepEqual(score.missions, [mission, mission, mission]);
    assert.ok(score.points.every(v => v > 0));
    assert.equal(score.total, score.play + score.bonus);
    assert.equal(score.normalScore, E.estimateScore(idx, state, team, pc, { total: power }).total);
  }
  const { team, score, power } = r.best;
  const other = E.estimateGekisouScore(idx, state, team, pc, { total: power },
    { missions: stage.gekisouMissions, ranks: [2,3,5], orderRange: true });
  assert.deepEqual(other.rankPercents, [190,160,100]);
  assert.deepEqual(other.points, score.points);
  assert.equal(other.play, score.play);
  assert.ok(other.total < score.total);
  assert.ok(other.range.total.min <= other.total && other.range.total.max >= other.total);
});

test('同團通用隊逐曲重算，保留較高的單曲分數，拒絕跨團比較', () => {
  const opts = { when, mission: 1, ranks: [1, 2, 3], perfectRate: 0.97 };
  const rows = [song, idx.songs.get(100002)].map(s => {
    const chart = E.prepareChart(idx, read('data/' + s.charts.expert.file));
    const r = E.optimizeGekisouTeam(idx, state, s, chart, opts);
    return { ...r, pc: chart, song: E.arenaSong(idx, s, opts), before: r.best.score.total };
  });
  const { stable } = compareArenaTeams(idx, state, rows, opts);
  assert.equal(stable.sum, [...stable.bySong.values()].reduce((n, row) => n + row.score.total, 0));
  for (const r of rows) {
    assert.ok(r.best.score.total >= r.before);
    const entry = stable.bySong.get(r.song.id);
    assert.deepEqual(entry.score.ranks, opts.ranks);
    assert.ok(r.best.score.total >= entry.score.total);
  }
  rows[1].bandId = 2;
  assert.throws(() => compareArenaTeams(idx, state, rows, opts), /同團/);
});

test('無同團五人或鎖到別團時拒絕混編', () => {
  assert.throws(() => E.optimizeGekisouTeam(idx, state, song, pc, { when, locks: [{ cardId: 58 }] }), /鎖定/);
  const empty = E.emptyState();
  empty.defaults.cardsOwned = false;
  assert.throws(() => E.optimizeGekisouTeam(idx, empty, song, pc, { when }), /不足/);
});

test('每區重置 COMBO，爽世達門檻後才生效，缺等級警示，JUST 率影響判定與分數', () => {
  const chart = E.prepareChart(idx, { musicId: song.id, difficulty: 'expert', totalJudgements: 90,
    groups: Array.from({ length: 90 }, (_, i) => [100 * i, 1, 1]), skillTimesMs: [], feverMs: [[0,3000],[3000,6000],[6000,9000]] });
  const team = { slots: [{ cardId: 87, snapId: null }] };
  const estimate = (s, opts) => E.estimateGekisouScore(idx, s, team, chart, { total: 500000 }, opts);
  // 明確模擬未讀到技能的卡。OtoNote 會帶入本人實際等級，不能假設預設帳號缺值。
  const missing = { cards: { 87: {} } };
  const high = estimate(missing, { missions: [1,1,1] });
  assert.deepEqual(high.points, [55,55,55]);
  assert.match(high.warnings[0], /激奏技能/);
  const low = estimate({ cards: { 87: { gekisouSkillLevel: 1 } } }, { missions: [1,1,1] });
  assert.deepEqual(low.points, [30,30,30]);
  assert.ok(high.total > low.total);
  const j = justRate => estimate(missing, { missions: [3,3,3], justRate });
  assert.deepEqual(j(0).points, [0,0,0]);
  assert.deepEqual(j(1).points, [30,30,30]);
  assert.ok(Math.abs(j(1).play / j(0).play - 2.3) < 0.00001);
});
