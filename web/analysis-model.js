// 分析區的資料（技能時間軸、為什麼是這隊）。不碰 DOM；測試：tests/analysis-model.test.mjs。
import * as E from '../src/engine/index.js?v=20261229-1';
import { estimateScore, estimateScoreForOrder, SKILL_ORDERS } from '../src/engine/score.js?v=20261229-1';

/**
 * 技能時間軸。演出技能的發動順序有 120 種（等機率），每個成員在 5 個發動時間點各有 1/5 機率。
 * @returns {
 *   durationMs, skillTimesMs, density: 每秒判定數[],
 *   lanes: [{ slot, cardId, type, name, skillText, expected: 期望貢獻, windows: [k] → { k, startMs, baseEndMs, endMs, extendSec, judgements, extra, ratePct } }],
 *   orders: { best: { order, total }, worst: { order, total } }  // order[k]＝第 k 個時間點由第幾格發動
 * }
 */
export function timelineData(idx, state, team, pc, power, opts = {}) {
  const last = pc.n ? pc.t[pc.n - 1] : 0;
  const durationMs = Math.max(pc.durationMs ?? 0, last + 1000);
  const density = new Array(Math.ceil(durationMs / 1000)).fill(0);
  for (let i = 0; i < pc.n; i++) density[Math.floor(pc.t[i] / 1000)]++;
  const lanes = team.slots.map((s, slot) => {
    if (s.cardId == null) return { slot, cardId: null, windows: [] };
    const c = idx.cards.get(s.cardId);
    const rc = E.resolveCard(idx, state, c.id);
    return {
      slot,
      cardId: c.id,
      type: c.type,
      name: `${(idx.characters.get(c.characterId)?.name ?? '').replace(/^.*\/\s*/, '')}［${c.title}］`,
      skillText: (idx.skills.live[c.liveSkillId]?.levels?.[rc.liveSkillLevel]?.text ?? '').replace(/\s+/g, ''),
      windows: [],
    };
  });
  for (const order of SKILL_ORDERS.cyclic) {
    const r = estimateScoreForOrder(idx, state, team, pc, power, opts, order);
    for (const w of r.windows) {
      if (!w.cardId) continue;
      const baseSec = w.durationSec - (w.extendSec ?? 0);
      lanes[w.slot].windows[w.k] = {
        k: w.k,
        startMs: w.startMs,
        baseEndMs: Math.min(w.endMs, w.startMs + baseSec * 1000),
        endMs: w.endMs,
        // 沒被下一個技能截斷時應該結束的時間；cutSec＝被截掉的秒數
        nominalEndMs: w.startMs + w.durationSec * 1000,
        cutSec: Math.max(0, (w.startMs + w.durationSec * 1000 - w.endMs) / 1000),
        durationSec: w.durationSec,
        extendSec: w.extendSec ?? 0,
        judgements: w.judgements,
        extra: w.extra,
        ratePct: ((w.rateAll ?? 0) + (w.ratePerfect ?? 0)) / 100,
        perfectOnly: !w.rateAll && !!w.ratePerfect,
      };
    }
  }
  for (const l of lanes) l.expected = l.windows.length ? l.windows.reduce((s, w) => s + (w?.extra ?? 0), 0) / SKILL_ORDERS.cyclic.length : 0;
  // 120 種順序各自的分數（與 estimateScore 的 range.scores 同一套算法）
  const all = SKILL_ORDERS.all.map((order) => ({ order, total: estimateScoreForOrder(idx, state, team, pc, power, opts, order).total }));
  let best = null;
  let worst = null;
  for (const o of all) {
    if (!best || o.total > best.total) best = o;
    if (!worst || o.total < worst.total) worst = o;
  }
  const mean = estimateScore(idx, state, team, pc, power, opts).total;
  // 由低到高；同分時依 SKILL_ORDERS.all 的順序（結果固定，不隨機）
  const sorted = all.map((o, i) => ({ ...o, i })).sort((a, b) => a.total - b.total || a.i - b.i);
  return { durationMs, skillTimesMs: pc.skillTimesMs.slice(0, 5), density, lanes, mean, orders: { best, worst, all, sorted } };
}

