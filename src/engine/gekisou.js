// 激奏舞台（多人「激奏演出」）的預估分數。只支援 COMBO 類型的激奏區間；JUST／LUCK 區間只算名次加成、
// 不算區間內效果（回報為未支援）。
//
// 狀態：**實驗性，未通過驗收**。用使用者實打 3 場（validation/2026-11-28-gekisou*.json，都是 COMBO、三區第 1 名）回測，
//   區間外分數吻合，但區間內得分高估 4～7%（見 docs/mvp-assumptions.md G3）。介面沒有使用這個函式。
//   機制參考 empty-sekai/ournotes-deck 的 gekisou 原始碼（MIT OR Apache-2.0，D10），自己重寫。
//
// 區間內每個判定（非 MISS／BAD）：
//   激奏 COMBO += floor(1 + 生效中的「激奏COMBO獲得量 UP」合計)        （卡片激奏技能 12000）
//   激奏連擊係數 gk = 1 + min(連擊表類型 1 的累計值, 1)                  （用加這個判定之前的激奏 COMBO）
//   快照激奏支援 2001：每 N 次激奏 COMBO 分數 v% UP（上限 max），加在技能加成上（和演出技能相加）
//   判定得分 = 基礎分 × 音符倍率 × 判定倍率 × gk × (1 + 一般連擊) × (1 + 演出技能 + 快照激奏加成)
// 激奏BONUS = Σ floor(區間得分 × 名次% / 100)；區間得分 = 區間內所有判定得分的總和。
// 演出技能順序隨機：與一般演出相同，回傳 5 種輪轉的平均（= 120 種的平均），可另外要 120 種的範圍。

import { resolveCard, resolveSnap } from './state.js';
import { evalCondition } from './skills.js';
import { estimateScoreForOrder, SKILL_ORDERS } from './score.js';

const R = 10000;
const COMBO = 1;

export function missionPattern(m) {
  if (!m || m.some((x) => !x)) return 0;
  if (m[0] === m[1]) return m[0] === m[2] ? 1 : 3;
  if (m[1] !== m[2] && m[0] !== m[2]) return 2;
  return 3;
}

function cumulativeTable(rows, combo) {
  let acc = 0;
  for (const [need, f] of rows) {
    if (need > combo) break;
    acc = Math.fround(acc + f);
  }
  return acc;
}

const missionOf = (trig) => trig.flatMap((c) => c.targets ?? []).find((t) => t.gekisouMissionType)?.gekisouMissionType;

/** 隊伍在 COMBO 區間的激奏效果：卡片的激奏 COMBO 獲得量、快照的分數 UP。 */
export function gekisouEffects(idx, state, team, opts = {}) {
  const gains = []; // { value, seconds|null }
  const ups = []; // { per, every, max }
  const unsupported = [];
  const life = opts.lifeAtActivation ?? 1000;
  for (const s of team.slots) {
    if (!s.cardId) continue;
    const rc = resolveCard(idx, state, s.cardId);
    const member = rc.card;
    const sk = idx.skills.gekisou[member.gekisouSkillId];
    for (const e of sk?.levels[rc.gekisouSkillLevel]?.effects ?? []) {
      const trig = e.trigger?.condition ?? [];
      const mission = missionOf(trig);
      if (mission && mission !== COMBO) continue;
      if (e.type === 12000) {
        // 觸發條件：7010（激奏開始）、7005（激奏 COMBO 持續中）、2001（LIFE）
        const ok = trig.every((c) => (c.type === 2001 ? (c.negate ? life < c.values[0] : life >= c.values[0]) : true));
        if (ok) gains.push({ value: e.value, seconds: e.seconds ?? null });
      } else if (e.type !== 13002) unsupported.push(`激奏技能效果 ${e.type}`);
    }
    if (!s.snapId) continue;
    const rs = resolveSnap(idx, state, s.snapId);
    const lvl = idx.curves.snapRank[rs.snap.rankGroup]?.[rs.rank]?.gekisouSkillLevels ?? [];
    rs.snap.gekisouSkillIds.forEach((id, j) => {
      const sk2 = idx.skills.gekisouSnap[id];
      for (const e of sk2?.levels[lvl[j] ?? 1]?.effects ?? []) {
        const mission = missionOf(e.trigger?.condition ?? []);
        if (mission && mission !== COMBO) continue;
        if (evalCondition(e.condition, { member, lifeAtActivation: life }) !== true) continue;
        if (e.type === 2001 && e.cumulative?.type === 7001) ups.push({ per: e.value, every: e.cumulative.values[0], max: e.maxValue ?? Infinity, cardId: s.cardId });
        else if (e.type !== 12004) unsupported.push(`快照激奏支援效果 ${e.type}`); // 12004：MISS 不重置激奏 COMBO，全連時無影響
      }
    });
  }
  return { gains, ups, unsupported };
}

