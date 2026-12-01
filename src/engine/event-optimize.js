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

import { resolveCard, resolveSnap, ownedCardIds, ownedSnapIds } from './state.js';
import { computeTeamPower } from './power.js';
import { estimateScore, estimateScoreForOrder, snapLiveEffects, SKILL_ORDERS } from './score.js';
import { makePowerModel, optimizeTeam, LEADER_SLOT } from './optimize.js';
import { cardEventBonus, snapEventBonus, teamEventBonus, liveEventReward, scoreRankName } from './event.js';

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
function makeEventPairs(idx, state, pc, opts, event, cardIds, snapIds, cache) {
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
  const uOf = (cardId, snapId) => {
    let sig = 'none';
    if (snapId != null) {
      const fx = snapLiveEffects(idx, resolveSnap(idx, state, snapId), resolveCard(idx, state, cardId).card);
      sig = JSON.stringify([fx.extendSec, fx.cumulative.map((x) => [x.every, x.value, x.max, x.seconds]), fx.convert.map((x) => [x.limit, x.seconds])]);
    }
    const key = `${cardId}|${sig}`;
    if (!uCache.has(key)) uCache.set(key, orders.map((o, k) => (estimateScoreForOrder(idx, state, one(cardId, snapId), pc, unit, opts, o).windows[k].extra ?? 0) / c));
    return uCache.get(key);
  };
  const snapBonus = new Map(snapIds.map((sid) => [sid, snapEventBonus(idx, state, event, sid).value]));
  const cards = new Map();
  for (const id of cardIds) {
    const list = [{ sid: null, a: 0, u: uOf(id, null), bi: 0 }, ...snapIds.map((sid) => ({ sid, a: aOf(id, sid), u: uOf(id, sid), bi: snapBonus.get(sid) }))];
    const amax = Math.max(...list.map((x) => x.a));
    const uW = Array.from({ length: K }, (_, k) => Math.max(...list.map((x) => x.u[k])));
    cards.set(id, { id, bp: cardEventBonus(idx, state, event, id).value, list, amax, uW, uAll: Math.max(...uW) });
  }
  return { c, K, cards, snapBonus };
}

/**
 * 找活動報酬最高的隊伍。
 * @param opts { objective='point'|'item'|'mix', mixWeight=0.5, norm?（mix 用；省略時先各自求 pt 與獎章的最佳值）,
 *   locks?（同 optimizeTeam）, perfectRate?, lifeAtActivation?, boost=0（只影響顯示）, currentTeam?（使用者目前的隊，比較用）,
 *   maxNodes=400000（快照指派的節點預算；超過就停止並回報上界）, pairCache? }
 * @returns { team, eval, objective, value, proven, upperBound, compare: { scoreBest, bonusBest, current? }, norm?, stats, notes }
 */
