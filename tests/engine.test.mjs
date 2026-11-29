// 執行：node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../src/engine/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const game = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/game.json'), 'utf8'));
const idx = E.createIndex(game);
const loadChart = (song, diff) => JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data', song.charts[diff].file), 'utf8'));

/** 全部 1 級、覺醒 1、突破 1 的狀態 */
function lowState(ids) {
  const s = E.emptyState();
  for (const id of ids) s.cards[id] = { level: 1, awake: 1, rank: 1, liveSkillLevel: 1 };
  return s;
}
function teamOf(bySlot, snaps = {}) {
  const t = E.emptyTeam();
  for (const [slot, id] of Object.entries(bySlot)) t.slots[slot].cardId = id;
  for (const [slot, id] of Object.entries(snaps)) t.slots[slot].snapId = id;
  return t;
}

// ---------------- 綜合力：手算案例 ----------------
// 卡 1（燈，MyGO，紫苑）、卡 2（愛音，MyGO，緋紅）、卡 3（樂奈，MyGO，紺碧），全部 Lv1／覺醒 1／突破 1。
// Lv1 倍率 40.86%；卡 1 的隊長技能 4 Lv1 = MyGO 成員表演 +12%。
test('綜合力手算：3 張卡，隊長技能表演 +12%', () => {
  const state = lowState([1, 2, 3]);
  const r = E.computeTeamPower(idx, state, teamOf({ 2: 1, 0: 2, 1: 3 }), null);
  const by = Object.fromEntries(r.members.map((m) => [m.cardId, m]));
  // 卡 1：floor(10156×0.4086)=4149, floor(7442×0.4086)=3040, floor(7179×0.4086)=2933；表演 floor(4149×1.12)=4646
  assert.deepEqual(by[1].cardStats, [4149, 3040, 2933]);
  assert.deepEqual(by[1].final, [4646, 3040, 2933]);
  // 卡 2：3158, 2854, 4110；表演 floor(3158×1.12)=3536
  assert.deepEqual(by[2].final, [3536, 2854, 4110]);
  // 卡 3：3461, 3363, 3298；表演 floor(3461×1.12)=3876
  assert.deepEqual(by[3].final, [3876, 3363, 3298]);
  assert.equal(r.total, 10619 + 10500 + 10537);
  assert.deepEqual(r.unsupported, []);
});

test('綜合力手算：快照是百分比、屬性連結 5%＋突破表，各項各自取整後相加', () => {
  const state = lowState([1, 2, 3]);
  state.snaps[1] = { level: 1, rank: 1 };
  const r = E.computeTeamPower(idx, state, teamOf({ 2: 1, 0: 2, 1: 3 }, { 2: 1 }), null);
  const m = r.members.find((x) => x.cardId === 1);
  // 快照 1 Lv1 的百分比：floor(600×0.4086)=245（2.45%）、204（2.04%）、163（1.63%）
  // 快照加的量：floor(4149×2.45%)=101、floor(3040×2.04%)=62、floor(2933×1.63%)=47
  assert.deepEqual(m.snapStats, [101, 62, 47]);
  // 同屬性（紫苑）→ 屬性連結 5%＋突破 1 的 0%：207、152、146；隊長表演 12%：497
  assert.deepEqual(m.final, [4149 + 101 + 207 + 497, 3040 + 62 + 152, 2933 + 47 + 146]);
});

test('綜合力手算：覺醒（rank）2 的數值 +2.5%、樂曲屬性 10%、拿手樂曲 10%（基礎 5% + 覺醒表 5%）', () => {
  const state = lowState([1, 2, 3]);
  state.cards[2].rank = 2;
  const song = idx.songs.get(100001); // musicType 1（緋紅）、tag [1]
  const r = E.computeTeamPower(idx, state, teamOf({ 2: 1, 0: 2, 1: 3 }), song);
  const m = r.members.find((x) => x.cardId === 2);
  // 詳情頁：3158+floor(7731×2.5%)=3351、2854+174=3028、4110+251=4361
  assert.deepEqual(m.cardStats, [3351, 3028, 4361]);
  // 表演：+402（隊長 12%）+335+335；技巧：+302+302；形象：+436+436
  assert.deepEqual(m.final, [3351 + 402 + 335 + 335, 3028 + 302 + 302, 4361 + 436 + 436]);
});

