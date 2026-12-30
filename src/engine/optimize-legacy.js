// 【舊版，只供測試對照】2026-11-28 改版前的自動編隊（第二階段 Snap 用貪婪法）。
// 新版見 optimize.js；tests/optimize.test.mjs 用這份證明新版在所有 EXPERT 譜面上不比舊版差。
// 原始說明：
//
// 第一階段（精確）：不考慮 Snap，列舉隊長 + 分枝定界（branch & bound），找出分數最高的前 K 支隊伍。
//   分數可以拆成「綜合力 P × 技能係數 Q」。演出技能的發動順序是隨機的（120 種等機率），
//   期望值下每位成員落在每個時間窗的機率都是 1/5 → Q = 基礎 + Σ 成員的（技能倍率 × 5 個時間窗的平均權重）。
//   所以成員的站位不影響分數（隊長只影響隊長技能，也就是 P）。
// 第二階段（近似）：對前 K 支隊伍用貪婪法分配 Snap，取最高分。
//
// 規則假設：同一角色不能重複上場；隊長固定在中間（slot 2）。

import { resolveCard, ownedCardIds, ownedSnapIds } from './state.js?v=20261230-7';
import { computeTeamPower } from './power.js?v=20261230-7';
import { estimateScore, liveSkillRates, windowRange } from './score.js?v=20261230-7';
import { LEADER_STAT_EFFECTS, anyTargetMatches, evalCondition, evalCumulativeCount } from './skills.js?v=20261230-7';

const LEADER_SLOT = 2;
const R = 10000;
const NON_LEADER = [0, 1, 3, 4];

function evaluateTeam(idx, state, team, song, pc, opts = {}) {
  const power = computeTeamPower(idx, state, team, song);
  const score = estimateScore(idx, state, team, pc, power, opts);
  return { power, score };
}

/** 只算綜合力的快速版本（不含 Snap），用來在搜尋中評估大量組合；結果與 computeTeamPower 一致。 */
function makePowerModel(idx, state, song, ids) {
  // 每張卡：基礎值、與隊長無關的固定加成（樂曲、樂團道具、角色等級、總等級、T.G.W）
  const fake = (cardIds) => ({ slots: cardIds.map((id) => ({ cardId: id, snapId: null })), leaderSlot: 0 });
  const info = new Map();
  for (const id of ids) {
    const rc = resolveCard(idx, state, id);
    // 用「自己當隊長但不吃隊長技能」的方式取出固定加成：直接呼叫 computeTeamPower 再扣掉 leader 項
    const pw = computeTeamPower(idx, state, fake([id]), song).members[0];
    // 每一項加成各自取整後相加，所以這裡直接存「與隊長無關的加成量」，隊長技能另外算
    const staticAmount = [0, 1, 2].map((i) => pw.bonuses.filter((b) => b.key !== 'leader').reduce((s, b) => s + b.stats[i], 0));
    info.set(id, { rc, card: rc.card, base: pw.base, staticAmount });
  }
  // 隊長技能的展開
  const leaderCache = new Map();
  function leaderEffects(leaderId) {
    if (leaderCache.has(leaderId)) return leaderCache.get(leaderId);
    const rc = info.get(leaderId).rc;
    const lvl = idx.curves.cardRank[rc.card.rankGroup]?.[rc.rank]?.leaderSkillLevel ?? 1;
    const effects = idx.skills.leader[rc.card.leaderSkillId]?.levels[lvl]?.effects ?? [];
    const fixed = []; // 不依組成的
    const dynamic = []; // 依組成（條件或累加）
    for (const e of effects) {
      const def = LEADER_STAT_EFFECTS[e.type];
      if (!def) continue;
      if (e.condition || e.cumulative) dynamic.push({ ...e, def });
      else fixed.push({ ...e, def });
    }
    const perMember = new Map();
    for (const id of ids) {
      const card = info.get(id).card;
      const r = [0, 0, 0];
      for (const e of fixed) if (anyTargetMatches(e.targets, card) === true) for (let i = 0; i < 3; i++) if (e.def.stat === null || e.def.stat === i) r[i] += e.value;
      perMember.set(id, r);
    }
    // 依組成的效果最多能加多少（上界用）
    const dynMax = [0, 0, 0];
    for (const e of dynamic) {
      const m = e.value * (e.cumulative?.max ?? 1);
      for (let i = 0; i < 3; i++) if (e.def.stat === null || e.def.stat === i) dynMax[i] += m;
    }
    const v = { perMember, dynamic, dynMax };
    leaderCache.set(leaderId, v);
    return v;
  }
  function memberPower(id, leaderId, extraRate) {
    const m = info.get(id);
    const lr = leaderEffects(leaderId).perMember.get(id);
    let s = 0;
    for (let i = 0; i < 3; i++) s += m.base[i] + m.staticAmount[i] + Math.floor((m.base[i] * (lr[i] + extraRate[i])) / R);
    return s;
  }
  function teamPower(leaderId, memberIds) {
    const le = leaderEffects(leaderId);
    const teamCards = memberIds.map((id) => info.get(id).card);
    const dyn = [0, 0, 0];
    const dynPerMember = new Map(memberIds.map((id) => [id, [0, 0, 0]]));
    for (const e of le.dynamic) {
      const ok = evalCondition(e.condition, { teamCards });
      if (!ok) continue;
      const count = evalCumulativeCount(e.cumulative, { teamCards });
      if (!count) continue;
      for (const id of memberIds) {
        if (anyTargetMatches(e.targets, info.get(id).card) !== true) continue;
        const r = dynPerMember.get(id);
        for (let i = 0; i < 3; i++) if (e.def.stat === null || e.def.stat === i) r[i] += e.value * count;
      }
    }
    let total = 0;
    for (const id of memberIds) total += memberPower(id, leaderId, dynPerMember.get(id) ?? dyn);
    return total;
  }
  function upperMemberPower(id, leaderId) {
    return memberPower(id, leaderId, leaderEffects(leaderId).dynMax);
  }
  return { info, teamPower, upperMemberPower };
}