export function optimizeEventTeam(idx, state, song, pc, event, opts = {}) {
  const t0 = Date.now();
  const objective = opts.objective ?? 'point';
  const mixWeight = opts.mixWeight ?? 0.5;
  let norm = opts.norm;
  const sub = {};
  if (objective === 'mix' && !norm) {
    sub.point = optimizeEventTeam(idx, state, song, pc, event, { ...opts, objective: 'point' });
    sub.item = optimizeEventTeam(idx, state, song, pc, event, { ...opts, objective: 'item' });
    norm = { point: sub.point.value, item: sub.item.value };
  }
  const { wp, wi } = objectiveWeights(event, objective, mixWeight, norm);
  const evalOpts = { perfectRate: opts.perfectRate, lifeAtActivation: opts.lifeAtActivation, boost: opts.boost ?? 0 };
  const ev = (team) => evaluateEventTeam(idx, state, team, song, pc, event, evalOpts);
  const valOf = (e) => wp * e.value.point + wi * e.value.item;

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
  const combine = (ept, eit, bp, bi) => {
    const vp = wp * ept * (1 + bp / R);
    const vi = wi * eit * (1 + bi / R);
    let v = vp + vi;
    if (capIt < Infinity) v = Math.min(v, vp + wi * capIt); // 只在 mix 用（wi＝0 時 0×∞ 會是 NaN）
    if (capPt < Infinity) v = Math.min(v, wp * capPt + vi);
    return v;
  };
  const gain = (r, bp, bi) => combine(ptOf(r), itOf(r), bp, bi);
  const exactGain = (ept, eit, bp, bi) => wp * ept * (1 + bp / R) + wi * eit * (1 + bi / R);
  const jm = judgeMul(idx, opts);
  const S = pc.prefix[pc.n];
  const model = makePowerModel(idx, state, song, cardIds);
  const E = makeEventPairs(idx, state, pc, opts, event, cardIds, snapIds, opts.pairCache);
  const { c, K } = E;
  const topSnapBonus = [...E.snapBonus.values()].sort((a, b) => b - a).slice(0, 5).reduce((s, x) => s + x, 0);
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
    const v = valOf(e);
    if (v > best.v + 1e-9 && feasible(team)) best = { v, team, label };
    return { team, eval: e, value: v };
  };
  const optBase = { perfectRate: opts.perfectRate, lifeAtActivation: opts.lifeAtActivation, pairCache: opts.pairCache ? { a: opts.pairCache.a } : undefined, cardIds, snapIds };
  const scoreBest = optimizeTeam(idx, state, song, pc, { ...optBase, locks });
  const compare = { scoreBest: offer(scoreBest.team, '分數最高隊') };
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
  const bonusLocks = [...(wp > 0 ? bonusCards.map((cardId) => ({ cardId })) : []), ...(wi > 0 ? bonusSnaps.map((snapId) => ({ snapId })) : [])];
  compare.bonusBest = offer(bonusLocks.length ? withLocks(bonusLocks) : scoreBest.team, '加成最高隊');
  if (wp > 0 && wi > 0) {
    offer(withLocks(bonusCards.map((cardId) => ({ cardId }))), '加成卡');
    offer(withLocks(bonusSnaps.map((snapId) => ({ snapId }))), '加成快照');
  }
  if (opts.currentTeam?.slots?.every((s) => s.cardId)) compare.current = offer(opts.currentTeam, '目前的隊');
  const seedValue = best.v;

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

  // 快照指派（5 張卡固定）：members[i] 是第 i 格的卡
  const assignSnaps = (members, P0, bp) => {
    snapSearches++;
    const rows = members.map((id) => {
      const t = E.cards.get(id);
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
      return L.sort((x, y) => (wi > 0 ? y.bi - x.bi : 0) || y.a - x.a);
    });
    const order = [...rows.keys()].sort((i, j) => rows[i].length - rows[j].length);
    const n = rows.length;
    // 剩餘格的上界
    const sufA = new Array(n + 1).fill(0);
    const sufBi = new Array(n + 1).fill(0);
    for (let k = n - 1; k >= 0; k--) {
      sufA[k] = sufA[k + 1] + Math.max(...rows[order[k]].map((x) => x.a));
      sufBi[k] = sufBi[k + 1] + Math.max(...rows[order[k]].map((x) => x.bi));
    }
    const uMax = rows.map((L) => Array.from({ length: K }, (_, k) => Math.max(...L.map((x) => x.u[k]))));
    for (const L of rows) for (const x of L) x.qm ??= Math.max(...x.u);
    // 聯合可行性（Lagrange 證書）：要贏過目前最佳，某個評價 r 必須「最好的順序分數 ≥ 門檻」而且「加成 ≥ 那個評價需要的量」同時成立。
    //   P·Q ≥ T ⇒ λP + Q/λ ≥ 2√T（算幾）；加成 ≥ B。兩式相加（ν ≥ 0）：λP + Q/λ + ν·加成 ≥ 2√T + νB。
    //   左邊 ≤ 已定的部分 ＋ Σ 剩餘每格 max_x(λa + q/λ + ν·bi)（不管快照重複，是上界）。某組 (λ, ν) 讓不等式不可能成立 → r 不可行。
    //   證書 1：Q 的上界用「每人最好的時間窗」相加，可以和快照的技能權重一起取捨（λa + q/λ + ν·bi）。
    //   證書 2：Q 的上界用「120 種順序裡最好的一種」（已定的格用實際值、其餘用每個時間窗的最大值），比證書 1 緊很多，
    //           但每格只剩 λa + ν·bi 可以取捨。兩個證書任一成立就不可行。
    const permQ = () => {
      let best2 = 0;
      for (const o of PERMS) {
        let q = 0;
        for (let k = 0; k < K; k++) q += U[o[k]][k];
        if (q > best2) best2 = q;
      }
      return best2;
    };
    const U = uMax.map((r) => r.slice());
    const lamBase = Math.sqrt((jm * S + permQ()) / (P0 + sufA[0]));
    const LAMS = [0.7, 0.85, 1, 1.2, 1.4].map((x) => x * lamBase);
    const thrRows = (idx.songs.get(song.id)?.scoreRanks ?? []).map(([r, need]) => [r, (need - 0.5) / c]);
    const nuBase = (2 * Math.sqrt(Math.max(...thrRows.map((x) => x[1]), 1))) / (5 * R);
    const NUS = [0, 0.25, 0.5, 1, 2, 4, 8, 16, 32, 64].map((x) => x * nuBase);
    const M1 = rows.map((L) => LAMS.map((lam) => NUS.map((nu) => Math.max(...L.map((x) => lam * x.a + x.qm / lam + nu * x.bi)))));
    const M2 = rows.map((L) => LAMS.map((lam) => NUS.map((nu) => Math.max(...L.map((x) => lam * x.a + nu * x.bi)))));
    // 剩餘格能拿的加成上界：未使用的快照裡前 (n−k) 名的和（快照不能重複，比「每格各取最大」緊）
    const bonusPool = [...new Map(rows.flat().filter((x) => x.sid != null && x.bi > 0).map((x) => [x.sid, x.bi]))].sort((a, b) => b[1] - a[1]);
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
    const jointFeasible = (k, A, Qfix, Bi) => {
      const restBi = wi > 0 ? restBonus(k) : 0;
      let Qperm = null;
      for (const [r, T] of thrRows) {
        if (gain(r, bp, Bi + restBi) <= best.v + 1e-9) continue; // 加成全拿也贏不了
        // 這個評價需要的最小加成
        const baseG = wp * ptOf(r) * (1 + bp / R);
        let needBi = 0;
        // 要「嚴格大於」目前最佳；加成是整數（萬分比）→ 需要 floor(x)+1（加一點容差避免 391.49999… 這種浮點誤差）
        if (capIt < Infinity && baseG + wi * capIt <= best.v + 1e-9) continue; // pt 這邊不夠，獎章拿到最佳也贏不了
        const needOf = (other) => Math.max(0, Math.floor(((best.v - other) / (wi * itOf(r)) - 1) * R + 1e-6) + 1);
        if (wi > 0) needBi = Math.max(needOf(baseG), capPt < Infinity ? needOf(wp * capPt) : 0);
        else if (baseG <= best.v + 1e-9) continue;
        if (Bi + restBi < needBi) continue;
        Qperm ??= jm * S + permQ();
        const rhs0 = 2 * Math.sqrt(T);
        let feasible = true;
        for (let li = 0; li < LAMS.length && feasible; li++) {
          const lam = LAMS[li];
          for (let ni = 0; ni < NUS.length; ni++) {
            const nu = NUS[ni];
            if (nu > 0 && needBi <= Bi) break; // 加成已經夠，ν 只會讓證書變鬆
            const rhs = rhs0 + nu * needBi;
            let l1 = lam * (P0 + A) + Qfix / lam + nu * Bi;
            let l2 = lam * (P0 + A) + Qperm / lam + nu * Bi;
            for (let m = k; m < n; m++) {
              l1 += M1[order[m]][li][ni];
              l2 += M2[order[m]][li][ni];
            }
            if (l1 < rhs || l2 < rhs) {
              feasible = false;
              break;
            }
          }
        }
        if (feasible) return true;
      }
      return false;
    };
    const pick = new Array(n).fill(null);
    const used = new Set();
    const reqList = [...requiredSnaps].filter((s) => !fixedPairSids.has(s));
    let reqLeft = reqList.length;
    let localBest = null;
    const dfs = (k, A, Bi) => {
      if (exhausted) return;
      if (reqLeft > n - k) return;
      nodes++;
      if (nodes > maxNodes) {
        exhausted = true;
        return;
      }
      const P = P0 + A + sufA[k];
      const bi = Bi + (wi > 0 ? restBonus(k) : 0);
      if (k < n) {
        let qfix = jm * S;
        for (let m = 0; m < k; m++) qfix += Math.max(...U[order[m]]);
        if (!jointFeasible(k, A, qfix, Bi)) return;
      }
      // 便宜的上界（最好的順序）→ 再用 120 種順序的期望上界
      let qmax = 0;
      for (let m = 0; m < n; m++) qmax += Math.max(...U[m]);
      if (vRank(P, qmax, bp, bi) <= best.v + 1e-9) return;
      if (expUb(P, U, bp, bi) <= best.v + 1e-9) return;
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
      for (const x of rows[slot]) {
        if (x.sid != null && used.has(x.sid)) continue;
        const isReq = x.sid != null && requiredSnaps.has(x.sid) && !fixedPairSids.has(x.sid);
        if (x.sid != null) used.add(x.sid);
        if (isReq) reqLeft--;
        pick[slot] = x.sid;
        U[slot] = x.u;
        dfs(k + 1, A + x.a, Bi + x.bi);
        U[slot] = uMax[slot];
        if (isReq) reqLeft++;
        if (x.sid != null) used.delete(x.sid);
        pick[slot] = null;
      }
    };
    dfs(0, 0, 0);
    return localBest;
  };
  const fixedPairSids = new Set(fixedPair.values());

  const materialize = (members, sids) => {
    const slots = Array(5);
    slots[LEADER_SLOT] = { cardId: members[0], snapId: sids[0] ?? null };
    for (let j = 0; j < 4; j++) slots[NON_LEADER[j]] = { cardId: members[j + 1], snapId: sids[j + 1] ?? null };
    return { slots, leaderSlot: LEADER_SLOT };
  };

  // 起始解再加強：對幾組「好的 5 張卡」先做精確的快照指派（pt 最佳隊的卡、獎章最佳隊的卡、分數最高隊、目前的隊），
  // 讓主迴圈一開始就有好的下界，剪得更多。不影響正確性（主迴圈仍會看過所有組合）。
  const seedSets = [sub.point?.team, sub.item?.team, scoreBest.team, compare.bonusBest?.team, opts.currentTeam].filter((t) => t?.slots?.every((s) => s.cardId));
  for (const t of seedSets) {
    const leaderId = t.slots[t.leaderSlot ?? LEADER_SLOT].cardId;
    const members = [leaderId, ...t.slots.filter((_, i) => i !== (t.leaderSlot ?? LEADER_SLOT)).map((s) => s.cardId)];
    if (locked.some((id) => !members.includes(id)) || members.some((id) => !E.cards.has(id))) continue;
    const r = assignSnaps(members, model.teamPower(leaderId, members), members.reduce((s, id) => s + (wp > 0 ? E.cards.get(id).bp : 0), 0));
    if (r) best.team = materialize(members, r.sids);
    if (exhausted) break;
  }

  for (const leaderId of cardIds) {
    const L = idx.cards.get(leaderId);
    if (locked.some((id) => id !== leaderId && idx.cards.get(id).characterId === L.characterId)) continue;
    const required = locked.filter((id) => id !== leaderId);
    if (required.length > 4) continue; // 鎖了 5 張卡時隊長只能是其中一張
    const mk = (id) => {
      const t = E.cards.get(id);
      return { id, ch: idx.cards.get(id).characterId, pu: model.upperMemberPower(id, leaderId) + t.amax, ua: t.uAll, bp: wp > 0 ? t.bp : 0 };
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
    const sum = (arr, n) => arr.slice(0, n).reduce((s, x) => s + x, 0);
    const chosen = [...reqInfo];
    const usedCh = new Set([L.characterId, ...reqInfo.map((x) => x.ch)]);
    const dfs = (start) => {
      const need = 4 - chosen.length;
      if (need === 0) {
        const members = [leaderId, ...chosen.map((x) => x.id)];
        const bp = members.reduce((s, id) => s + (wp > 0 ? E.cards.get(id).bp : 0), 0);
        const P0 = model.teamPower(leaderId, members);
        const Pub = P0 + members.reduce((s, id) => s + E.cards.get(id).amax, 0);
        const U = members.map((id) => E.cards.get(id).uW);
        const ub = expUb(Pub, U, bp, biUbGlobal);
        if (exhausted) {
          openUb = Math.max(openUb, ub);
          return;
        }
        if (ub <= best.v + 1e-9) return;
        const r = assignSnaps(members, P0, bp);
        if (exhausted) openUb = Math.max(openUb, ub);
        if (r) best.team = materialize(members, r.sids);
        return;
      }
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

  const proven = !exhausted;
  const team = best.team;
  const evBest = team ? ev(team) : null;
  const value = evBest ? valOf(evBest) : null;
  const notes = [];
  notes.push(
    proven
      ? '卡與快照都是完整搜尋（分枝定界）：在模型內已證明沒有期望報酬更高的隊伍。'
      : `搜尋超過節點預算（${maxNodes.toLocaleString()}）而停止：目前最佳 ${value?.toFixed(2)}，沒搜完的部分上界 ${Math.max(openUb, value).toFixed(2)}。`,
  );
  notes.push('期望報酬＝120 種技能發動順序（等機率）的平均；評價依每種順序的分數與這首歌的門檻。');
  if (evBest && Math.abs(evBest.value.point * wp + evBest.value.item * wi - best.v) > 1e-6 * Math.max(1, Math.abs(best.v))) notes.push('內部檢查：搜尋中的值與完整計算不一致（程式錯誤），請回報。');
  return {
    team,
    eval: evBest,
    objective,
    mixWeight,
    value,
    norm,
    proven,
    upperBound: proven ? value : Math.max(openUb, value ?? -Infinity),
    compare,
    sub: objective === 'mix' ? sub : undefined,
    stats: { nodes, leaves, snapSearches, seedValue, ms: Date.now() - t0 },
    notes,
  };
}
