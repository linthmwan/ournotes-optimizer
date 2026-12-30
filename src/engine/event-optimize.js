// 活動模式的最佳化：找「每場期望活動報酬」最高的隊伍（docs/event.md）。
//
// 目標（2026-11-30 Fable 決定）：一隊在一首歌的每場期望報酬
//   ＝ 對 120 種技能發動順序（等機率）取平均的 基礎值(該順序分數的評價) × (1 + 加成)。
//   pt 用團員卡加成、獎章（活動道具）用快照加成（event.js）。加速倍率是常數，不影響排序，只在顯示時乘上。
//   目標可選：'point'（活動 pt）、'item'（活動獎章）、'mix'（兩者加權：各自除以「各自的最佳值」後加權相加，預設各半）。
//
// 為什麼可以精確又快：分數＝c·P·(jm·S ＋ Σ_k u[發動第 k 個技能的成員][k])（optimize.js 的拆解）。
//   u 是「這張卡（裝這張快照）在第 k 個技能時間窗的技能權重」，與其他成員無關（技能被下一個時間點截斷也只看時間點）。
//   所以一隊的 120 種順序分數只要 5 次引擎計算（每人在每個時間窗各一次）＋120 次加總。
//
// 搜尋（分枝定界，模型內可證明最佳）：
//   1. 先用幾支「好隊」當起始解：分數最高隊（optimizeTeam）、鎖加成卡／加成快照後分數最高的隊、使用者目前的隊。
//   2. 列舉隊長＋4 名隊員（同角色不重複）。每個節點的上界：
//        綜合力上界 Pub ＝ 已選＋剩餘最大的（每張卡的綜合力上界含隊長技能的最大值、配最好的快照）
//        技能權重上界 ＝ 每人取「任何快照、任何時間窗」的最大值
//        加成上界 ＝ 已選卡＋剩餘最大的卡加成；快照加成取持有快照前 5 名的和
//        → 最高可能評價 → 報酬上界。上界 ≤ 目前最佳就剪掉。
//   3. 5 張卡定了以後，先用「每人每個時間窗取最好的快照」的 120 種順序期望值當上界；過了才做快照的精確指派
//      （DFS，同一張快照只能裝一次；被 ≥5 張快照在綜合力、5 個時間窗權重、加成全面壓過的快照不可能是最佳，先剪掉）。
//   4. 全部做完＝proven（在模型內沒有更好的隊）。節點數超過預算時停止，回傳目前最佳與「沒搜完的部分的上界」。
// 規則假設同 optimize.js：同角色不重複、同一張快照只裝一次、隊長在中間（隊長只影響綜合力，技能順序與位置無關）。

import { resolveCard, resolveSnap, ownedCardIds, ownedSnapIds } from './state.js?v=20261230-7';
import { computeTeamPower } from './power.js?v=20261230-7';
import { estimateScore, estimateScoreForOrder, hasBandLive, snapLiveEffects, SKILL_ORDERS } from './score.js?v=20261230-7';
import { makePowerModel, optimizeTeam, LEADER_SLOT } from './optimize.js?v=20261230-7';
import { cardEventBonus, snapEventBonus, teamEventBonus, liveEventReward, scoreRankName } from './event.js?v=20261230-7';

const R = 10000;
const PERMS = SKILL_ORDERS.all; // 120 種：PERMS[i][k]＝第 k 個時間窗由哪個位置發動
const CYCLIC = SKILL_ORDERS.cyclic;
const NON_LEADER = [0, 1, 3, 4];
export const EVENT_OBJECTIVES = ['point', 'item', 'mix'];

const unitBase = (pc, idx) => (idx.scoring.noteScoreFactor * (pc.levelFactor ?? 1)) / (pc.divisor ?? pc.n);
const judgeMul = (idx, opts) => {
  const p = Math.max(0, Math.min(1, opts.perfectRate ?? 1));
  return p + (1 - p) * ((idx.scoring.judgementPercent['4'] ?? 80) / 100);
};

/** 分數 → 評價的查表函式（門檻由低到高） */
function rankFn(idx, songId) {
  const rows = (idx.songs.get(songId)?.scoreRanks ?? []).slice().sort((a, b) => a[1] - b[1]);
  return (score) => {
    let r = rows[0]?.[0] ?? 2;
    for (const [rank, need] of rows) if (score >= need) r = rank;
    return r;
  };
}

/**
 * 目標函數的係數：每個評價的「每 1 倍加成」報酬。value＝wp·pt[r]·(1+bp) ＋ wi·item[r]·(1+bi)
 * mix 時 norm＝{ point, item }（各自的最佳值，0～1 的比例相加）。
 */
function objectiveWeights(event, objective, mixWeight = 0.5, norm) {
  if (objective === 'point') return { wp: 1, wi: 0 };
  if (objective === 'item') return { wp: 0, wi: 1 };
  if (!norm?.point || !norm?.item) throw new Error('mix 目標需要 norm（pt 與獎章各自的最佳值）');
  return { wp: mixWeight / norm.point, wi: (1 - mixWeight) / norm.item };
}

/**
 * 一隊的 120 種順序分數（由 5 次引擎計算組出；與 estimateScore(orderRange) 逐一相等，測試有比對）。
 * @returns { scores: number[120]（PERMS 的順序）, sorted, average（＝estimateScore 的 total）, W, noSkill }
 */
export function teamOrderScores(idx, state, team, pc, power, opts = {}) {
  const K = pc.skillTimesMs.length;
  const W = Array.from({ length: K }, () => new Array(5).fill(0));
  let noSkill = 0;
  let avgRaw = 0;
  for (const order of CYCLIC) {
    const r = estimateScoreForOrder(idx, state, team, pc, power, opts, order);
    noSkill = r.rawNoSkill;
    avgRaw += r.rawTotal / CYCLIC.length;
    for (const w of r.windows) W[w.k][w.slot] = w.extra ?? 0;
  }
  const scores = PERMS.map((o) => {
    let t = noSkill;
    for (let k = 0; k < K; k++) t += W[k][o[k]];
    return Math.round(t);
  });
  return { scores, sorted: scores.slice().sort((a, b) => a - b), average: Math.round(avgRaw), W, noSkill };
}

/**
 * 評估一支隊伍的活動報酬（顯示用；也是搜尋結果的最後核對）。
 * @param opts { perfectRate?, lifeAtActivation?, boost=0（顯示用的加速數）, objective?, mixWeight?, norm? }
 * @returns { power, score（estimateScore）, scores120, bonus, rankProbs: [{ rank, name, p }], expected: { point, item, challengePoint }（含加速、每場期望，已捨去後平均）,
 *            value: { point, item }（不含加速、不捨去：基礎值×(1+加成) 的期望，最佳化用的量） }
 */