/**
 * 找最佳隊伍。
 * @param opts { lockedCardIds?: number[], topK?: number, perfectRate?: number, lifeAtActivation?: number, useSnaps?: boolean, cardIds?: number[], snapIds?: number[] }
 * @returns { team, power, score, stats: { leadersTried, leaves, evaluations, ms }, notes: string[] }
 */
export function optimizeTeamLegacy(idx, state, song, pc, opts = {}) {
  const t0 = Date.now();
  const cardIds = opts.cardIds ?? ownedCardIds(idx, state);
  const snapIds = opts.useSnaps === false ? [] : opts.snapIds ?? ownedSnapIds(idx, state);
  const locked = [...new Set(opts.lockedCardIds ?? [])].filter((id) => cardIds.includes(id)).slice(0, 5);
  const topK = opts.topK ?? 12;
  const p = Math.max(0, Math.min(1, opts.perfectRate ?? 1));
  const greatPct = (idx.scoring.judgementPercent['4'] ?? 80) / 100;
  const jm = p + (1 - p) * greatPct;
  const S = pc.prefix[pc.n];
  const notes = [];
  if (cardIds.length < 5) return { team: null, notes: ['持有的卡少於 5 張，無法組隊'], stats: { ms: Date.now() - t0 } };

  const model = makePowerModel(idx, state, song, cardIds);
  // 每張卡的技能係數：rate × 該時間窗的權重和（窗長取決於技能秒數；第一階段不含 Snap 延長）
  const rateOf = new Map();
  const secOf = new Map();
  for (const id of cardIds) {
    const live = liveSkillRates(idx, model.info.get(id).rc, opts);
    rateOf.set(id, (p * (live.all + live.perfect) + (1 - p) * greatPct * live.all) / R);
    secOf.set(id, live.seconds);
  }
  const wsCache = new Map();
  const windowSum = (k, sec) => {
    const key = `${k}:${sec}`;
    if (!wsCache.has(key)) {
      const w = windowRange(pc, k, sec);
      wsCache.set(key, pc.prefix[w.i1] - pc.prefix[w.i0]);
    }
    return wsCache.get(key);
  };
  // 期望技能係數：技能倍率 × 5 個時間窗的平均權重（發動順序隨機，每窗機率 1/5）
  const nWin = Math.min(5, pc.skillTimesMs.length);
  const vAvg = new Map();
  for (const id of cardIds) {
    let sum = 0;
    for (let k = 0; k < nWin; k++) sum += windowSum(k, secOf.get(id));
    vAvg.set(id, (rateOf.get(id) * sum) / 5);
  }

  // 前 K 名（以 P×Q 比較；P×Q×3/n 才是分數）
  const best = [];
  const kth = () => (best.length < topK ? -Infinity : best[best.length - 1].value);
  const push = (entry) => {
    best.push(entry);
    best.sort((a, b) => b.value - a.value);
    if (best.length > topK) best.pop();
  };

  let leaves = 0;
  let leadersTried = 0;
  for (const leaderId of cardIds) {
    const L = model.info.get(leaderId).card;
    if (locked.some((id) => id !== leaderId && model.info.get(id).card.characterId === L.characterId)) continue;
    leadersTried++;
    const required = locked.filter((id) => id !== leaderId);
    if (required.length > 4) continue;
    const pool = cardIds
      .filter((id) => id !== leaderId && model.info.get(id).card.characterId !== L.characterId && !required.includes(id))
      .map((id) => ({ id, pu: model.upperMemberPower(id, leaderId), r: vAvg.get(id), ch: model.info.get(id).card.characterId }))
      .sort((a, b) => b.pu - a.pu);
    // 後綴的前 4 大 rate（上界用）
    const sufTopR = new Array(pool.length + 1);
    sufTopR[pool.length] = [];
    for (let i = pool.length - 1; i >= 0; i--) sufTopR[i] = [pool[i].r, ...sufTopR[i + 1]].sort((a, b) => b - a).slice(0, 4);
    const leaderPU = model.upperMemberPower(leaderId, leaderId);
    const leaderQ = vAvg.get(leaderId);
    const reqInfo = required.map((id) => ({ id, pu: model.upperMemberPower(id, leaderId), r: vAvg.get(id), ch: model.info.get(id).card.characterId }));
    if (new Set(reqInfo.map((x) => x.ch)).size !== reqInfo.length) continue;

    const chosen = [...reqInfo];
    const usedCh = new Set([L.characterId, ...reqInfo.map((x) => x.ch)]);
    const dfs = (start) => {
      const need = 4 - chosen.length;
      if (need === 0) {
        leaves++;
        const members = [leaderId, ...chosen.map((x) => x.id)];
        const P = model.teamPower(leaderId, members);
        const Q = jm * S + leaderQ + chosen.reduce((s, x) => s + x.r, 0);
        const value = P * Q;
        if (value > kth()) {
          const slots = Array(5);
          slots[LEADER_SLOT] = leaderId;
          for (let j = 0; j < 4; j++) slots[NON_LEADER[j]] = chosen[j].id;
          push({ value, slots });
        }
        return;
      }
      for (let i = start; i <= pool.length - need; i++) {
        const c = pool[i];
        if (usedCh.has(c.ch)) continue;
        // 上界：P 取已選 + 接下來最大的 need 張；Q 取已選與剩餘中最大的 rate 配最大的窗
        let pu = leaderPU + chosen.reduce((s, x) => s + x.pu, 0) + c.pu;
        for (let j = i + 1, taken = 0; j < pool.length && taken < need - 1; j++) {
          pu += pool[j].pu;
          taken++;
        }
        const rs = [...chosen.map((x) => x.r), c.r, ...sufTopR[i + 1]].sort((a, b) => b - a).slice(0, 4);
        const qu = jm * S + leaderQ + rs.reduce((s, r) => s + r, 0);
        if (pu * qu <= kth()) break; // pool 依 pu 排序，之後只會更小
        chosen.push(c);
        usedCh.add(c.ch);
        dfs(i + 1);
        chosen.pop();
        usedCh.delete(c.ch);
      }
    };
    dfs(0);
  }

  // ---- 第二階段：Snap 分配（貪婪）＋重新排序 ----
  let evaluations = 0;
  const evalTeam = (team) => {
    evaluations++;
    return evaluateTeam(idx, state, team, song, pc, opts);
  };
  const toTeam = (slots, snapsBySlot = {}) => ({ slots: slots.map((id, i) => ({ cardId: id, snapId: snapsBySlot[i] ?? null })), leaderSlot: LEADER_SLOT });
  let winner = null;
  for (const cand of best) {
    let snapsBySlot = {};
    if (snapIds.length) {
      const baseScore = evalTeam(toTeam(cand.slots)).score.total;
      // 每個位置單獨試每張 Snap 的增益，留前 6 名
      const gains = [];
      for (let s = 0; s < 5; s++) {
        const list = snapIds
          .map((sid) => ({ s, sid, gain: evalTeam(toTeam(cand.slots, { [s]: sid })).score.total - baseScore }))
          .sort((a, b) => b.gain - a.gain)
          .slice(0, 6);
        gains.push(...list);
      }
      gains.sort((a, b) => b.gain - a.gain);
      const usedSnap = new Set();
      for (const g of gains) {
        if (snapsBySlot[g.s] !== undefined || usedSnap.has(g.sid) || g.gain <= 0) continue;
        snapsBySlot[g.s] = g.sid;
        usedSnap.add(g.sid);
      }
    }
    const team = toTeam(cand.slots, snapsBySlot);
    const r = evalTeam(team);
    if (!winner || r.score.total > winner.score.total) winner = { team, ...r };
  }
  if (snapIds.length) notes.push('Snap 分配用貪婪法（近似）：只保證隊伍成員的選擇在「不含 Snap」時是最佳的。');
  notes.push('分數是 120 種技能發動順序的平均（實際每場會隨機浮動）；隊長固定在中間。');
  return {
    team: winner?.team ?? null,
    power: winner?.power ?? null,
    score: winner?.score ?? null,
    candidates: best.length,
    stats: { leadersTried, leaves, evaluations, ms: Date.now() - t0 },
    notes,
  };
}
