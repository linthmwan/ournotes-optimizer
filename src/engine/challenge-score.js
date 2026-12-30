// 活動 pt 和獎章都取到上限時，最大化 120 種技能順序的平均分。
// 先按角色分組（每人只能一張），快照則每張單獨一組。第 5 高是分界：
// 高於分界的組必選，等於分界的任選，組內所有同加成卡都保留。
import { makePairTable, makePowerModel, LEADER_SLOT } from './optimize.js?v=20261230-7';
import { challengeSong, teamStatBonus } from './event.js?v=20261230-7';

function maxPool(items) {
  const groups = new Map();
  for (const { group, b } of items) groups.set(group, Math.max(groups.get(group) ?? 0, b));
  const top = [...groups.values()].sort((a, b) => b - a).slice(0, 5);
  const cutoff = top[4] ?? 0;
  return {
    ids: items.filter(x => x.b >= cutoff && x.b === groups.get(x.group)).map(x => x.id),
    required: new Set([...groups].filter(([, b]) => b > cutoff).map(([group]) => group)),
    cap: top.reduce((s, x) => s + x, 0),
    cutoff,
  };
}

// 將卡和它的快照視為同一格。固定依角色排序，不依歌曲或搜尋順序排，隊長留在正中間。
export function orderEventTeam(idx, team) {
  if (!team || team.slots.length !== 5) return team;
  const slots = team.slots.filter((_, i) => i !== team.leaderSlot);
  const character = s => idx.cards.get(s.cardId)?.characterId ?? Infinity;
  slots.sort((a, b) => character(a) - character(b) || a.cardId - b.cardId);
  slots.splice(LEADER_SLOT, 0, team.slots[team.leaderSlot]);
  return { ...team, slots, leaderSlot: LEADER_SLOT };
}