export function evaluateEventTeam(idx, state, team, song, pc, event, opts = {}) {
  const power = computeTeamPower(idx, state, team, song);
  const score = estimateScore(idx, state, team, pc, power, opts);
  const os = teamOrderScores(idx, state, team, pc, power, opts);
  const bonus = teamEventBonus(idx, state, team, event);
  const toRank = rankFn(idx, song.id);
  const counts = new Map();
  for (const s of os.scores) counts.set(toRank(s), (counts.get(toRank(s)) ?? 0) + 1);
  const rankProbs = [...counts].sort((a, b) => a[0] - b[0]).map(([rank, n]) => ({ rank, name: scoreRankName(idx, rank), p: n / os.scores.length }));
  const expected = { point: 0, item: 0, challengePoint: 0 };
  const value = { point: 0, item: 0 };
  for (const { rank, p } of rankProbs) {
    const r = liveEventReward(idx, event, { rank, boost: opts.boost ?? 0, bonus });
    expected.point += p * r.point;
    expected.item += p * r.item;
    expected.challengePoint += p * r.challengePoint;
    value.point += p * (event.livePoint[rank] ?? 0) * (1 + bonus.point / R);
    value.item += p * (event.liveItem[rank] ?? 0) * (1 + bonus.item / R);
  }
  return { power, score, scores120: os.sorted, bonus, rankProbs, expected, value };
}

/** 目標值（搜尋用的量）：value.point / value.item 的組合 */
export function objectiveValue(ev, objective, mixWeight = 0.5, norm) {
  if (objective === 'point') return ev.value.point;
  if (objective === 'item') return ev.value.item;
  return (mixWeight * ev.value.point) / norm.point + ((1 - mixWeight) * ev.value.item) / norm.item;
}

/**
 * 「卡×快照」表：a＝快照讓這張卡多出的綜合力；u[k]＝這張卡（裝這張快照）在第 k 個時間窗的技能權重（每 1 綜合力，除以 c）；
 * bi＝快照的道具加成；card.bp＝卡的 pt 加成。
 */
export function makeEventPairs(idx, state, pc, opts, event, cardIds, snapIds, cache) {
  const c = unitBase(pc, idx);
  const K = pc.skillTimesMs.length;
  const unit = { total: 1, unsupported: [] };
  const one = (cardId, snapId) => ({ slots: [{ cardId, snapId }, ...Array.from({ length: 4 }, () => ({ cardId: null, snapId: null }))], leaderSlot: 0 });
  const aCache = cache?.a ?? new Map();
  const basePower = new Map();
  const aOf = (cardId, snapId) => {
    if (snapId == null) return 0;
    const key = `${cardId}:${snapId}`;
    if (!aCache.has(key)) {
      if (!basePower.has(cardId)) basePower.set(cardId, computeTeamPower(idx, state, one(cardId, null), null).total);
      aCache.set(key, computeTeamPower(idx, state, one(cardId, snapId), null).total - basePower.get(cardId));
    }
    return aCache.get(key);
  };
  const uCache = new Map();
  const orders = Array.from({ length: K }, (_, k) => {
    const o = [1, 2, 3, 4];
    o.splice(k, 0, 0);
    return o; // 第 k 個時間窗由位置 0（這張卡）發動，其他是空位
  });
  const song = idx.songs.get(pc.musicId);
  const uOf = (cardId, snapId, mixed = false) => {
    let sig = 'none';
    if (snapId != null) {
      const fx = snapLiveEffects(idx, resolveSnap(idx, state, snapId), resolveCard(idx, state, cardId).card, song);
      sig = JSON.stringify([fx.extendSec, fx.cumulative.map((x) => [x.every, x.value, x.max, x.seconds]), fx.convert.map((x) => [x.limit, x.seconds])]);
    }
    const key = `${cardId}|${mixed}|${sig}`;
    if (!uCache.has(key)) uCache.set(key, orders.map((o, k) => (estimateScoreForOrder(idx, state, one(cardId, snapId), pc, unit, mixed ? { ...opts, teamBandId: 0 } : opts, o).windows[k].extra ?? 0) / c));
    return uCache.get(key);
  };
  const snapBonus = new Map(snapIds.map((sid) => [sid, snapEventBonus(idx, state, event, sid).value]));
  const cards = new Map();
  for (const id of cardIds) {
    const list = [{ sid: null, a: 0, u: uOf(id, null), bi: 0 }, ...snapIds.map((sid) => ({ sid, a: aOf(id, sid), u: uOf(id, sid), bi: snapBonus.get(sid) }))];
    const amax = Math.max(...list.map((x) => x.a));
    const uW = Array.from({ length: K }, (_, k) => Math.max(...list.map((x) => x.u[k])));
    const row = { id, bp: cardEventBonus(idx, state, event, id).value, list, amax, uW, uAll: Math.max(...uW) };
    // 純團版的五個時窗是搜尋上界。混團時另算快照支配關係和各窗貢獻。
    if (hasBandLive(idx, id)) {
      const mixed = list.map(x => ({ ...x, u: uOf(id, x.sid, true) }));
      const maxima = uW.map((_, k) => Math.max(...mixed.map(x => x.u[k])));
      row.mixed = { ...row, list: mixed, uW: maxima, uAll: Math.max(...maxima) };
    }
    cards.set(id, row);
  }
  return { c, K, cards, snapBonus };
}

export function pointFloor(best, loss) {
  if (!Number.isFinite(loss) || loss < 0 || loss > 100) throw Error('可少拿的 pt 比例須為 0～100%');
  return best * (100 - loss) / 100;
}

// 每隊只需考慮它能通過的最嚴格整數設定。容差與手動模式判斷達標時相同。
export function lossForPoint(point, maxPoint) {
  return maxPoint > 0 ? Math.max(0, Math.min(100, Math.ceil((maxPoint - point - 1e-9) * 100 / maxPoint))) : 0;
}

// (保留 pt % + 獎章 %) × 最高獎章。兩個期望獎章值的分母都整除 120 × 10000，
// 原分數間隔至少 1/1200000；同分時優先較小損失，偏移合計至多 2e-7。
export function autoValue(point, item, norm) {
  return (100 - lossForPoint(point, norm.point)) * (norm.item + 2e-9) + 100 * item;
}

// 自選歌曲的比較列也使用相同的選卡、鎖定與加成規則。跨譜面只共用綜合力表。
export function eventComparisonTeams(idx, state, song, pc, opts, E, cardIds, snapIds, locks) {
  const locked = [...new Set(locks.filter(l => l.cardId != null).map(l => l.cardId))];
  const lockedSnapIds = locks.filter(l => l.snapId != null).map(l => l.snapId);
  const optBase = { perfectRate: opts.perfectRate, lifeAtActivation: opts.lifeAtActivation, pairCache: { a: opts.pairCache?.a ?? new Map(), q: new Map(), sig: new Map() }, cardIds, snapIds };
  const scoreBest = optimizeTeam(idx, state, song, pc, { ...optBase, locks });
  // 加成最高：pt＝加成卡（不同角色，加成大到小，最多 5 張）；獎章＝加成快照前 5 張；鎖住後讓 optimizeTeam 補分數
  const bonusCards = (() => {
    const out = [];
    const used = new Set();
    for (const id of [...cardIds].sort((a, b) => E.cards.get(b).bp - E.cards.get(a).bp)) {
      const card = idx.cards.get(id);
      if (E.cards.get(id).bp <= 0 || used.has(card.characterId) || out.length >= 5) continue;
      used.add(card.characterId);
      out.push(id);
    }
    return out;
  })();
  const bonusSnaps = [...snapIds].filter((s) => E.snapBonus.get(s) > 0).sort((a, b) => E.snapBonus.get(b) - E.snapBonus.get(a)).slice(0, 5);
  // 起始解用：加上額外鎖定後讓 optimizeTeam 補分數。鎖定互相衝突（超過 5 張卡、同角色）時跳過這個起始解
  const withLocks = (extra) => {
    const extraCards = extra.filter((l) => l.cardId != null && !locked.includes(l.cardId));
    if (locked.length + extraCards.length > 5) return null;
    const chars = [...locked, ...extraCards.map((l) => l.cardId)].map((id) => idx.cards.get(id).characterId);
    if (new Set(chars).size !== chars.length) return null;
    const extraSnaps = extra.filter((l) => l.snapId != null && !lockedSnapIds.includes(l.snapId));
    if (lockedSnapIds.length + extraSnaps.length > 5) return null;
    return optimizeTeam(idx, state, song, pc, { ...optBase, locks: [...locks, ...extraCards, ...extraSnaps] }).team;
  };
  return { scoreBest, bonusCards, bonusSnaps, withLocks };
}

