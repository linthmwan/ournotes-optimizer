// 自動找最佳隊伍。
//
// 分數可以精確拆成 c × P × Q（c＝3×等級係數／換算音符數）：
//   P（綜合力）＝ 5 張卡的綜合力（含隊長技能，只看卡）＋ Σ 每格「卡×快照」的快照加成（快照％＋屬性連結，只看那張卡的基礎值）
//   Q（技能係數）＝ 判定倍率×連擊權重和 ＋ Σ 每格「卡×快照」的期望技能權重（發動順序隨機 → 每人落在每個時間窗的機率都是 1/5；
//                   快照的延長秒數、累加、GREAT→PERFECT 都只作用在裝備者自己的時間窗）
// 純團強化技能分兩套計算，搜尋上界用純團倍率，五人確定後依組成取值。
//
// 第一階段（分枝定界）：每張卡先假設配到「對它最有利的快照」（a、q 各取最大，不管快照能不能重複）→ 每組卡的分數上界；
//   列舉隊長＋4 名隊員，取上界最高的前 K 組。
// 第二階段（精確）：照上界由高到低，對每組卡做完整的快照指派（5 格 × 持有快照，不可重複；見 assignSnapsExact）。
//   一旦下一組卡的上界 ≤ 目前最佳的實際分數就停止 → 在模型內是最佳解（proven）。前 K 組都做完仍無法證明時把 K 加倍重跑。
// 規則假設：同一角色不能重複上場；同一張快照只能裝一次；隊長固定在中間（slot 2）。
// 舊版（第二階段貪婪）留在 optimize-legacy.js 只供測試對照。

import { cardLabel } from './gamedata.js?v=20261230-7';
import { resolveCard, resolveSnap, ownedCardIds, ownedSnapIds, characterCount, TOO_FEW_CHARACTERS } from './state.js?v=20261230-7';
import { computeTeamPower } from './power.js?v=20261230-7';
import { estimateScore, estimateScoreForOrder, hasBandLive, snapLiveEffects, SKILL_ORDERS } from './score.js?v=20261230-7';
import { LEADER_STAT_EFFECTS, anyTargetMatches, evalCondition, evalCumulativeCount } from './skills.js?v=20261230-7';

export const LEADER_SLOT = 2;
const R = 10000;
const NON_LEADER = [0, 1, 3, 4];

export function emptyTeam() {
  return { slots: Array.from({ length: 5 }, () => ({ cardId: null, snapId: null })), leaderSlot: LEADER_SLOT };
}

export function evaluateTeam(idx, state, team, song, pc, opts = {}) {
  const power = computeTeamPower(idx, state, team, song);
  const score = estimateScore(idx, state, team, pc, power, opts);
  return { power, score };
}