export function searchChallengeScore(idx, state, event, songId, pc, opts, cardItems, snapItems, evaluate) {
  const cards = maxPool(cardItems);
  const snaps = maxPool(snapItems);
  const ch = id => idx.cards.get(id).characterId;
  const maxBonus = { point: cards.cap, item: snaps.cap };
  const { required } = snaps;
  const topNeed = Math.max(...idx.songs.get(songId).scoreRanks.map(([, need]) => need));
  const stat = slot => teamStatBonus(idx, state, { slots: [slot] }, event).slots[0];
  const cardBoost = new Map(cards.ids.map(cardId => [cardId, stat({ cardId }).card]));
  const snapBoost = new Map(snaps.ids.map(snapId => [snapId, stat({ snapId }).snap]));
  const model = makePowerModel(idx, state, challengeSong(idx, event, songId), cards.ids, cardBoost);
  const pairs = makePairTable(idx, state, pc, opts, cards.ids, snaps.ids, { cardBoost, snapBoost });
  const rows = [...pairs.values()].flatMap(r => r.mixed ? [r, r.mixed] : [r]);
  if (!snaps.cutoff) for (const r of rows) r.list.push({ sid: null, a: 0, q: 0 });
  const c = idx.scoring.noteScoreFactor * (pc.levelFactor ?? 1) / (pc.divisor ?? pc.n);
  const p = Math.max(0, Math.min(1, opts.perfectRate ?? 1));
  const baseQ = pc.prefix[pc.n] * (p + (1 - p) * ((idx.scoring.judgementPercent['4'] ?? 80) / 100));
  const stats = { nodes: 0, combos: 0, evaluated: 0 };
  const budget = opts.maxNodes ?? 2_000_000;
  let stopped = false, best = null;
  function visit() {
    if (stats.nodes >= budget) stopped = true;
    else stats.nodes++;
    return !stopped;
  }

  // 平均分 = c·P·Q。對任何 k > 0 都有 2√(k·P·Q) ≤ P+k·Q。
  // 對每張必裝快照，扣掉它比一般快照多出的最大貢獻，再整隊加回一次。
  // 如此單格取上界時，不會把同一張高加成快照重複算五次。
  function search(k, warmup) {
    const price = new Map();
    for (const row of rows) {
      const other = Math.max(...row.list.filter(x => !required.has(x.sid)).map(x => x.a + k * x.q));
      for (const x of row.list) if (required.has(x.sid))
        price.set(x.sid, Math.max(price.get(x.sid) ?? -Infinity, x.a + k * x.q - other));
    }
    for (const row of rows) {
      for (const x of row.list) x.w = x.a + k * x.q - (price.get(x.sid) ?? 0);
      row.list.sort((x, y) => y.w - x.w || x.sid - y.sid);
      row.ub = row.list[0].w + k * row.q0;
    }
    const constant = k * baseQ + [...price.values()].reduce((s, x) => s + x, 0);
    // 平均原始分低於 SS 門檻 − 0.5，至少有一個順序四捨五入後不到 SS。
    // 只比較能提高整數平均分的隊，留浮點容差。
    let limit = 2 * Math.sqrt(k * ((best ? best.eval.average + 0.5 : topNeed - 0.5) / c)) - 1e-5;
    const leaders = cards.ids.map(leader => {
      const member = id => {
        const r = pairs.get(id);
        return { id, group: ch(id), v: model.upperMemberPower(id, leader) + Math.max(r.ub, r.mixed?.ub ?? -Infinity) };
      };
      const pool = cards.ids.filter(id => ch(id) !== ch(leader)).map(member).sort((x, y) => y.v - x.v || x.id - y.id);
      const start = constant + member(leader).v;
      return { leader, pool, start, ub: start + pool.slice(0, 4).reduce((s, x) => s + x.v, 0) };
    }).sort((a, b) => b.ub - a.ub || a.leader - b.leader);

    const ids = [], assigned = [], taken = new Set();
    function assign() {
      stats.combos++;
      const P0 = model.teamPower(ids[0], ids);
      const mixed = ids.some(id => idx.cards.get(id).bandId !== idx.cards.get(ids[0]).bandId);
      const actual = ids.map(id => {
        const r = pairs.get(id);
        return mixed && r.mixed ? r.mixed : r;
      });
      const Q0 = baseQ + actual.reduce((s, r) => s + r.q0, 0);
      const ub = P0 + constant + actual.reduce((s, r) => s + r.ub, 0);
      function dfs(i, P, Q, bound, missing) {
        if (bound < limit || !visit()) return;
        if (i === 5) {
          if (missing || c * P * Q < (best ? best.eval.average + 0.5 : topNeed - 0.5) - 1e-6) return;
          const slots = ids.map((cardId, j) => ({ cardId, snapId: assigned[j] }));
          const team = orderEventTeam(idx, { slots, leaderSlot: 0 });
          const e = evaluate(team);
          stats.evaluated++;
          if (e.power.total !== P || Math.abs(e.average - c * P * Q) > 0.50001) {
            stopped = true; // 分解與完整引擎不符，不能用這個上界證明最佳
            return;
          }
          if (!e.allTop || e.bonus.point !== cards.cap || e.bonus.item !== snaps.cap) return;
          if (!best || e.average > best.eval.average) {
            best = { team, eval: e };
            limit = 2 * Math.sqrt(k * (e.average + 0.5) / c) - 1e-5;
          }
          return;
        }
        const list = actual[i].list;
        for (const x of list) {
          const next = bound - list[0].w + x.w;
          if (stopped || next < limit) break;
          const must = required.has(x.sid);
          if (taken.has(x.sid) || (!must && missing === 5 - i)) continue;
          assigned[i] = x.sid;
          if (x.sid != null) taken.add(x.sid);
          dfs(i + 1, P + x.a, Q + x.q, next, missing - Number(must));
          taken.delete(x.sid);
        }
      }
      dfs(0, P0, Q0, ub, required.size);
    }
    for (const { leader, pool, start, ub } of leaders) {
      if (stopped || ub < limit) break;
      const used = new Set([ch(leader)]);
      ids.length = 1;
      ids[0] = leader;
      function pick(from, partial, missing) {
        if (!visit()) return;
        const need = 5 - ids.length;
        if (!need) { if (!missing) assign(); return; }
        for (let i = from; i <= pool.length - need; i++) {
          let bound = partial;
          for (let j = 0; j < need; j++) bound += pool[i + j].v;
          if (stopped || bound < limit) break;
          const x = pool[i];
          const must = cards.required.has(x.group);
          if (used.has(x.group) || (!must && need === missing)) continue;
          used.add(x.group);
          ids.push(x.id);
          pick(i + 1, partial + x.v, missing - Number(must));
          ids.pop();
          used.delete(x.group);
          if (warmup) break;
        }
      }
      pick(0, start, cards.required.size - Number(cards.required.has(ch(leader))));
    }
  }

  const topFive = f => cards.ids.map(f).sort((a, b) => b - a).slice(0, 5).reduce((s, x) => s + x, 0);
  const roughP = topFive(id => model.upperMemberPower(id, id) + pairs.get(id).amax);
  const roughQ = baseQ + topFive(id => pairs.get(id).q0 + pairs.get(id).qmax);
  const k = roughP / roughQ;
  // 先試各隊長最有希望的四名隊友，再用較緊的上界完整搜尋。
  search(k, true);
  if (!stopped) search(best ? best.eval.power.total ** 2 * c / best.eval.average : k, false);
  return { best, maxBonus, stats, complete: !stopped };
}