/**
 * @param opts { ranks?: [名次,名次,名次]（預設全部第 1）, missions?: [m1,m2,m3]（1 COMBO／2 LUCK／3 JUST；預設用樂曲資料）,
 *   perfectRate?, lifeAtActivation?, orderRange?: boolean }
 */
export function estimateGekisouScore(idx, state, team, pc, power, opts = {}) {
  const song = idx.songs?.get(pc.musicId);
  const missions = opts.missions ?? song?.gekisouMissions ?? [COMBO, COMBO, COMBO];
  const ranks = opts.ranks ?? [1, 1, 1];
  const rankTable = idx.scoring.gekisouRankBonus?.[missionPattern(missions)] ?? [];
  const comboTable = idx.scoring.combo['1'] ?? [];
  const p = Math.max(0, Math.min(1, opts.perfectRate ?? 1));
  const greatPct = (idx.scoring.judgementPercent['4'] ?? 80) / 100;
  const eff = gekisouEffects(idx, state, team, opts);
  const unsupported = [...eff.unsupported];
  missions.forEach((m, i) => {
    if (m !== COMBO) unsupported.push(`第 ${i + 1} 個激奏區間不是 COMBO 類型（${m}），區間內效果未計算`);
  });

  // 每個判定的激奏係數（與技能順序無關）：gk_i 與快照加成 su_i
  const sectionOf = new Int8Array(pc.n).fill(-1);
  const gk = new Float64Array(pc.n).fill(1);
  const su = new Float64Array(pc.n);
  pc.feverMs.forEach(([a, b], k) => {
    let G = 0;
    for (let i = 0; i < pc.n; i++) {
      const t = pc.t[i];
      if (t < a || t >= b) continue;
      sectionOf[i] = k;
      if (missions[k] !== COMBO) continue;
      gk[i] = 1 + Math.min(cumulativeTable(comboTable, G), 1);
      su[i] = eff.ups.reduce((s, u) => s + Math.min(u.per * Math.floor(G / u.every), u.max), 0) / R;
      const bonus = eff.gains.reduce((s, g) => s + (g.seconds === null || t < a + g.seconds * 1000 ? g.value : 0), 0);
      G += Math.floor(1 + bonus);
    }
  });

  const runOrder = (order) => {
    const normal = estimateScoreForOrder(idx, state, team, pc, power, opts, order);
    const base = normal.perJudgementBase;
    const all = new Float64Array(pc.n);
    const perf = new Float64Array(pc.n);
    for (const w of normal.windows) {
      if (!w.cardId) continue;
      for (let i = 0; i < pc.n; i++) {
        if (pc.t[i] >= w.startMs && pc.t[i] < w.endMs) {
          all[i] += (w.rateAll ?? 0) / R;
          perf[i] += (w.ratePerfect ?? 0) / R;
        }
      }
    }
    const sec = [0, 0, 0];
    let extra = 0;
    for (let i = 0; i < pc.n; i++) {
      const k = sectionOf[i];
      if (k < 0) continue;
      const exp = (u) => p * (u + perf[i]) + (1 - p) * greatPct * u;
      const plain = exp(1 + all[i]);
      const boosted = gk[i] * exp(1 + all[i] + su[i]);
      const v = base * pc.wc[i];
      extra += v * (boosted - plain);
      sec[k] += v * boosted;
    }
    const bonus = sec.reduce((s, x, k) => s + Math.floor((x * (rankTable[k]?.[(ranks[k] ?? 1) - 1] ?? 0)) / 100), 0);
    const play = normal.rawTotal + extra;
    return { total: play + bonus, play, bonus, sectionScores: sec, normal: normal.rawTotal };
  };

  const runs = SKILL_ORDERS.cyclic.map(runOrder);
  const avg = (f) => runs.reduce((s, r) => s + f(r), 0) / runs.length;
  const out = {
    total: Math.round(avg((r) => r.total)),
    play: Math.round(avg((r) => r.play)),
    bonus: Math.round(avg((r) => r.bonus)),
    sectionScores: [0, 1, 2].map((k) => Math.round(avg((r) => r.sectionScores[k]))),
    normalScore: Math.round(avg((r) => r.normal)),
    ranks,
    missions,
    rankPercents: [0, 1, 2].map((k) => rankTable[k]?.[(ranks[k] ?? 1) - 1] ?? 0),
    effects: eff,
    unsupported: [...new Set(unsupported)],
  };
  if (opts.orderRange) {
    const allRuns = SKILL_ORDERS.all.map(runOrder);
    const rng = (f) => ({ min: Math.round(Math.min(...allRuns.map(f))), max: Math.round(Math.max(...allRuns.map(f))) });
    out.range = { total: rng((r) => r.total), play: rng((r) => r.play), section: rng((r) => r.sectionScores.reduce((a, b) => a + b, 0)) };
  }
  return out;
}