const orderKey = (order) => order.join('');

/** 某種順序的分數與排名：rank＝第幾高（1＝最高），beatPct＝嚴格低於它的順序佔 120 種的比例。 */
export function orderRank(tl, order) {
  const key = orderKey(order);
  const hit = tl.orders.all.find((o) => orderKey(o.order) === key);
  if (!hit) throw new Error('不是有效的發動順序：' + key);
  const n = tl.orders.all.length;
  const higher = tl.orders.all.filter((o) => o.total > hit.total).length;
  const lower = tl.orders.all.filter((o) => o.total < hit.total).length;
  return { order: hit.order, total: hit.total, rank: higher + 1, of: n, beatPct: (lower / n) * 100 };
}

/**
 * 代表性順序：最高、偏高（第 90 百分位）、中間（最接近預估平均）、偏低（第 10 百分位）、最低。
 * 百分位 p 取由低到高排序後第 round(p × (n−1)) 個（0 起算）。
 */
export function representativeOrders(tl) {
  const xs = tl.orders.sorted;
  const n = xs.length;
  const at = (p) => xs[Math.round(p * (n - 1))];
  let mid = xs[0];
  for (const o of xs) if (Math.abs(o.total - tl.mean) < Math.abs(mid.total - tl.mean)) mid = o;
  return [
    ['max', '最高', xs[n - 1]],
    ['p90', '偏高（第 90 百分位）', at(0.9)],
    ['mid', '中間（最接近平均）', mid],
    ['p10', '偏低（第 10 百分位）', at(0.1)],
    ['min', '最低', xs[0]],
  ].map(([key, label, o]) => ({ key, label, ...orderRank(tl, o.order) }));
}

/** 從 120 種等機率抽一種（rng 可替換，測試用）。 */
export const randomOrder = (tl, rng = Math.random) => tl.orders.all[Math.min(tl.orders.all.length - 1, Math.floor(rng() * tl.orders.all.length))].order;

/** 分數落在 [lo, hi) 的順序（最後一條含右端點），由低到高。給直方圖連動用。 */
export const ordersInRange = (tl, lo, hi, includeHi = false) => tl.orders.sorted.filter((o) => o.total >= lo && (o.total < hi || (includeHi && o.total <= hi))).map((o) => o.order);

/**
 * 單一順序的時間軸：第 k 個技能時間點由 order[k] 那格發動，每格只有一段。
 * 每段：startMs～endMs 實際生效；baseEndMs 之後是快照延長；endMs～nominalEndMs 是被下一個技能截掉的部分（cutSec 秒）。
 */
export function singleOrderTimeline(tl, order) {
  const r = orderRank(tl, order);
  const segments = order.map((slot, k) => {
    const l = tl.lanes[slot];
    const w = l?.windows?.[k];
    if (!l?.cardId || !w) return { k, slot, cardId: null, extra: 0 };
    const baseNominalEndMs = w.nominalEndMs - w.extendSec * 1000;
    return {
      k, slot, cardId: l.cardId, name: l.name, type: l.type, skillText: l.skillText,
      startMs: w.startMs, baseEndMs: w.baseEndMs, endMs: w.endMs, nominalEndMs: w.nominalEndMs,
      cutSec: w.cutSec,
      // 被截掉的秒數裡，有多少是快照延長、有多少是技能本身
      cutExtendSec: Math.min(w.cutSec, w.extendSec),
      cutBaseSec: Math.max(0, (baseNominalEndMs - w.endMs) / 1000),
      extendSec: w.extendSec, judgements: w.judgements, extra: w.extra, ratePct: w.ratePct, perfectOnly: w.perfectOnly,
    };
  });
  return { ...r, segments, skillSum: segments.reduce((s, g) => s + g.extra, 0) };
}

/** 交換順序裡兩個位置（技能 a 與技能 b）。 */
export function swapPositions(order, a, b) {
  const o = order.slice();
  [o[a], o[b]] = [o[b], o[a]];
  return o;
}

/**
 * 5×5 矩陣：列＝成員（格位），欄＝技能 1～5，格子＝他排在那個位置的加分。
 * 每個時間窗的加分只取決於那一窗是誰（下一個技能的開始時間固定），所以任一順序的技能分＝對應格子相加。
 */