test('隊長技能 1501：每有一名非琉金成員，全員技巧 +24%（最多 2 人）', () => {
  const leader = game.cards.find((c) => c.leaderSkillId === 61);
  assert.ok(leader, '找不到使用隊長技能 61 的卡');
  const yellow = game.cards.filter((c) => c.type === 4 && c.characterId !== leader.characterId);
  const others = game.cards.filter((c) => c.type !== 4 && c.characterId !== leader.characterId);
  const pick = (list, n, used) => {
    const out = [];
    for (const c of list) if (out.length < n && !used.has(c.characterId)) (out.push(c.id), used.add(c.characterId));
    return out;
  };
  const techRate = (memberIds) => {
    const state = E.emptyState();
    const t = teamOf({ 2: leader.id, ...Object.fromEntries(memberIds.map((id, i) => [[0, 1, 3, 4][i], id])) });
    const r = E.computeTeamPower(idx, state, t, null);
    return r.members.find((m) => m.cardId === leader.id).bonuses.filter((b) => b.key === 'leader').reduce((s, b) => s + b.rate[1], 0);
  };
  const usedA = new Set([leader.characterId]);
  const allYellow = pick(yellow, 4, usedA);
  const usedB = new Set([leader.characterId]);
  const oneOther = [...pick(others, 1, usedB), ...pick(yellow, 3, usedB)];
  const usedC = new Set([leader.characterId]);
  const fourOther = pick(others, 4, usedC);
  // 隊長本身的屬性也算在組成裡（隊長技能 61 的隊長若不是琉金，自己就算 1 人）
  const self = leader.type !== 4 ? 1 : 0;
  const n = (k) => Math.min(2, k);
  assert.equal(techRate(oneOther) - techRate(allYellow), 2400 * (n(self + 1) - n(self)));
  assert.equal(techRate(fourOther) - techRate(allYellow), 2400 * (2 - n(self)));
});

test('帳號層級加成：樂團道具、角色等級', () => {
  const state = lowState([2]);
  state.account.bandItemLevels[101] = 3; // MyGO 道具 Lv3 = 30（0.3%）
  state.account.characterRanks[2] = 5; // 角色等級 5 = 20（0.2%）
  const r = E.computeTeamPower(idx, state, teamOf({ 2: 2 }), null);
  const m = r.members[0];
  const rateOf = (key) => m.bonuses.find((b) => b.key === key)?.rate[0] ?? 0;
  assert.equal(rateOf('bandItem'), 30); // 萬分比 30 = 0.3%（實測：每級 0.1%）
  assert.equal(m.flat.characterRankBonus, 20); // 固定數值：(5−1)×5（實測）
  assert.equal(m.base[0], m.cardStats[0] + 20 + m.flat.totalRankBonus);
});

// ---------------- 分數 ----------------
test('分數手算：20 個判定、無技能，連擊表 10 combo +1%', () => {
  const state = lowState([1, 2, 3]);
  const team = teamOf({ 2: 1, 0: 2, 1: 3 });
  const power = E.computeTeamPower(idx, state, team, null);
  assert.equal(power.total, 31656);
  const chart = { musicId: 0, difficulty: 'test', totalJudgements: 20, groups: Array.from({ length: 20 }, (_, i) => [i * 1000, 1, 1]), skillTimesMs: [999000, 999100, 999200, 999300, 999400], durationMs: 19000 };
  const pc = E.prepareChart(idx, chart);
  const s = E.estimateScore(idx, state, team, pc, power);
  // 基礎分 = 31656×3/20 = 4748.4；連擊加成用「這個判定之前」的 COMBO 數查表（影片驗證，D18）：
  // 第 11～20 個（之前有 10～19 個）+1% → Σ(1+cb) = 20.10
  assert.equal(s.total, Math.round(4748.4 * 20.1));
  assert.equal(s.parts.skills, 0);
});

test('分數：10% 音符（第三欄以外）只算 10%，分母是換算音符數 ceil(Σ倍率%/100)', () => {
  const state = lowState([1]);
  const team = teamOf({ 2: 1 });
  const power = E.computeTeamPower(idx, state, team, null);
  const chart = { totalJudgements: 5, groups: [[0, 5, 2]], skillTimesMs: [999000], durationMs: 0 };
  const s = E.estimateScore(idx, state, team, E.prepareChart(idx, chart), power);
  // 換算音符數 = ceil((2×100 + 3×10) / 100) = 3（不是總判定數 5）
  assert.equal(s.total, Math.round(((power.total * 3) / 3) * (2 + 3 * 0.1)));
});

