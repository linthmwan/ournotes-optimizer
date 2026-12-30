import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as E from '../src/engine/index.js';
import { compareArenaTeams } from '../src/engine/gekisou-optimize.js';
import { justRateCurve } from '../src/engine/gekisou.js';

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
  // 合成譜面的三區相接，3000 和 6000 上的判定同時落在前一區的結束與後一區的開始。
  // JUST 計數含結束、不含開始，所以前兩區各 30 顆，最後一區沒有結束那顆。正式譜面沒有相接的區間。
  assert.deepEqual(one.points, [30,30,29]);
  assert.deepEqual(ten.points, [300,300,290]);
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
  // 前 25 顆各 +1，之後每顆 +6。前兩區多算結束時間上的一顆（31 顆），第三區 30 顆。
  assert.deepEqual(high.points, [61,61,55]);
  assert.match(high.warnings[0], /激奏技能/);
  const low = estimate({ cards: { 87: { gekisouSkillLevel: 1 } } }, { missions: [1,1,1] });
  assert.deepEqual(low.points, [31,31,30]);
  assert.ok(high.total > low.total);
  const j = justRate => estimate(missing, { missions: [3,3,3], justRate });
  assert.deepEqual(j(0).points, [0,0,0]);
  assert.deepEqual(j(1).points, [30,30,29]);
  // 三區相接，3000 與 6000 上的判定同屬兩區，會各加一次，所以比值改用不含開始那組的區間得分驗證。
  j(1).sectionScores.forEach((score, k) => assert.ok(Math.abs(score / j(0).sectionScores[k] - 2.3) < 0.0001));
});

test('JUST 擴窗以 ±2ms 為基準相乘，命中率依常態誤差遞增而不超過 100%，長押中間點不會打出 JUST', () => {
  assert.equal(E.DEFAULT_JUST_RATE, 0.13);
  const curve = justRateCurve(E.DEFAULT_JUST_RATE);
  assert.ok(Math.abs(curve(1) - 0.13) < 1e-6);
  // 2026-12-23 兩場 JUST 實打：+300% 時 437 顆一般音符打出 179 顆（41%）。舊算法 30% × 4 會頂到 100%。
  assert.ok(Math.abs(curve(4) - 179 / 437) < 0.02, String(curve(4)));
  for (let w = 1; w < 12; w++) assert.ok(curve(w + 1) > curve(w) && curve(w + 1) < 1);
  assert.ok(curve(4) < 4 * curve(1), '擴窗不是等比例');
  assert.deepEqual([0, 1].map(r => justRateCurve(r)(4)), [0, 1]);
  const chart = full => E.prepareChart(idx, { musicId: song.id, difficulty: 'expert', totalJudgements: 60,
    groups: [0, 10000, 20000].flatMap(s => Array.from({ length: 20 }, (_, i) => [s + 100 * i + 50, 1, full])),
    skillTimesMs: [], feverMs: [0, 10000, 20000].map(s => [s, s + 3000]) });
  const run = full => E.estimateGekisouScore(idx, state, { slots: [{ cardId: 87, snapId: null }] }, chart(full),
    { total: 500000 }, { missions: [3,3,3], justRate: 1 });
  assert.deepEqual(run(1).points, [20,20,20]);
  assert.deepEqual(run(0).points, [0,0,0]);
});