/**
 * 找活動報酬最高的隊伍。
 * @param opts { objective='point'|'item'|'mix', mixWeight=0.5, norm?（mix 用；省略時先各自求 pt 與獎章的最佳值）,
 *   locks?（同 optimizeTeam）, perfectRate?, lifeAtActivation?, boost=0（只影響顯示）, currentTeam?（使用者目前的隊，比較用）,
 *   pointLoss?（mix 可少拿的 pt 百分比，或 'auto' 直接求最佳整數設定）, minPoint?（獎章優先時的未加速期望 pt 下限）,
 *   maxNodes=400000（快照指派的節點預算；超過就停止並回報上界）, pairCache? }
 * @returns { team, eval, objective, value, proven, upperBound, compare: { scoreBest, bonusBest, current? }, norm?, stats, notes }
 */
export function optimizeEventTeam(idx, state, song, pc, event, opts = {}) {
  const t0 = Date.now();
  const objective = opts.objective ?? 'point';
  const mixWeight = opts.mixWeight ?? 0.5;
  let norm = opts.norm;
  const sub = {};
  const auto = objective === 'mix' && opts.pointLoss === 'auto';
  if (auto) opts = { ...opts, maxNodes: Infinity, pairCache: opts.pairCache ?? { a: new Map() } };
  // 自選歌曲用本曲在相同鎖定與判定設定下的最高 pt。舊版各半目標仍供離線總表使用。
  if (objective === 'mix' && !auto && opts.pointLoss != null) {
    const base = { ...opts, pairCache: opts.pairCache ?? { a: new Map() }, maxNodes: Infinity };
    const pt = optimizeEventTeam(idx, state, song, pc, event, { ...base, objective: 'point' });
    if (!pt.team) return pt;
    const minPoint = pointFloor(pt.value, opts.pointLoss);
    const result = optimizeEventTeam(idx, state, song, pc, event, {
      ...base, objective: 'item', minPoint, pointTeam: pt.team,
    });
    return { ...result, objective, minPoint, maxPoint: pt.value, stats: { ...result.stats, ms: Date.now() - t0 } };
  }
  if (objective === 'mix' && !norm) {
    sub.point = optimizeEventTeam(idx, state, song, pc, event, { ...opts, objective: 'point' });
    if (!sub.point.team) return sub.point;
    sub.item = optimizeEventTeam(idx, state, song, pc, event, { ...opts, objective: 'item' });
    norm = { point: sub.point.value, item: sub.item.value };
  }
  const minPoint = objective === 'item' ? opts.minPoint ?? 0 : 0;
  if (!Number.isFinite(minPoint) || minPoint < 0) throw Error('活動 pt 下限無效');
  const meetsPoint = point => point + 1e-9 >= minPoint;
  // auto 的 pt 部分是階梯函數，wp 只用來啟用 pt 加成相關的搜尋。
  const weights = auto ? { wp: 1, wi: 100 } : objectiveWeights(event, objective, mixWeight, norm);
  const evalOpts = { perfectRate: opts.perfectRate, lifeAtActivation: opts.lifeAtActivation, boost: opts.boost ?? 0 };
  const ev = (team) => evaluateEventTeam(idx, state, team, song, pc, event, evalOpts);
  const valOf = (e) => auto ? autoValue(e.value.point, e.value.item, norm) : weights.wp * e.value.point + weights.wi * e.value.item;

  const cardIds = opts.cardIds ?? ownedCardIds(idx, state);
  const locks = (opts.locks ?? []).filter((l) => l && (l.cardId != null || l.snapId != null));
  const lockedSnapIds = locks.filter((l) => l.snapId != null).map((l) => l.snapId);
  const snapIds = [...new Set([...(opts.snapIds ?? ownedSnapIds(idx, state)), ...lockedSnapIds])];
  const locked = [...new Set(locks.filter((l) => l.cardId != null).map((l) => l.cardId))].filter((id) => cardIds.includes(id)).slice(0, 5);
  const fixedPair = new Map(locks.filter((l) => l.cardId != null && l.snapId != null).map((l) => [l.cardId, l.snapId]));
  const requiredSnaps = new Set(locks.filter((l) => l.cardId == null && l.snapId != null).map((l) => l.snapId));
  if (cardIds.length < 5) return { team: null, notes: ['持有的卡少於 5 張，無法組隊'], stats: { ms: Date.now() - t0 } };

  const toRank = rankFn(idx, song.id);
  const ptOf = (r) => event.livePoint[r] ?? 0;
  const itOf = (r) => event.liveItem[r] ?? 0;
  // mix 的額外上界：任何隊的 pt 期望值 ≤ pt 單獨最佳化的最佳值（獎章同理；子問題證明最佳時才用）。
  //   所以 wp·Vpt + wi·Vit ≤ wp·Vpt + wi·capIt，也 ≤ wp·capPt + wi·Vit。
  const capPt = objective === 'mix' && sub.point?.proven ? sub.point.upperBound : Infinity;
  const capIt = objective === 'mix' && sub.item?.proven ? sub.item.upperBound : Infinity;
  const pointPart = point => auto ? autoValue(point, 0, norm) : wp * point;
  const combine = (ept, eit, bp, bi) => {
    // 上界連最低 pt 都達不到時，無論快照加成多高都不符合。
    if (minPoint && !meetsPoint(ept * (1 + bp / R))) return -Infinity;
    const vp = pointPart(ept * (1 + bp / R));
    const vi = wi * eit * (1 + bi / R);
    let v = vp + vi;
    if (capIt < Infinity) v = Math.min(v, vp + wi * capIt); // 只在 mix 用（wi＝0 時 0×∞ 會是 NaN）
    if (capPt < Infinity) v = Math.min(v, pointPart(capPt) + vi);
    return v;
  };
  const gain = (r, bp, bi) => combine(ptOf(r), itOf(r), bp, bi);
  const exactGain = (ept, eit, bp, bi) => meetsPoint(ept * (1 + bp / R))
    ? pointPart(ept * (1 + bp / R)) + wi * eit * (1 + bi / R) : -Infinity;
  const jm = judgeMul(idx, opts);
  const S = pc.prefix[pc.n];
  const model = makePowerModel(idx, state, song, cardIds);
  const E = makeEventPairs(idx, state, pc, opts, event, cardIds, snapIds, opts.pairCache);
  const { c, K } = E;
  const topSnapBonus = [...E.snapBonus.values()].sort((a, b) => b - a).slice(0, 5).reduce((s, x) => s + x, 0);
  // pt 優先時，同 pt 再最大化獎章。120 個整數基礎值的總和乘以整數加成，
  // 所以不同期望 pt 至少差一步。把全部獎章的影響限制在半步內，
  // 讓選卡、快照支配判斷和所有剪枝都保留同 pt 的較高獎章解。
  let { wp, wi } = weights;
  if (objective === 'point') {
    const gcd = (a, b) => b ? gcd(b, a % b) : a;
    const bonusUnit = [...E.cards.values()].reduce((d, x) => gcd(d, x.bp), R);
    const baseUnit = Object.values(event.livePoint).reduce(gcd, 0) || 1;
    const step = baseUnit * bonusUnit / (PERMS.length * R);
    const maxItem = Math.max(0, ...Object.values(event.liveItem)) * (1 + topSnapBonus / R);
    // 放大內部比較值，避免獎章差距落在搜尋的 1e-9 容差內。對外仍回傳原始 pt。
    wp = 1000;
    wi = maxItem ? wp * step / (2 * maxItem) : 0;
  }
  const trackPoint = wp > 0 || minPoint > 0;
  const searchValue = (e) => pointPart(e.value.point) + wi * e.value.item;
  const biUbGlobal = wi > 0 ? topSnapBonus : 0;
  const perfectScoreRank = (P, Q) => toRank(Math.round(c * P * Q));

  // ---- 起始解 ----
  let best = { v: -Infinity, team: null };
  // 起始解要符合搜尋範圍與鎖定才能當目前最佳（例：使用者目前的隊沒有鎖定的卡時只拿來比較）
  const feasible = (team) => {
    const cs = team.slots.map((x) => x.cardId);
    const ss = team.slots.map((x) => x.snapId).filter((x) => x != null);
    if (!cs.every((id) => cardIds.includes(id)) || !ss.every((id) => snapIds.includes(id))) return false;
    if (!locked.every((id) => cs.includes(id)) || ![...requiredSnaps].every((id) => ss.includes(id))) return false;
    return team.slots.every((x) => !fixedPair.has(x.cardId) || fixedPair.get(x.cardId) === x.snapId);
  };
  const offer = (team, label) => {
    if (!team) return null;
    const e = ev(team);
    const v = searchValue(e);
    if (v > best.v + 1e-9 && meetsPoint(e.value.point) && feasible(team)) best = { v, team, label };
    return { team, eval: e, value: valOf(e) };
  };
  const { scoreBest, bonusCards, bonusSnaps, withLocks } = eventComparisonTeams(idx, state, song, pc, opts, E, cardIds, snapIds, locks);
  const compare = { scoreBest: offer(scoreBest.team, '分數最高隊') };
  const bonusLocks = [...(wp > 0 ? bonusCards.map((cardId) => ({ cardId })) : []), ...(weights.wi > 0 ? bonusSnaps.map((snapId) => ({ snapId })) : [])];
  compare.bonusBest = offer(bonusLocks.length ? withLocks(bonusLocks) : scoreBest.team, '加成最高隊');
  if (weights.wp > 0 && weights.wi > 0) {
    offer(withLocks(bonusCards.map((cardId) => ({ cardId }))), '加成卡');
    offer(withLocks(bonusSnaps.map((snapId) => ({ snapId }))), '加成快照');
  }
  if (opts.pointTeam) offer(opts.pointTeam, '達標隊');
  if (auto) {
    offer(sub.point?.team, 'pt 最佳隊');
    offer(sub.item?.team ?? opts.itemTeam, '獎章最佳隊');
  }
  if (opts.currentTeam?.slots?.every((s) => s.cardId)) compare.current = offer(opts.currentTeam, '目前的隊');
  const reportedBest = () => objective === 'point' && best.team ? valOf(ev(best.team)) : best.v;
  const seedValue = reportedBest();

  // ---- 分枝定界 ----
  const maxNodes = opts.maxNodes ?? 400000;
  let nodes = 0;
  let leaves = 0;
  let snapSearches = 0;
  let exhausted = false;
  let openUb = -Infinity; // 預算用完後沒搜的部分的上界
  const vRank = (Pub, Qextra, bp, bi) => gain(perfectScoreRank(Pub, jm * S + Qextra), bp, bi);
  // 有 120 種順序的上界（5 人確定時）：每人在每個時間窗取上界 U[m][k]
  const expRanks = (P, U) => {
    let ept = 0;
    let eit = 0;
    for (const o of PERMS) {
      let q = jm * S;
      for (let k = 0; k < K; k++) q += U[o[k]][k];
      const r = toRank(Math.round(c * P * q));
      ept += ptOf(r);
      eit += itOf(r);
    }
    return [ept / PERMS.length, eit / PERMS.length];
  };
  const expUb = (P, U, bp, bi) => {
    const [ept, eit] = expRanks(P, U);
    return combine(ept, eit, bp, bi);
  };

  // ---- 只跟卡有關的準備：每張卡整理一次，之後每一組卡共用 ----
  // （2026-12-19 以前每組卡都重做一遍，佔全部時間約八成。）
  const fixedPairSids = new Set(fixedPair.values());
  const thrRows = (idx.songs.get(song.id)?.scoreRanks ?? []).map(([r, need]) => [r, (need - 0.5) / c]).sort((a, b) => a[1] - b[1]);
  const nuBase = (2 * Math.sqrt(Math.max(...thrRows.map((x) => x[1]), 1))) / (5 * R);
  const NUS = [0, 0.25, 0.5, 1, 2, 4, 8, 16, 32, 64].map((x) => x * nuBase);
  const NN = NUS.length;
  // λ 用固定的格點（每格差 1.18 倍），這樣每張卡的表可以共用；任何 λ > 0 的證書都成立，所以格點只影響鬆緊、不影響正確性
  const LAM_STEP = 1.18;
  const lam0 = Math.sqrt(Math.max(jm * S, 1) / 1e6);
  const lamAt = (j) => lam0 * LAM_STEP ** j;
  const lamIndex = (lam) => Math.round(Math.log(lam / lam0) / Math.log(LAM_STEP));
  const LAM_OFFSETS = [-2, -1, 0, 1, 2];
  const NL = LAM_OFFSETS.length;
  const rowCache = new Map();
  /** 一張卡可以裝的快照（已剪掉被 ≥5 張全面壓過的）與各種最大值 */
  const rowOf = (id, members) => {
    const full = E.cards.get(id);
    const t = full.mixed && members?.some(j => idx.cards.get(j).bandId !== idx.cards.get(id).bandId) ? full.mixed : full;
    let row = rowCache.get(t);
    if (row) return row;
    const forced = fixedPair.get(id);
    let L = forced != null ? t.list.filter((x) => x.sid === forced) : t.list.filter((x) => x.sid == null || !fixedPairSids.has(x.sid));
    if (forced == null) {
      L = L.filter((x) => {
        if (x.sid != null && requiredSnaps.has(x.sid)) return true;
        let dom = 0;
        for (const y of L) {
          if (y === x) continue;
          if (y.a < x.a || (wi > 0 && y.bi < x.bi)) continue;
          let ge = true;
          let gt = y.a > x.a || (wi > 0 && y.bi > x.bi);
          for (let k = 0; k < K; k++) {
            if (y.u[k] < x.u[k]) { ge = false; break; }
            if (y.u[k] > x.u[k]) gt = true;
          }
          if (!ge) continue;
          if (!gt && !(x.sid == null || (y.sid != null && y.sid < x.sid))) continue;
          if (++dom >= 5) return false;
        }
        return true;
      });
    }
    // 加成有算進目標時先試加成大的快照（剩餘加成的上界掉得快，剪得多）
    L.sort((x, y) => (wi > 0 ? y.bi - x.bi : 0) || y.a - x.a);
    for (const x of L) x.qm ??= Math.max(...x.u);
    row = {
      L,
      amax: Math.max(...L.map((x) => x.a)),
      bimax: Math.max(...L.map((x) => x.bi)),
      uMax: Array.from({ length: K }, (_, k) => Math.max(...L.map((x) => x.u[k]))),
      m1: new Map(),
      m2: new Map(),
    };
    rowCache.set(t, row);
    return row;
  };
  /** 證書用的表：max_x(λa + q/λ + ν·bi)（which＝1）或 max_x(λa + ν·bi)（which＝2），每個 ν 一格 */
  const certRow = (row, which, j) => {
    const map = which === 1 ? row.m1 : row.m2;
    let t = map.get(j);
    if (!t) {
      const lam = lamAt(j);
      t = new Float64Array(NN).fill(-Infinity);
      for (const x of row.L) {
        const base = lam * x.a + (which === 1 ? x.qm / lam : 0);
        for (let n = 0; n < NN; n++) {
          const v = base + NUS[n] * x.bi;
          if (v > t[n]) t[n] = v;
        }
      }
      map.set(j, t);
    }
    return t;
  };
  /** 要贏過目前最佳，評價 r 需要的最小加成；Infinity＝加成全拿（biMax）也贏不了 */
  const needBonus = (r, bp, biMax) => {
    if (gain(r, bp, biMax) <= best.v + 1e-9) return Infinity;
    const baseG = pointPart(ptOf(r) * (1 + bp / R));
    if (wi <= 0) return baseG <= best.v + 1e-9 ? Infinity : 0;
    if (capIt < Infinity && baseG + wi * capIt <= best.v + 1e-9) return Infinity; // pt 這邊不夠，獎章拿到最佳也贏不了
    // 要「嚴格大於」目前最佳；加成是整數（萬分比）→ 需要 floor(x)+1（加一點容差避免 391.49999… 這種浮點誤差）
    const needOf = (other) => {
      const threshold = ((best.v - other) / (wi * itOf(r)) - 1) * R;
      // 自動模式同分時仍可能減少 pt 損失，保留剛好相等的加成。
      return Math.max(0, auto ? Math.ceil(threshold - 1e-6) : Math.floor(threshold + 1e-6) + 1);
    };
    const need = Math.max(needOf(baseG), capPt < Infinity ? needOf(pointPart(capPt)) : 0);
    return need > biMax ? Infinity : need;
  };
  const NP = PERMS.length;
  /**
   * 如果一隊最高的評價是 thrRows[t]，要贏過目前最佳，120 種順序裡至少要有幾種到這個評價（其餘最多低一級）。
   * 加成用上限 biMax 算，所以是「最少」的種數（上界成立）。贏不了回傳 Infinity。
   */
  const needCount = (t, bp, biMax) => {
    const r = thrRows[t][0];
    const hi = gain(r, bp, biMax);
    if (hi <= best.v + 1e-9) return Infinity;
    if (auto || t === 0 || capIt < Infinity || capPt < Infinity) return 1; // 非線性時保守取 1
    // 低一級的順序可以和高評價混合達標，不能把未達下限的單次報酬當成負無限。
    const lower = thrRows[t - 1][0];
    const lo = wp * ptOf(lower) * (1 + bp / R) + wi * itOf(lower) * (1 + biMax / R);
    const fraction = hi > lo ? (best.v - lo) / (hi - lo) : 0;
    const delta = ptOf(r) - ptOf(lower);
    const ptFraction = minPoint && delta > 0 ? (minPoint / (1 + bp / R) - ptOf(lower)) / delta : 0;
    return Math.max(1, Math.min(NP, Math.ceil(Math.max(fraction, ptFraction) * NP - 1e-6)));
  };
  const BONUS_PARTS = 5;
  const scratch = new Float64Array(NP);
  /** 120 個數裡第 N 大的（quickselect） */
  const nthLargest = (sums, N) => {
    scratch.set(sums);
    const want = NP - N;
    let lo = 0;
    let hi = NP - 1;
    while (lo < hi) {
      const pivot = scratch[(lo + hi) >> 1];
      let i = lo;
      let j = hi;
      while (i <= j) {
        while (scratch[i] < pivot) i++;
        while (scratch[j] > pivot) j--;
        if (i <= j) {
          const v = scratch[i];
          scratch[i++] = scratch[j];
          scratch[j--] = v;
        }
      }
      if (want <= j) hi = j;
      else if (want >= i) lo = i;
      else break;
    }
    return scratch[want];
  };
  // POS[m][p]＝第 p 種順序裡，第 m 個人在哪個時間窗發動
  const POS = Array.from({ length: 5 }, (_, m) => Int8Array.from(PERMS, (o) => o.indexOf(m)));
  const permBuf = Array.from({ length: 6 }, () => new Float64Array(NP)); // 每一層的 120 種技能權重和
  const ptSteps = thrRows.map(([r], i) => ptOf(r) - (i ? ptOf(thrRows[i - 1][0]) : 0));
  const itSteps = thrRows.map(([r], i) => itOf(r) - (i ? itOf(thrRows[i - 1][0]) : 0));
  /** 120 種順序的期望報酬上界（sums＝每種順序的技能權重和，含沒有技能的底） */
  const expUbSums = (P, sums, qmax, bp, bi) => {
    let ept = 0;
    let eit = 0;
    for (let t = 0; t < thrRows.length; t++) {
      const q = (thrRows[t][1] / P) * (1 - 1e-12); // 逐層累加的浮點誤差：門檻放鬆一點點，仍是上界
      let n = NP;
      if (t === 0) n = NP; // 最低評價一定有
      else if (q > qmax) break;
      else {
        n = 0;
        for (let p = 0; p < NP; p++) if (sums[p] >= q) n++;
      }
      ept += ptSteps[t] * n;
      eit += itSteps[t] * n;
    }
    return combine(ept / NP, eit / NP, bp, bi);
  };

  // 快照指派（5 張卡固定）：members[i] 是第 i 格的卡。limit：這一組最多看幾個節點；countNodes：算進整體的節點預算
  // 回傳 { found（比目前最佳好的解，沒有是 null）, done（這一組看完了） }
  const assignSnaps = (members, P0, bp, limit = Infinity, countNodes = true) => {
    snapSearches++;
    const info = members.map(id => rowOf(id, members));
    const rows = info.map((x) => x.L);
    const order = [...rows.keys()].sort((i, j) => rows[i].length - rows[j].length);
    const n = rows.length;
    // 剩餘格的上界
    const sufA = new Array(n + 1).fill(0);
    const sufBi = new Array(n + 1).fill(0);
    for (let k = n - 1; k >= 0; k--) {
      sufA[k] = sufA[k + 1] + info[order[k]].amax;
      sufBi[k] = sufBi[k + 1] + info[order[k]].bimax;
    }
    const uMax = info.map((x) => x.uMax);
    const uTop = uMax.map((u) => Math.max(...u));
    const U = uMax.slice();
    const base = jm * S;
    for (let p = 0; p < NP; p++) {
      let q = base;
      for (let m = 0; m < n; m++) q += uMax[m][POS[m][p]];
      permBuf[0][p] = q;
    }
    let q0 = 0;
    for (let p = 0; p < NP; p++) if (permBuf[0][p] > q0) q0 = permBuf[0][p];
    // 聯合可行性（Lagrange 證書）：要贏過目前最佳，某個評價 r 必須「最好的順序分數 ≥ 門檻」而且「加成 ≥ 那個評價需要的量」同時成立。
    //   P·Q ≥ T ⇒ λP + Q/λ ≥ 2√T（算幾）；加成 ≥ B。兩式相加（ν ≥ 0）：λP + Q/λ + ν·加成 ≥ 2√T + νB。
    //   左邊 ≤ 已定的部分 ＋ Σ 剩餘每格 max_x(λa + q/λ + ν·bi)（不管快照重複，是上界）。某組 (λ, ν) 讓不等式不可能成立 → r 不可行。
    //   證書 1：Q 的上界用「每人最好的時間窗」相加，可以和快照的技能權重一起取捨（λa + q/λ + ν·bi）。
    //   證書 2：Q 的上界用「120 種順序裡最好的一種」（已定的格用實際值、其餘用每個時間窗的最大值），比證書 1 緊很多，
    //           但每格只剩 λa + ν·bi 可以取捨。要贏過目前最佳需要至少 N 種順序到這個評價，所以看的是第 N 好的順序（needCount）。兩個證書任一成立就不可行。
    let suf1 = null;
    let suf2 = null;
    let lams = null;
    const prepareCerts = () => {
      const j0 = lamIndex(Math.sqrt(q0 / (P0 + sufA[0])));
      lams = LAM_OFFSETS.map((d) => lamAt(j0 + d));
      const W2 = NL * NN;
      suf1 = new Float64Array((n + 1) * W2);
      suf2 = new Float64Array((n + 1) * W2);
      for (let k = n - 1; k >= 0; k--) {
        for (let l = 0; l < NL; l++) {
          const a = certRow(info[order[k]], 1, j0 + LAM_OFFSETS[l]);
          const b = certRow(info[order[k]], 2, j0 + LAM_OFFSETS[l]);
          for (let ni = 0; ni < NN; ni++) {
            const g = l * NN + ni;
            suf1[k * W2 + g] = suf1[(k + 1) * W2 + g] + a[ni];
            suf2[k * W2 + g] = suf2[(k + 1) * W2 + g] + b[ni];
          }
        }
      }
    };
    // 剩餘格能拿的加成上界：未使用的快照裡前 (n−k) 名的和（快照不能重複，比「每格各取最大」緊）
    const bonusPool = wi > 0 ? [...new Map(rows.flat().filter((x) => x.sid != null && x.bi > 0).map((x) => [x.sid, x.bi]))].sort((a, b) => b[1] - a[1]) : [];
    const restBonus = (k) => {
      let s2 = 0;
      let left = n - k;
      for (const [sid, b] of bonusPool) {
        if (left <= 0) break;
        if (used.has(sid)) continue;
        s2 += b;
        left--;
      }
      return Math.min(s2, sufBi[k]);
    };
    const jointFeasible = (k, A, Qfix, sums, Bi, biMax) => {
      if (!suf1) prepareCerts();
      const off = k * NL * NN;
      for (let t = thrRows.length - 1; t >= 0; t--) {
        const [r, T] = thrRows[t];
        const needBi = needBonus(r, bp, biMax);
        if (needBi === Infinity) continue;
        if (!certsPass(off, T, A, Qfix, sums, Bi, needBi, needCount(t, bp, biMax))) continue;
        // 過得了整段，再把加成切成幾段各驗一次：加成只有 [b0, b1] 時，需要的順序種數照 b1 算（比照上限算的多）→ 緊很多
        const from = Math.max(needBi, Bi);
        const width = biMax - from;
        if (wi <= 0 || width < BONUS_PARTS) return true;
        for (let j = BONUS_PARTS - 1; j >= 0; j--) {
          const b0 = from + (width * j) / BONUS_PARTS;
          const b1 = from + (width * (j + 1)) / BONUS_PARTS;
          const N = needCount(t, bp, b1);
          if (N !== Infinity && certsPass(off, T, A, Qfix, sums, Bi, b0, N)) return true;
        }
      }
      return false;
    };
    /** 評價門檻 T、至少 N 種順序、加成至少 needBi：兩個證書都沒辦法排除時回傳 true */
    const certsPass = (off, T, A, Qfix, sums, Bi, needBi, N) => {
      const Qperm = nthLargest(sums, N) * (1 + 1e-12);
      const rhs0 = 2 * Math.sqrt(T);
      for (let li = 0; li < NL; li++) {
        const lam = lams[li];
        const pa = lam * (P0 + A);
        for (let ni = 0; ni < NN; ni++) {
          const nu = NUS[ni];
          if (nu > 0 && needBi <= Bi) break; // 加成已經夠，ν 只會讓證書變鬆
          const rhs = rhs0 + nu * (needBi - Bi) - pa;
          const g = off + li * NN + ni;
          if (Qfix / lam + suf1[g] < rhs || Qperm / lam + suf2[g] < rhs) return false;
        }
      }
      return true;
    };
    const pick = new Array(n).fill(null);
    const used = new Set();
    const reqList = [...requiredSnaps].filter((s) => !fixedPairSids.has(s));
    let reqLeft = reqList.length;
    let localBest = null;
    let local = 0;
    let stop = false;
    const dfs = (k, A, Bi, qfix) => {
      if (exhausted || stop) return;
      if (reqLeft > n - k) return;
      if (++local > limit) {
        stop = true;
        return;
      }
      if (countNodes && ++nodes > maxNodes) {
        exhausted = true;
        return;
      }
      const P = P0 + A + sufA[k];
      const bi = Bi + (wi > 0 ? restBonus(k) : 0);
      const sums = permBuf[k];
      let qmax = 0;
      for (let p = 0; p < NP; p++) if (sums[p] > qmax) qmax = sums[p];
      // 便宜的上界（最好的順序）→ 證書 → 120 種順序的期望上界
      if (gain(toRank(Math.round(c * P * qmax * (1 + 1e-12))), bp, bi) <= best.v + 1e-9) return;
      if (k < n && !jointFeasible(k, A, qfix, sums, Bi, bi)) return;
      if (expUbSums(P, sums, qmax, bp, bi) <= best.v + 1e-9) return;
      if (k === n) {
        if (reqLeft) return;
        leaves++;
        const v = exactGain(...expRanks(P0 + A, U), bp, Bi); // k===n 時 U 就是實際值（不套 mix 的上界）
        if (v > best.v + 1e-9) {
          localBest = { v, sids: pick.slice() };
          best = { v, team: null, label: '搜尋' };
        }
        return;
      }
      const slot = order[k];
      const top = uMax[slot];
      const pos = POS[slot];
      const next = permBuf[k + 1];
      let lastU = null;
      for (const x of rows[slot]) {
        if (x.sid != null && used.has(x.sid)) continue;
        const isReq = x.sid != null && requiredSnaps.has(x.sid) && !fixedPairSids.has(x.sid);
        if (x.sid != null) used.add(x.sid);
        if (isReq) reqLeft--;
        pick[slot] = x.sid;
        U[slot] = x.u;
        if (lastU !== x.u) {
          for (let p = 0; p < NP; p++) next[p] = sums[p] + (x.u[pos[p]] - top[pos[p]]);
          lastU = x.u;
        }
        dfs(k + 1, A + x.a, Bi + x.bi, qfix + x.qm);
        U[slot] = top;
        if (isReq) reqLeft++;
        if (x.sid != null) used.delete(x.sid);
        pick[slot] = null;
      }
    };
    dfs(0, 0, 0, base);
    return { found: localBest, done: !stop && !exhausted };
  };

  const materialize = (members, sids) => {
    const slots = Array(5);
    slots[LEADER_SLOT] = { cardId: members[0], snapId: sids[0] ?? null };
    for (let j = 0; j < 4; j++) slots[NON_LEADER[j]] = { cardId: members[j + 1], snapId: sids[j + 1] ?? null };
    return { slots, leaderSlot: LEADER_SLOT };
  };

  // 同樣五張卡換隊長只會改變綜合力（技能權重和加成都不變），所以只需要看綜合力最高的隊長；一樣高時取排在前面的
  const cardOrder = new Map(cardIds.map((id, i) => [id, i]));
  const bestLeader = (members) => {
    let win = null;
    for (const id of members) {
      const p = model.teamPower(id, members);
      if (!win || p > win.p || (p === win.p && cardOrder.get(id) < cardOrder.get(win.id))) win = { id, p };
    }
    return win;
  };
  const bpOf = (members) => (trackPoint ? members.reduce((s, id) => s + E.cards.get(id).bp, 0) : 0);

  // ---- 起始解再加強 ----
  // 先對幾組「好的 5 張卡」做快照指派（pt／獎章最佳隊的卡、分數最高隊、加成最高隊、目前的隊），再從「綜合力＋ν×加成」的各種取捨各挑幾組，
  // 最後從目前最佳的隊一次換一張卡往上爬。主迴圈一開始就有好的下界，剪得更多。不影響正確性（主迴圈仍會看過所有組合）。
  const triedSets = new Set();
  const trySet = (ids, limit) => {
    if (locked.some((id) => !ids.includes(id)) || ids.some((id) => !E.cards.has(id))) return;
    const key = [...ids].sort((a, b) => a - b).join(',');
    if (triedSets.has(key)) return;
    triedSets.add(key);
    const lead = bestLeader(ids);
    const members = [lead.id, ...ids.filter((id) => id !== lead.id)];
    const info = members.map(id => rowOf(id, members));
    const bp = bpOf(members);
    if (expUb(lead.p + info.reduce((s, x) => s + x.amax, 0), info.map((x) => x.uMax), bp, biUbGlobal) <= best.v + 1e-9) return;
    const r = assignSnaps(members, lead.p, bp, limit, false);
    if (r.found) best.team = materialize(members, r.found.sids);
  };
  const SEED_LIMIT = 4000;
  for (const t of [sub.point?.team, sub.item?.team, scoreBest.team, compare.bonusBest?.team, opts.currentTeam]) {
    if (t?.slots?.every((s) => s.cardId)) trySet(t.slots.map((s) => s.cardId), SEED_LIMIT * 5);
  }
  const charOf = (id) => idx.cards.get(id).characterId;
  const topT = thrRows.at(-1)?.[1] ?? 1;
  // 最高評價剛好到門檻時 λ＝√(Q/P)＝√T/P；P 用目前最佳隊的綜合力估
  const jMain = lamIndex(Math.sqrt(topT) / Math.max(1, compare.scoreBest?.eval.power.total ?? 1e6));
  if (new Set(locked.map(charOf)).size === locked.length) {
    const memo = new Map();
    for (const leaderId of cardIds) {
      const lam = lamAt(jMain);
      for (let ni = 0; ni < NN; ni++) {
        for (const beta of trackPoint ? [0, 0.5, 1, 2, 4] : [0]) {
          // pt 加成（卡）用和快照一樣的尺度取捨
          const w = (id) => lam * model.upperMemberPower(id, leaderId) + certRow(rowOf(id), 1, jMain)[ni] + beta * nuBase * 4 * E.cards.get(id).bp;
          const must = [...new Set([leaderId, ...locked])];
          if (must.length > 5 || new Set(must.map(charOf)).size !== must.length) continue;
          const usedCh = new Set(must.map(charOf));
          const ids = [...must];
          for (const id of cardIds.map((x) => [x, w(x)]).sort((a, b) => b[1] - a[1]).map((x) => x[0])) {
            if (ids.length >= 5) break;
            if (usedCh.has(charOf(id))) continue;
            usedCh.add(charOf(id));
            ids.push(id);
          }
          if (ids.length < 5) continue;
          const tag = `${ni}|${beta}`;
          if (!memo.has(tag)) memo.set(tag, []);
          memo.get(tag).push({ ids, w: ids.reduce((s, id) => s + w(id), 0) });
        }
      }
    }
    for (const list of memo.values()) for (const x of list.sort((a, b) => b.w - a.w).slice(0, 4)) trySet(x.ids, SEED_LIMIT);
    for (let round = 0; round < 6 && best.team; round++) {
      const from = best.v;
      const cur = best.team.slots.map((s) => s.cardId);
      for (let i = 0; i < 5; i++) {
        if (locked.includes(cur[i])) continue;
        const rest = cur.filter((_, j) => j !== i);
        for (const id of cardIds) if (!rest.some((x) => charOf(x) === charOf(id))) trySet([...rest, id], SEED_LIMIT);
      }
      if (best.v <= from + 1e-9) break;
    }
  }
  const heuristicValue = reportedBest();

  // ---- 主迴圈：列舉隊長＋4 名隊員 ----
  // 每組卡先只看 FIRST_PASS 個節點，看不完的記下來，全部掃過一遍（目前最佳已經很好）之後再補完。
  // 不然幾組難的卡會先把節點預算吃光，後面的卡組連看都沒看到。
  const FIRST_PASS = 1500;
  const hard = [];
  const G = NL * NN;
  const lamsMain = LAM_OFFSETS.map((d) => lamAt(jMain + d));
  for (const leaderId of cardIds) {
    const L = idx.cards.get(leaderId);
    if (locked.some((id) => id !== leaderId && idx.cards.get(id).characterId === L.characterId)) continue;
    const required = locked.filter((id) => id !== leaderId);
    if (required.length > 4) continue; // 鎖了 5 張卡時隊長只能是其中一張
    const mk = (id) => {
      const row = rowOf(id);
      const own = model.upperMemberPower(id, leaderId);
      // 證書的每張卡份量：λ·(這張卡的綜合力上界) ＋ max_快照(λa + q/λ + ν·bi)
      const w = new Float64Array(G);
      for (let l = 0; l < NL; l++) {
        const t = certRow(row, 1, jMain + LAM_OFFSETS[l]);
        for (let ni = 0; ni < NN; ni++) w[l * NN + ni] = lamsMain[l] * own + t[ni];
      }
      return { id, ch: idx.cards.get(id).characterId, pu: own + row.amax, ua: Math.max(...row.uMax), bp: trackPoint ? E.cards.get(id).bp : 0, w };
    };
    const reqInfo = required.map(mk);
    if (new Set([L.characterId, ...reqInfo.map((x) => x.ch)]).size !== reqInfo.length + 1) continue;
    const lead = mk(leaderId);
    const pool = cardIds
      .filter((id) => id !== leaderId && !required.includes(id) && idx.cards.get(id).characterId !== L.characterId)
      .map(mk)
      .sort((a, b) => b.bp - a.bp || b.pu - a.pu);
    // 剩餘卡的前 4 名（各指標分開取，是上界）
    const topSuf = (key) => {
      const suf = new Array(pool.length + 1);
      suf[pool.length] = [];
      for (let i = pool.length - 1; i >= 0; i--) suf[i] = [pool[i][key], ...suf[i + 1]].sort((a, b) => b - a).slice(0, 4);
      return suf;
    };
    const sPu = topSuf('pu');
    const sUa = topSuf('ua');
    const sBp = topSuf('bp');
    // 證書份量也一樣：sW[(i·5＋m)·G＋g]＝pool[i..] 裡第 g 組 (λ, ν) 最大的 m 個之和
    const sW = new Float64Array((pool.length + 1) * 5 * G);
    {
      const top = new Float64Array(4 * G).fill(-Infinity); // top[m·G＋g]＝第 m 大
      for (let i = pool.length - 1; i >= 0; i--) {
        const w = pool[i].w;
        for (let g = 0; g < G; g++) {
          let v = w[g];
          let acc = 0;
          for (let m = 0; m < 4; m++) {
            const at = m * G + g;
            if (v > top[at]) {
              const t = top[at];
              top[at] = v;
              v = t;
            }
            acc += top[at];
            sW[(i * 5 + m + 1) * G + g] = acc;
          }
        }
      }
    }
    const sum = (arr, n) => arr.slice(0, n).reduce((s, x) => s + x, 0);
    // 選卡階段的聯合可行性：已選卡的份量＋剩餘前 left 名，對每個「還贏得了」的評價都要過得去
    const cardsFeasible = (w, from, left, bp) => {
      const off = (from * 5 + left) * G;
      for (let t = thrRows.length - 1; t >= 0; t--) {
        const needBi = needBonus(thrRows[t][0], bp, biUbGlobal);
        if (needBi === Infinity) continue;
        const rhs0 = 2 * Math.sqrt(thrRows[t][1]);
        let ok = true;
        for (let l = 0; l < NL && ok; l++) {
          const rhs = rhs0 - (jm * S) / lamsMain[l];
          for (let ni = 0; ni < NN; ni++) {
            const g = l * NN + ni;
            if (w[g] + sW[off + g] < rhs + NUS[ni] * needBi) {
              ok = false;
              break;
            }
          }
        }
        if (ok) return true;
      }
      return false;
    };
    const chosen = [...reqInfo];
    const usedCh = new Set([L.characterId, ...reqInfo.map((x) => x.ch)]);
    const wBuf = Array.from({ length: 6 }, () => new Float64Array(G));
    wBuf[chosen.length].set(lead.w);
    for (const x of reqInfo) for (let g = 0; g < G; g++) wBuf[chosen.length][g] += x.w[g];
    const dfs = (start) => {
      const need = 4 - chosen.length;
      if (need === 0) {
        const members = [leaderId, ...chosen.map((x) => x.id)];
        const bp = bpOf(members);
        const P0 = model.teamPower(leaderId, members);
        const info = members.map(id => rowOf(id, members));
        const Pub = P0 + info.reduce((s, x) => s + x.amax, 0);
        const ub = expUb(Pub, info.map((x) => x.uMax), bp, biUbGlobal);
        if (ub <= best.v + 1e-9) return;
        if (bestLeader(members).id !== leaderId) return;
        if (exhausted) {
          openUb = Math.max(openUb, ub);
          return;
        }
        const r = assignSnaps(members, P0, bp, FIRST_PASS);
        if (r.found) best.team = materialize(members, r.found.sids);
        if (!r.done) hard.push({ members, P0, bp, ub });
        return;
      }
      const w0 = wBuf[chosen.length];
      const w1 = wBuf[chosen.length + 1];
      for (let i = start; i <= pool.length - need; i++) {
        const cc = pool[i];
        if (usedCh.has(cc.ch)) continue;
        const pu = lead.pu + chosen.reduce((s, x) => s + x.pu, 0) + cc.pu + sum(sPu[i + 1], need - 1);
        const ua = lead.ua + chosen.reduce((s, x) => s + x.ua, 0) + cc.ua + sum(sUa[i + 1], need - 1);
        const bp = lead.bp + chosen.reduce((s, x) => s + x.bp, 0) + cc.bp + sum(sBp[i + 1], need - 1);
        const ub = vRank(pu, ua, bp, biUbGlobal);
        if (ub <= best.v + 1e-9) {
          // pool 依 pt 加成排序：之後的卡加成只會更小；綜合力／技能上界用「剩餘最大」所以這個判斷對之後的 i 也成立時才能 break
          const ubAny = vRank(lead.pu + chosen.reduce((s, x) => s + x.pu, 0) + sum(sPu[i], need), lead.ua + chosen.reduce((s, x) => s + x.ua, 0) + sum(sUa[i], need), bp, biUbGlobal);
          if (ubAny <= best.v + 1e-9) break;
          continue;
        }
        for (let g = 0; g < G; g++) w1[g] = w0[g] + cc.w[g];
        if (!cardsFeasible(w1, i + 1, need - 1, bp)) continue;
        if (exhausted) {
          openUb = Math.max(openUb, ub);
          continue;
        }
        chosen.push(cc);
        usedCh.add(cc.ch);
        dfs(i + 1);
        chosen.pop();
        usedCh.delete(cc.ch);
      }
    };
    dfs(0);
  }
  hard.sort((a, b) => b.ub - a.ub);
  for (const h of hard) {
    if (h.ub <= best.v + 1e-9) continue;
    if (!exhausted) {
      const r = assignSnaps(h.members, h.P0, h.bp);
      if (r.found) best.team = materialize(h.members, r.found.sids);
      if (r.done) continue;
    }
    openUb = Math.max(openUb, h.ub);
  }

  const proven = !exhausted;
  const team = best.team;
  const evBest = team ? ev(team) : null;
  const value = evBest ? valOf(evBest) : null;
  if (objective === 'point') openUb /= wp;
  const notes = [];
  notes.push(
    proven
      ? '卡與快照都是完整搜尋（分枝定界）：在模型內已證明沒有期望報酬更高的隊伍。'
      : `搜尋超過節點預算（${maxNodes.toLocaleString()}）而停止：目前最佳 ${value?.toFixed(2)}，沒搜完的部分上界 ${Math.max(openUb, value).toFixed(2)}。`,
  );
  notes.push('期望報酬＝120 種技能發動順序（等機率）的平均；評價依每種順序的分數與這首歌的門檻。');
  if (evBest && Math.abs(searchValue(evBest) - best.v) > 1e-6 * Math.max(1, Math.abs(best.v))) notes.push('內部檢查：搜尋中的值與完整計算不一致（程式錯誤），請回報。');
  const autoLoss = auto && evBest ? lossForPoint(evBest.value.point, norm.point) : null;
  return {
    team,
    eval: evBest,
    ...(autoLoss == null ? {} : { autoLoss, minPoint: pointFloor(norm.point, autoLoss), maxPoint: norm.point }),
    objective,
    mixWeight,
    value,
    norm,
    proven,
    upperBound: proven ? value : Math.max(openUb, value ?? -Infinity),
    compare,
    sub: objective === 'mix' ? sub : undefined,
    stats: { nodes, leaves, snapSearches, hard: hard.length, seedValue, heuristicValue, ms: Date.now() - t0 },
    notes,
  };
}