export function positionMatrix(tl) {
  const rows = tl.lanes.map((l) => ({ slot: l.slot, cardId: l.cardId, name: l.name, type: l.type, cells: [0, 1, 2, 3, 4].map((k) => (l.cardId ? l.windows[k]?.extra ?? 0 : 0)) }));
  const colBest = [0, 1, 2, 3, 4].map((k) => rows.reduce((b, r) => (r.cardId && (b == null || r.cells[k] > rows[b].cells[k]) ? rows.indexOf(r) : b), null));
  const max = Math.max(1, ...rows.flatMap((r) => r.cells));
  return { rows, colBest, max };
}

/** 某種發動順序下，每格實際的時段（order[k]＝第 k 個時間點由第幾格發動）。 */
export const windowsForOrder = (tl, order) => tl.lanes.map((l) => {
  const k = order.indexOf(l.slot);
  return k >= 0 ? l.windows[k] ?? null : null;
});

/**
 * 為什麼是這隊：各成員貢獻、基礎／COMBO／技能佔比、綜合力九項、與其他候選隊的差距與差在哪幾格。
 * @param ev evaluateTeam 的結果；ranked：推薦的前幾名 [{ team, score }]
 */
export function whyThisTeam(idx, state, team, pc, ev, ranked = [], opts = {}, tl = null) {
  const { power, score } = ev;
  const t = tl ?? timelineData(idx, state, team, pc, power, opts);
  const noSkill = score.parts.base + score.parts.combo;
  const members = team.slots.map((s, slot) => {
    if (s.cardId == null) return { slot, cardId: null, powerPart: 0, skillPart: 0, total: 0 };
    const m = power.members.find((x) => x.slot === slot);
    const powerPart = power.total ? ((m?.total ?? 0) / power.total) * noSkill : 0;
    const skillPart = t.lanes[slot].expected;
    return { slot, cardId: s.cardId, type: idx.cards.get(s.cardId).type, name: t.lanes[slot].name, memberPower: m?.total ?? 0, powerPart, skillPart, total: powerPart + skillPart };
  });
  const total = score.total;
  const parts = [['基礎', score.parts.base], ['COMBO', score.parts.combo], ['技能', score.parts.skills]].map(([label, v]) => ({ label, value: v, pct: (v / total) * 100 }));
  const breakdown = E.BREAKDOWN_KEYS.filter(([k]) => power.breakdown?.[k]).map(([k, label]) => ({ key: k, label, value: power.breakdown[k] }));
  const key = (tm) => JSON.stringify([tm.slots[tm.leaderSlot].cardId, tm.slots.map((s) => `${s.cardId}:${s.snapId}`).sort()]);
  const cur = key(team);
  const cardSet = new Set(team.slots.map((s) => s.cardId));
  const pairSet = new Set(team.slots.map((s) => `${s.cardId}:${s.snapId}`));
  const alternatives = ranked.filter((r) => r?.team && key(r.team) !== cur).map((r, i) => {
    const altCards = new Set(r.team.slots.map((s) => s.cardId));
    const diffPct = ((r.score.total - total) / total) * 100;
    return {
      rank: ranked.indexOf(r) + 1,
      team: r.team,
      total: r.score.total,
      diffPct,
      same: Math.abs(diffPct) < 2,
      cardsIn: r.team.slots.filter((s) => !cardSet.has(s.cardId)).map((s) => s.cardId),
      cardsOut: team.slots.filter((s) => !altCards.has(s.cardId)).map((s) => s.cardId),
      snapChanges: r.team.slots.filter((s) => cardSet.has(s.cardId) && !pairSet.has(`${s.cardId}:${s.snapId}`)).map((s) => ({ cardId: s.cardId, snapId: s.snapId, from: team.slots.find((x) => x.cardId === s.cardId)?.snapId ?? null })),
      leaderChange: r.team.slots[r.team.leaderSlot].cardId !== team.slots[team.leaderSlot].cardId ? r.team.slots[r.team.leaderSlot].cardId : null,
    };
  });
  return { members, parts, breakdown, alternatives, total, powerTotal: power.total };
}