function liveTest(cardPredicate) {
  return game.cards.find((c) => cardPredicate(idx.skills.live[c.liveSkillId]));
}
function singleSkillScore(cardId, opts = {}, snapId = null, stateMod) {
  const state = E.emptyState();
  if (stateMod) stateMod(state);
  const team = teamOf({ 0: cardId }, snapId ? { 0: snapId } : {});
  team.leaderSlot = 0;
  // 合成譜面：0～20 秒每 100ms 一個判定，技能在 1 秒時發動
  const groups = Array.from({ length: 200 }, (_, i) => [i * 100, 1, 1]);
  const chart = { totalJudgements: 200, groups, skillTimesMs: [1000, 999000, 999001, 999002, 999003], durationMs: 20000 };
  const pc = E.prepareChart(idx, chart);
  const power = E.computeTeamPower(idx, state, team, null);
  return E.estimateScore(idx, state, team, pc, power, opts);
}

test('Live 技能 2000（分數 UP）：5 秒窗內每個判定加 value/100 %', () => {
  const card = liveTest((s) => s.levels[5].effects.length === 1 && s.levels[5].effects[0].type === 2000);
  const s = singleSkillScore(card.id);
  const w = s.windows[0];
  assert.equal(w.judgements, 50);
  assert.equal(w.rateAll, idx.skills.live[card.liveSkillId].levels[5].effects[0].value);
  assert.ok(w.extra > 0);
  assert.deepEqual(s.unsupported, []);
});

test('Live 技能 2004（PERFECT 以上 UP）：PERFECT 率 < 100% 時比 2000 吃虧', () => {
  const card = liveTest((s) => s.levels[5].effects.length === 1 && s.levels[5].effects[0].type === 2004);
  const full = singleSkillScore(card.id, { perfectRate: 1 }).windows[0];
  const half = singleSkillScore(card.id, { perfectRate: 0.5 }).windows[0];
  assert.equal(full.ratePerfect, idx.skills.live[card.liveSkillId].levels[5].effects[0].value);
  assert.ok(half.liveGain < full.liveGain * 0.6);
});

test('Live 技能條件 2001（發動時 LIFE ≥ 700）：依 LIFE 假設選不同的值', () => {
  const card = liveTest((s) => s.levels[5].effects.some((e) => e.condition?.some((c) => c.type === 2001)));
  const high = singleSkillScore(card.id, { lifeAtActivation: 1000 }).windows[0];
  const low = singleSkillScore(card.id, { lifeAtActivation: 100 }).windows[0];
  assert.ok(high.rateAll > low.rateAll);
});

test('Live 技能解除條件 1020（出現 GOOD 以下前加成）', () => {
  const card = liveTest((s) => s.levels[5].effects.some((e) => e.release));
  const keep = singleSkillScore(card.id).windows[0];
  const broken = singleSkillScore(card.id, { goodOrWorseOccurs: true }).windows[0];
  assert.ok(keep.ratePerfect > broken.ratePerfect);
});

const snapWith = (type) => game.snaps.find((s) => s.skillIds.some((id) => idx.skills.snap[id]?.levels[5]?.effects.some((e) => e.type === type)));

test('Snap 15000：延長演出技能時間（若為指定樂團成員則用強化值）', () => {
  const snap = snapWith(15000);
  const card = game.cards.find((c) => c.liveSkillId === 1);
  const s = singleSkillScore(card.id, {}, snap.id);
  assert.ok(s.windows[0].extendSec > 0);
  assert.equal(s.windows[0].durationSec, 5 + s.windows[0].extendSec);
  assert.equal(s.windows[0].judgements, Math.round(s.windows[0].durationSec * 10));
});

test('Snap 2001：每 N 次 PERFECT 分數 UP，有上限', () => {
  const snap = snapWith(2001);
  const card = game.cards.find((c) => c.liveSkillId === 1);
  const s = singleSkillScore(card.id, {}, snap.id);
  assert.ok(s.windows[0].snapCumulativeGain > 0);
});