/** 只算綜合力的快速版本（不含 Snap），用來在搜尋中評估大量組合；結果與 computeTeamPower 一致。 */
export function makePowerModel(idx, state, song, ids, cardBoost) {
  // 每張卡：基礎值、與隊長無關的固定加成（樂曲、樂團道具、角色等級、總等級、T.G.W）
  const fake = (cardIds) => ({ slots: cardIds.map((id) => ({ cardId: id, snapId: null, statBonus: cardBoost && { card: cardBoost.get(id) } })), leaderSlot: 0 });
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
      const count = evalCumulativeCount(e.cumulative, { teamCards, leaderId });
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

// 每 1 綜合力、每 1 權重的基礎分（c）
const unitBase = (pc, idx) => (idx.scoring.noteScoreFactor * (pc.levelFactor ?? 1)) / (pc.divisor ?? pc.n);

/**
 * 「卡×快照」的貢獻表：a＝快照讓這張卡多出的綜合力（與樂曲、隊伍無關）；q＝這張卡（裝這張快照時）的期望技能權重（每 1 綜合力）。
 * a 只跟帳號狀態有關，可以跨樂曲共用（shared.a）；q 跟譜面有關，每次重算（以快照的技能效果特徵快取）。
 */
export function makePairTable(idx, state, pc, opts, cardIds, snapIds, shared) {
  const aCache = shared?.a ?? new Map();
  const qCache = shared?.q ?? new Map(); // q 跟譜面與 PERFECT 率／LIFE 有關：共用時呼叫端要確保是同一首、同條件
  const unit = { total: 1, unsupported: [] };
  const c = unitBase(pc, idx);
  // 挑戰演出的能力值加成要在每一項取整前套用。這兩張表與 aCache 都只限同活動、同卡庫。
  const one = (cardId, snapId) => ({
    slots: [{ cardId, snapId, statBonus: shared?.cardBoost && {
      card: shared.cardBoost.get(cardId), snap: shared.snapBoost.get(snapId),
    } }, ...Array.from({ length: 4 }, () => ({ cardId: null, snapId: null }))],
    leaderSlot: 0,
  });
  const basePower = new Map();
  const aOf = (cardId, snapId) => {
    const key = `${cardId}:${snapId}`;
    if (!aCache.has(key)) {
      if (!basePower.has(cardId)) basePower.set(cardId, computeTeamPower(idx, state, one(cardId, null), null).total);
      aCache.set(key, computeTeamPower(idx, state, one(cardId, snapId), null).total - basePower.get(cardId));
    }
    return aCache.get(key);
  };
  const sigCache = shared?.sig ?? new Map(); // 快照技能效果特徵：只跟快照（突破）與卡片的所屬條件有關
  const song = idx.songs.get(pc.musicId);
  const qOf = (cardId, snapId, mixed) => {
    let sig = 'none';
    if (snapId != null) {
      const sk = `${pc.musicId}:${cardId}:${snapId}`;
      sig = sigCache.get(sk);
      if (sig === undefined) {
        const rc = resolveCard(idx, state, cardId);
        const fx = snapLiveEffects(idx, resolveSnap(idx, state, snapId), rc.card, song);
        sig = JSON.stringify([fx.extendSec, fx.cumulative.map((x) => [x.every, x.value, x.max, x.seconds]), fx.convert.map((x) => [x.limit, x.seconds])]);
        sigCache.set(sk, sig);
      }
    }
    const key = `${cardId}|${mixed}|${sig}`;
    if (!qCache.has(key)) {
      let sum = 0;
      for (const order of SKILL_ORDERS.cyclic) {
        const r = estimateScoreForOrder(idx, state, one(cardId, snapId), pc, unit, mixed ? { ...opts, teamBandId: 0 } : opts, order);
        for (const w of r.windows) sum += w.extra ?? 0;
      }
      qCache.set(key, sum / SKILL_ORDERS.cyclic.length / c);
    }
    return qCache.get(key);
  };
  const table = new Map();
  function pairRow(id, mixed) {
    const q0 = qOf(id, null, mixed);
    const list = snapIds.map((sid) => ({ sid, a: aOf(id, sid), q: qOf(id, sid, mixed) - q0 }));
    let amax = 0;
    let qmax = 0;
    for (const x of list) {
      if (x.a > amax) amax = x.a;
      if (x.q > qmax) qmax = x.q;
    }
    return { q0, list, amax, qmax };
  }
  for (const id of cardIds) {
    const row = pairRow(id, false);
    if (hasBandLive(idx, id)) row.mixed = pairRow(id, true);
    table.set(id, row);
  }
  return table;
}

/**
 * 5 格卡固定時的最佳快照指派（精確）：maximize (P0 + Σa)(Q0 + Σq)，同一張快照不可重複。
 * 剪枝：被 ≥ 5 張快照在 a、q 兩項同時壓過的快照不可能出現在最佳解（其他 4 格最多用掉 4 張，總有一張更好的可換）。
 * 其餘用 DFS＋上界窮舉。
 * 鎖定：row.forcedSid＝這格（這張卡）一定裝這張快照；cons.required＝這些快照一定要裝上（哪格都可以）。
 *   剪枝在鎖定下仍成立（被壓過的快照換成沒被用掉的更好快照，不會破壞鎖定）；必裝的快照不剪。
 * @param rows [{ list: [{ sid, a, q }], forcedSid? }]（依格子順序）
 * @returns { sids: (snapId|null)[], P, Q } 或 null（鎖定條件無法同時滿足）
 */
export function assignSnapsExact(rows, P0, Q0, cons = {}) {
  const n = rows.length;
  const required = cons.required ?? new Set(); // 一定要裝上的快照（裝在哪格都可以）
  const forced = new Map(); // 列 → 固定的快照（鎖定「這張卡＋這張快照」）
  rows.forEach((r, i) => { if (r.forcedSid != null) forced.set(i, r.forcedSid); });
  const forcedSids = new Set(forced.values());
  const pruned = rows.map((r, i) => {
    if (forced.has(i)) return r.list.filter((x) => x.sid === forced.get(i));
    const L = r.list.filter((x) => !forcedSids.has(x.sid) && (x.a > 0 || x.q > 0 || required.has(x.sid)));
    return L.filter((x) => {
      if (required.has(x.sid)) return true; // 必裝的快照不能剪
      let dom = 0;
      for (const y of L) {
        if (y === x) continue;
        if (y.a >= x.a && y.q >= x.q && (y.a > x.a || y.q > x.q || y.sid < x.sid) && ++dom >= n) return false;
      }
      return true;
    }).sort((x, y) => y.a * Q0 + y.q * P0 - (x.a * Q0 + x.q * P0));
  });
  const reqList = [...required].filter((s) => !forcedSids.has(s));
  const order = [...Array(n).keys()].sort((i, j) => pruned[i].length - pruned[j].length);
  const sufA = new Array(n + 1).fill(0);
  const sufQ = new Array(n + 1).fill(0);
  for (let k = n - 1; k >= 0; k--) {
    const L = pruned[order[k]];
    sufA[k] = sufA[k + 1] + L.reduce((m, x) => Math.max(m, x.a), 0);
    sufQ[k] = sufQ[k + 1] + L.reduce((m, x) => Math.max(m, x.q), 0);
  }
  let best = { v: -Infinity, pick: null, A: 0, B: 0 };
  const pick = new Array(n).fill(null);
  const used = new Set();
  let reqLeft = reqList.length;
  const dfs = (k, A, B) => {
    if (reqLeft > n - k) return;
    if ((P0 + A + sufA[k]) * (Q0 + B + sufQ[k]) <= best.v) return;
    if (k === n) {
      if (reqLeft === 0) best = { v: (P0 + A) * (Q0 + B), pick: pick.slice(), A, B };
      return;
    }
    const slot = order[k];
    for (const x of pruned[slot]) {
      if (used.has(x.sid)) continue;
      const isReq = required.has(x.sid) && !forcedSids.has(x.sid);
      used.add(x.sid);
      if (isReq) reqLeft--;
      pick[slot] = x.sid;
      dfs(k + 1, A + x.a, B + x.q);
      if (isReq) reqLeft++;
      used.delete(x.sid);
      pick[slot] = null;
    }
    if (!forced.has(slot)) dfs(k + 1, A, B); // 這格不裝（持有快照不夠時才會選到）
  };
  dfs(0, 0, 0);
  if (!best.pick) return null; // 鎖定條件無法同時滿足
  return { sids: best.pick, P: P0 + best.A, Q: Q0 + best.B };
}

/**
 * 找最佳隊伍。
 * @param opts { lockedCardIds?, locks?: [{ cardId?, snapId? }]（鎖定：只有 cardId＝這張卡一定上場；只有 snapId＝這張快照一定裝上（哪格都可以）；
 *     兩者都有＝這張卡一定上場而且裝這張快照）, topK?（第一階段初始 K，預設 16）, maxTopK?（預設 512）, perfectRate?, lifeAtActivation?, useSnaps?, cardIds?, snapIds?,
 *   pairCache?: { a: Map, q?: Map, sig?: Map }（a：跨樂曲共用「卡×快照」綜合力表，帳號狀態不同時不可共用；q：技能權重表，只能在同一首、同條件內共用；
 *     sig：快照技能效果特徵，快照突破改變時要清掉那張快照）,
 *   topN?（另外回傳前 N 名，預設 1）, scoreFloor?（只找分數高於這個值的隊伍；找不到時 team＝null、belowFloor＝true。養成試算用：
 *   門檻設成目前最佳分數，搜尋會剪掉所有不可能超過的組合，結果仍然精確） }
 * @returns { team, power, score, proven, ranked?, stats, notes }
 */
export function optimizeTeam(idx, state, song, pc, opts = {}) {
  const t0 = Date.now();
  const locks = (opts.locks ?? []).filter((l) => l && (l.cardId != null || l.snapId != null));
  const lockedSnapIds = locks.filter((l) => l.snapId != null).map((l) => l.snapId);
  const snapIds = opts.useSnaps === false ? [] : [...new Set([...(opts.snapIds ?? ownedSnapIds(idx, state)), ...lockedSnapIds])];
  // 鎖定的卡和快照一樣，沒有持有也照鎖定編入（使用者想試這張卡），結果附說明
  const locked = [...new Set([...(opts.lockedCardIds ?? []), ...locks.filter((l) => l.cardId != null).map((l) => l.cardId)])].filter((id) => idx.cards.has(id)).slice(0, 5);
  const cardIds = [...new Set([...(opts.cardIds ?? ownedCardIds(idx, state)), ...locked])];
  const fixedPair = new Map(locks.filter((l) => l.cardId != null && l.snapId != null && snapIds.includes(l.snapId)).map((l) => [l.cardId, l.snapId]));
  const requiredSnaps = new Set(locks.filter((l) => l.cardId == null && l.snapId != null && snapIds.includes(l.snapId)).map((l) => l.snapId));
  const p = Math.max(0, Math.min(1, opts.perfectRate ?? 1));
  const greatPct = (idx.scoring.judgementPercent['4'] ?? 80) / 100;
  const jm = p + (1 - p) * greatPct;
  const S = pc.prefix[pc.n];
  const c = unitBase(pc, idx);
  const notes = [];
  if (characterCount(idx, cardIds) < 5) return { team: null, notes: [TOO_FEW_CHARACTERS], stats: { ms: Date.now() - t0 } };

  const model = makePowerModel(idx, state, song, cardIds);
  const pairs = makePairTable(idx, state, pc, opts, cardIds, snapIds, opts.pairCache);
  const topN = Math.max(1, opts.topN ?? 1);
  const floorV = opts.scoreFloor != null ? opts.scoreFloor / c : -Infinity;
  // 第二種上界（較緊）：對任何 λ>0，P·Q ≤ (λP + Q/λ)² / 4（算幾不等式），而 λP + Q/λ 可以逐格取「最好的快照」→ 每張卡一個線性上界 m。
  //   λ 取 √(Q̂/P̂)（P̂、Q̂ 是粗估的最佳隊伍量級；λ 取多少都成立，只影響鬆緊）。最後的上界取兩種的較小值。
  const roughP = [...cardIds].map((id) => model.upperMemberPower(id, id) + pairs.get(id).amax).sort((x, y) => y - x).slice(0, 5).reduce((s, x) => s + x, 0);
  const roughQ = jm * S + [...cardIds].map((id) => pairs.get(id).q0 + pairs.get(id).qmax).sort((x, y) => y - x).slice(0, 5).reduce((s, x) => s + x, 0);
  const lam = Math.sqrt(roughQ / roughP);
  const bandSkills = cardIds.some(id => pairs.get(id).mixed);
  const rowFor = (id, ids) => {
    const t = pairs.get(id);
    return t.mixed && ids.some(j => idx.cards.get(j).bandId !== idx.cards.get(id).bandId) ? t.mixed : t;
  };
  for (const t of pairs.values()) {
    if (t.mixed) t.mixed.m = t.mixed.list.reduce((m, x) => Math.max(m, lam * x.a + x.q / lam), 0);
    t.m = t.list.reduce((m, x) => Math.max(m, lam * x.a + x.q / lam), 0);
  }
  // 鎖定「卡＋快照」：那張卡只能配那張快照 → 上界也跟著收緊（仍然是上界）
  for (const [cid, sid] of fixedPair) {
    const t = pairs.get(cid);
    const x = t?.list.find((y) => y.sid === sid);
    if (!x) continue;
    if (t.mixed) t.mixed.forcedSid = sid;
    t.forcedSid = sid;
    t.amax = x.a;
    t.qmax = x.q;
    t.m = lam * x.a + x.q / lam;
  }

  // ---- 第一階段：分數上界的前 K 名 ----
  const stage1 = (topK) => {
    const best = [];
    const kth = () => Math.max(floorV, best.length < topK ? -Infinity : best[best.length - 1].ub);
    const push = (entry) => {
      let i = best.length;
      while (i > 0 && best[i - 1].ub < entry.ub) i--;
      best.splice(i, 0, entry);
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
      const mk = (id) => ({
        id,
        pu: model.upperMemberPower(id, leaderId) + pairs.get(id).amax,
        r: pairs.get(id).q0 + pairs.get(id).qmax,
        ch: model.info.get(id).card.characterId,
      });
      const pool = cardIds
        .filter((id) => id !== leaderId && model.info.get(id).card.characterId !== L.characterId && !required.includes(id))
        .map(mk)
        .sort((a, b) => b.pu - a.pu);
      const sufTopR = new Array(pool.length + 1);
      sufTopR[pool.length] = [];
      for (let i = pool.length - 1; i >= 0; i--) sufTopR[i] = [pool[i].r, ...sufTopR[i + 1]].sort((a, b) => b - a).slice(0, 4);
      const lead = mk(leaderId);
      const reqInfo = required.map(mk);
      if (new Set(reqInfo.map((x) => x.ch)).size !== reqInfo.length) continue;
      const chosen = [...reqInfo];
      const usedCh = new Set([L.characterId, ...reqInfo.map((x) => x.ch)]);
      const dfs = (start) => {
        const need = 4 - chosen.length;
        if (need === 0) {
          leaves++;
          const members = [leaderId, ...chosen.map((x) => x.id)];
          const P0 = model.teamPower(leaderId, members);
          const Pu = P0 + members.reduce((s, id) => s + pairs.get(id).amax, 0);
          const Qu = jm * S + lead.r + chosen.reduce((s, x) => s + x.r, 0);
          const lin = lam * P0 + jm * S / lam + members.reduce((s, id) => {
            const row = bandSkills ? rowFor(id, members) : pairs.get(id);
            return s + row.q0 / lam + row.m;
          }, 0);
          const ub = Math.min(Pu * Qu, (lin * lin) / 4);
          if (ub > kth()) {
            const slots = Array(5);
            slots[LEADER_SLOT] = leaderId;
            for (let j = 0; j < 4; j++) slots[NON_LEADER[j]] = chosen[j].id;
            push({ ub, slots, P0 });
          }
          return;
        }
        for (let i = start; i <= pool.length - need; i++) {
          const cc = pool[i];
          if (usedCh.has(cc.ch)) continue;
          // 上界：P 取已選 + 接下來最大的 need 張；Q 取已選與剩餘中最大的權重
          let pu = lead.pu + chosen.reduce((s, x) => s + x.pu, 0) + cc.pu;
          for (let j = i + 1, taken = 0; j < pool.length && taken < need - 1; j++) {
            pu += pool[j].pu;
            taken++;
          }
          const rs = [...chosen.map((x) => x.r), cc.r, ...sufTopR[i + 1]].sort((a, b) => b - a).slice(0, 4);
          const qu = jm * S + lead.r + rs.reduce((s, r) => s + r, 0);
          if (pu * qu <= kth()) break; // pool 依 pu 排序，之後只會更小
          chosen.push(cc);
          usedCh.add(cc.ch);
          dfs(i + 1);
          chosen.pop();
          usedCh.delete(cc.ch);
        }
      };
      dfs(0);
    }
    return { best, leaves, leadersTried };
  };

  // ---- 第二階段：依上界順序做精確快照指派，直到下一組的上界 ≤ 目前第 topN 名 ----
  let topK = Math.max(opts.topK ?? 16, topN * 2);
  const maxTopK = opts.maxTopK ?? 512;
  let s1;
  let ranked;
  let proven = false;
  let examined = 0;
  for (;;) {
    s1 = stage1(topK);
    ranked = [];
    examined = 0;
    const nth = () => Math.max(floorV, ranked.length < topN ? -Infinity : ranked[topN - 1].v);
    let stopped = false;
    for (const cand of s1.best) {
      if (cand.ub <= nth()) {
        stopped = true;
        break;
      }
      examined++;
      const rows = cand.slots.map(id => rowFor(id, cand.slots));
      const Q0 = jm * S + rows.reduce((s, row) => s + row.q0, 0);
      const res = assignSnapsExact(rows, cand.P0, Q0, { required: requiredSnaps });
      if (!res) continue; // 這組卡無法滿足快照鎖定
      const entry = { v: res.P * res.Q, slots: cand.slots, sids: res.sids };
      if (entry.v <= floorV) continue;
      let i = ranked.length;
      while (i > 0 && ranked[i - 1].v < entry.v) i--;
      ranked.splice(i, 0, entry);
    }
    // 證明：下一組的上界不如第 topN 名，或第一階段已經列出所有組合（不足 K 組）
    if (stopped || s1.best.length < topK) {
      proven = true;
      break;
    }
    if (topK >= maxTopK) break;
    topK *= 2;
  }

  let evaluations = 0;
  let mismatch = 0;
  const out = ranked.slice(0, topN).map((r) => {
    const team = { slots: r.slots.map((id, i) => ({ cardId: id, snapId: r.sids[i] ?? null })), leaderSlot: LEADER_SLOT };
    const ev = evaluateTeam(idx, state, team, song, pc, opts);
    evaluations++;
    // 自我檢查：拆解 c·P·Q 必須等於引擎的實際計算
    //   （estimateScore 的 total 是 5 種輪轉的平均並四捨五入；rawTotal 只是其中一種順序，不能拿來比）
    if (Math.abs(ev.score.total - c * r.v) > 1) mismatch++;
    return { team, ...ev };
  });
  const winner = out[0] ?? null;
  if (snapIds.length) notes.push(proven ? '卡與快照都是完整搜尋：在模型內已證明沒有更好的組合。' : `搜尋到上限（前 ${topK} 組卡）仍無法證明最佳，結果可能不是最佳。`);
  notes.push('分數是 120 種技能發動順序的平均（實際每場會隨機浮動）；隊長固定在中間。');
  for (const id of locked) {
    if (resolveCard(idx, state, id).owned) continue;
    const { owned, ...growth } = state?.cards?.[id] ?? {};
    notes.push(`鎖定的${cardLabel(idx, idx.cards.get(id))}未持有，分數以${Object.keys(growth).length ? '目前填寫的養成' : '滿等、滿突破'}計算。`);
  }
  if (mismatch) notes.push(`內部檢查：${mismatch} 支隊伍的拆解分數與引擎不一致（程式錯誤），請回報。`);
  return {
    team: winner?.team ?? null,
    power: winner?.power ?? null,
    score: winner?.score ?? null,
    belowFloor: !winner && opts.scoreFloor != null,
    proven,
    ranked: opts.topN ? out.map((x) => ({ team: x.team, power: x.power, score: x.score })) : undefined,
    stats: { leadersTried: s1.leadersTried, leaves: s1.leaves, candidates: s1.best.length, examined, topK, evaluations, mismatch, ms: Date.now() - t0 },
    notes,
  };
}