test('COMBO 計數兩端都含、JUST 不含開始，區間得分不含開始、含結束時間上的判定，COMBO 門檻以同一時間戳為單位，連擊表跟著同一個計數', () => {
  // 三區各放同一組判定：[相對時間, 顆數]。
  const sections = (length, notes) => E.prepareChart(idx, { musicId: song.id, difficulty: 'expert',
    totalJudgements: 3 * notes.reduce((n, g) => n + g[1], 0), skillTimesMs: [], feverMs: [0, 10000, 20000].map(s => [s, s + length]),
    groups: [0, 10000, 20000].flatMap(s => notes.map(([t, n]) => [s + t, n, n])) });
  const run = (mission, chart) => E.estimateGekisouScore(idx, state, { slots: [{ cardId: 57, snapId: null }] }, chart,
    { total: 500000 }, { missions: Array(3).fill(mission), justRate: 1 });
  // 每區開頭雙押、中間一顆，最後一顆落在結束時間（1000）或剛過（1001）。
  const edge = last => sections(1000, [[0, 2], [500, 1], [last, 1]]);
  // 若葉睦［指尖回應的旋律］Lv5 在激奏 COMBO 達 1 後每顆多 4。雙押兩顆都看這組開始前的 0，各只加 1。
  assert.deepEqual(run(1, edge(1000)).points, [12,12,12]);
  assert.deepEqual(run(1, edge(1001)).points, [7,7,7]);
  // JUST 的開始那組沒有一顆算到（2026-12-23 六區都是），結束那組有算。
  assert.deepEqual(run(3, edge(1000)).points, [2,2,2]);
  assert.deepEqual(run(3, edge(1001)).points, [1,1,1]);
  // 三場實打由 BONUS 反推的整數：開始時間上的那組不進區間得分，結束時間上的那組要進。
  for (const mission of [1, 3]) {
    const without = run(mission, edge(1001)).sectionScores;
    run(mission, edge(1000)).sectionScores.forEach((score, k) => assert.ok(score > without[k] * 1.9));
    const wider = run(mission, sections(1000, [[0, 6], [500, 1], [1000, 1]])).sectionScores;
    const base = run(mission, sections(1000, [[1, 2], [500, 1], [1000, 1]])).sectionScores;
    if (mission === 3) wider.forEach((score, k) => assert.ok(score < base[k], '開始那組再多顆也不進區間得分'));
  }
  // 遊戲只有一個激奏 COMBO，連擊表查的也是這個計數。同樣七顆，開頭雙押比錯開 1 ms 少 4，
  // 之後每顆都落後 4，晚一顆達到每 10 COMBO 的加分，區間得分較低。另設計數器保住舊分數會讓兩者相等。
  const opening = head => run(1, sections(1000, [...head, ...[1, 2, 3, 4, 5].map(i => [100 * i, 1])]));
  const double = opening([[0, 2]]), split = opening([[0, 1], [1, 1]]);
  assert.deepEqual([double.points, split.points], [[27,27,27], [31,31,31]]);
  assert.ok(double.sectionScores.every((score, k) => score < split.sectionScores[k]));
  // LUCK 的量條與抽選沿用 [開始, 結束)，結束時間上的判定不進量條。每區只有幾顆時量條不會滿、pt 都是 0，
  // 比不出差別，所以改用每 20 ms 一顆的 200 顆，先確認 pt 不是 0。
  const dense = last => run(2, sections(4000, [...Array.from({ length: 200 }, (_, i) => [20 * i, 1]), [last, 1]]));
  assert.ok(dense(4000).points.every(pt => pt > 0));
  assert.deepEqual(dense(4000).points, dense(4001).points);
  // 結束那組不進抽選，但和其他挑戰一樣計入區間得分。
  dense(4000).sectionScores.forEach((score, k) => assert.ok(score > dense(4001).sectionScores[k]));
  // LUCK 的開始那組也不進區間得分。沒有抽到加分時，開始那組多幾顆不會讓得分變高。
  const lead = extra => run(2, sections(1000, [[0, 1 + extra], [500, 1], [1000, 1]])).sectionScores[0];
  assert.ok(lead(5) < lead(0));
});

// 走引擎的區間計算，避免只測到換算函式。單卡、全是一般音符，每區 30 顆、每 100 ms 一顆，都不落在邊界上。
const spaced = E.prepareChart(idx, { musicId: song.id, difficulty: 'expert', totalJudgements: 90,
  groups: [0, 10000, 20000].flatMap(s => Array.from({ length: 30 }, (_, i) => [s + 100 * i + 50, 1, 1])),
  skillTimesMs: [], feverMs: [0, 10000, 20000].map(s => [s, s + 3000]) });
const soloJust = (snapId, rank, opts = {}) => E.estimateGekisouScore(idx,
  { cards: {}, snaps: snapId ? { [snapId]: { rank } } : {}, defaults: state.defaults }, { slots: [{ cardId: 87, snapId }] }, spaced,
  { total: 500000 }, { missions: [3,3,3], ...opts });