test('Snap 12006：GREAT 轉 PERFECT，只有 PERFECT 率 < 100% 才有效果', () => {
  const snap = snapWith(12006);
  const card = game.cards.find((c) => c.liveSkillId === 1);
  assert.equal(singleSkillScore(card.id, { perfectRate: 1 }, snap.id).windows[0].convertGain, 0);
  assert.ok(singleSkillScore(card.id, { perfectRate: 0.8 }, snap.id).windows[0].convertGain > 0);
});

test('Snap 3001／3003：LIFE 類效果不影響分數，但會被列出', () => {
  const snap = snapWith(3001);
  const card = game.cards.find((c) => c.liveSkillId === 1);
  const s = singleSkillScore(card.id, {}, snap.id);
  assert.ok(s.windows[0].snapNoScoreEffects.length > 0);
  assert.deepEqual(s.unsupported, []);
});

test('所有卡片的隊長技能與 Live 技能、所有 Snap 的一般技能都已支援', () => {
  const state = E.emptyState();
  const song = idx.songs.get(100001);
  const pc = E.prepareChart(idx, loadChart(song, 'expert'));
  const unsupported = new Set();
  for (const c of game.cards) {
    const team = teamOf({ 2: c.id, 0: game.cards.find((x) => x.characterId !== c.characterId).id }, { 2: game.snaps[c.id % game.snaps.length].id });
    const r = E.evaluateTeam(idx, state, team, song, pc);
    r.power.unsupported.forEach((u) => unsupported.add(u));
    r.score.unsupported.forEach((u) => unsupported.add(u));
  }
  for (const s of game.snaps) {
    const team = teamOf({ 2: game.cards[0].id }, { 2: s.id });
    const r = E.evaluateTeam(idx, state, team, song, pc);
    r.score.unsupported.forEach((u) => unsupported.add(u));
  }
  assert.deepEqual([...unsupported], []);
});

// ---------------- 最佳化 ----------------
test('最佳化：10 張卡的小卡池，結果與暴力窮舉一致（不含 Snap）', () => {
  const state = E.emptyState();
  const song = idx.songs.get(100001);
  const pc = E.prepareChart(idx, loadChart(song, 'expert'));
  // 挑 10 張不同角色、不同樂團混合的卡
  const pool = [];
  const used = new Set();
  for (const c of [...game.cards].reverse()) if (!used.has(c.characterId) && pool.length < 10) (pool.push(c.id), used.add(c.characterId));
  pool.push(game.cards.find((c) => c.characterId === idx.cards.get(pool[0]).characterId && c.id !== pool[0]).id); // 加一張重複角色，測試不可同時上場
  const opt = E.optimizeTeam(idx, state, song, pc, { cardIds: pool, useSnaps: false });

  let best = -Infinity;
  const combos = (arr, k, start = 0, cur = [], out = []) => {
    if (cur.length === k) return out.push(cur.slice()), out;
    for (let i = start; i < arr.length; i++) (cur.push(arr[i]), combos(arr, k, i + 1, cur, out), cur.pop());
    return out;
  };
  const perms = (a) => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p])));
  for (const five of combos(pool, 5)) {
    if (new Set(five.map((id) => idx.cards.get(id).characterId)).size < 5) continue;
    for (const leader of five) {
      const rest = five.filter((x) => x !== leader);
      for (const p of perms(rest)) {
        const team = teamOf({ 2: leader, 0: p[0], 1: p[1], 3: p[2], 4: p[3] });
        const v = E.evaluateTeam(idx, state, team, song, pc).score.total;
        if (v > best) best = v;
      }
    }
  }
  assert.equal(opt.score.total, best);
});

test('最佳化：鎖定的卡一定在結果裡', () => {
  const state = E.emptyState();
  const song = idx.songs.get(100001);
  const pc = E.prepareChart(idx, loadChart(song, 'expert'));
  const lock = game.cards[0].id;
  const r = E.optimizeTeam(idx, state, song, pc, { lockedCardIds: [lock], useSnaps: false });
  assert.ok(r.team.slots.some((s) => s.cardId === lock));
  assert.equal(new Set(r.team.slots.map((s) => idx.cards.get(s.cardId).characterId)).size, 5);
});

test('譜面的技能時間點一律由小到大（Abracadabra 的原始事件是倒序）', () => {
  const c = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/charts/100107/expert.json'), 'utf8'));
  assert.deepEqual(c.skillTimesMs, [...c.skillTimesMs].sort((a, b) => a - b));
});