test('引擎的 JUST 期望值用擴窗曲線、有效秒數和預設命中率', () => {
  const widen = [...idx.snaps.values()].find(s => s.gekisouSkillIds.length &&
    s.gekisouSkillIds.every(id => Object.values(idx.skills.gekisouSnap[id].levels)[0].effects.every(e => e.type === 4004)));
  const effectsAt = rank => widen.gekisouSkillIds.flatMap((id, i) =>
    idx.skills.gekisouSnap[id].levels[idx.curves.snapRank[widen.rankGroup][rank].gekisouSkillLevels[i]].effects)
    .filter(e => e.condition.every(c => c.type !== 5000 || c.negate !== c.targets.some(t => t.bandId === idx.cards.get(87).bandId)));
  const curve = justRateCurve(0.13), ranks = Object.keys(idx.curves.snapRank[widen.rankGroup]).map(Number);
  assert.ok(Math.abs(soloJust(null).points[0] - 30 * 0.13) < 1e-4, '沒傳 justRate 時用 13%');
  const seen = new Set();
  for (const rank of ranks) {
    const [e, ...more] = effectsAt(rank);
    assert.equal(more.length, 0);
    seen.add(e.seconds ?? null);
    const expected = Array.from({ length: 30 }, (_, i) => curve(100 * i + 50 < (e.seconds ?? Infinity) * 1000 ? 1 + e.value / 10000 : 1)).reduce((a, b) => a + b);
    for (const points of soloJust(widen.id, rank).points) assert.ok(Math.abs(points - expected) < 1e-6, rank + '：' + points + '，應為 ' + expected);
  }
  assert.ok(seen.size > 1, '要同時測到限時與整段有效');
});

test('打出 JUST 的那顆自己也算一層快照加分，沒打出的只看之前的 JUST 數', () => {
  // 每顆都是 JUST 時，第 k 顆的加分是 k 層；快照 41 給 MyGO!!!!! 每層 1%，上限 30%。
  const plain = soloJust(null, null, { justRate: 1 }), boosted = soloJust(41, 5, { justRate: 1 });
  const wc = k => spaced.wc.slice(30 * k, 30 * k + 30);
  // 單卡沒有演出技能時間窗，區間得分就是 Σ 音符 × 2.3 × (1＋層數)。用比值消掉綜合力和取整。
  [0, 1, 2].forEach(k => {
    const base = wc(k).reduce((a, b) => a + b), up = wc(k).reduce((s, w, i) => s + w * (i + 1) / 100, 0);
    assert.ok(Math.abs(boosted.sectionScores[k] / plain.sectionScores[k] - (1 + up / base)) < 1e-5);
  });
});

test('PERFECT 率和 JUST 率都不到 100% 時，區間得分等於逐顆期望值；轉換與累積技能會增加 JUST 數', () => {
  const p = 0.9, rate = 0.41, q = p * rate, great = idx.scoring.judgementPercent[4] / 100;
  const opts = { perfectRate: p, justRate: rate };
  const plain = soloJust(null, null, opts), boosted = soloJust(41, 5, opts);
  const layer = n => Math.min(30, Math.floor(n)) / 100;
  [0, 1, 2].forEach(k => {
    let base = 0, sum = 0;
    for (let i = 0; i < 30; i++) {
      const w = spaced.wc[30 * k + i], other = p - q + great * (1 - p), before = layer(i * q), own = layer(i * q + 1);
      base += w * (2.3 * q + other);
      sum += w * (2.3 * q * (1 + own) + other * (1 + before));
    }
    assert.ok(Math.abs(boosted.points[k] - 30 * q) < 1e-6);
    assert.ok(Math.abs(boosted.sectionScores[k] - plain.sectionScores[k] * sum / base) <= 2, k + '：' + boosted.sectionScores[k]);
    // 有 GREAT 的 COMBO 與 JUST 共用同一個基礎倍率：完全沒有 JUST 時，兩者比值就是 (2.3q＋其他) ÷ 平均判定倍率
    const none = soloJust(null, null, { perfectRate: p, justRate: 0 }).sectionScores[k];
    assert.ok(Math.abs(plain.sectionScores[k] / none - (2.3 * q + p - q + great * (1 - p)) / (p + great * (1 - p))) < 1e-5);
  });
  // PERFECT 轉 JUST：不會自己打出 JUST 時，累積夠多 PERFECT 仍會轉出整顆。
  const long = E.prepareChart(idx, { musicId: song.id, difficulty: 'expert', totalJudgements: 300,
    groups: [0, 20000, 40000].flatMap(s => Array.from({ length: 100 }, (_, i) => [s + 100 * i + 50, 1, 1])), skillTimesMs: [], feverMs: [0, 20000, 40000].map(s => [s, s + 12000]) });
  const solo = (cardId, snapId, justRate) => E.estimateGekisouScore(idx, { cards: {}, snaps: {}, defaults: state.defaults },
    { slots: [{ cardId, snapId }] }, long, { total: 500000 }, { missions: [3,3,3], justRate }).points;
  assert.ok(solo(87, 27, 0).every(n => n >= 1));
  // 累積技能：JUST 越多，每顆增加的挑戰數越多，所以 100 顆會超過 100。
  assert.ok(solo(83, null, 1).every(n => n > 100));
});
