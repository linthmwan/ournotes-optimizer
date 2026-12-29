// 挑戰演出的編隊：找「一場挑戰演出的活動 pt 和活動獎章」最高的隊伍（docs/event.md）。
//
// 挑戰演出和一般演出不一樣的地方（event.js，2026-12-01 實打）：
//   - 報酬＝挑戰基礎值[評價] × 消耗倍率 × (1＋加成)。pt 的加成只看五張團員卡，獎章的加成只看五張快照。
//   - 團員卡和快照另有「能力值加成」，綜合力大約是平常的 1.7 倍，所以加成高的隊也很容易打到最高評價。
//   - 歌曲屬性用挑戰樂曲自己的設定；拿手樂曲照歌曲本身的標籤。
//
// 為什麼不用一般演出那套分枝定界：這裡的結構簡單得多。
//   報酬的上限＝最高評價的基礎值 × (1＋加成最高的五張卡) 和 (1＋加成最高的五張快照)。
//   卡管 pt、快照管獎章，互不相干，所以「加成最高的五張卡＋加成最高的五張快照」如果在全部 120 種技能發動順序
//   都打得到最高評價，它的 pt 和獎章就同時等於上限，不可能有更好的隊（proven）。
//   剩下的自由度（加成一樣的卡選哪張、哪張快照裝在誰身上、誰當隊長）只影響分數，用來把離門檻的餘裕拉到最大。
//   打不到最高評價時，改成在分數和加成之間取捨來找（不保證最佳，proven＝false）。
//
// 模型的限制（會寫進結果的 notes）：
//   - 挑戰演出的綜合力和遊戲完全相同（2026-12-06 六支隊伍、九項明細）；分數算法和一般演出相同，2026-12-06 用推薦隊實打並逐顆比對過（看過錄影的譜面誤差 0.1% 以內；還沒有起點表的譜面最多高估約 0.6%，D22）。
//   - 評價門檻假設跟一般演出同一張表（兩場實打都遠高於 SS 門檻，看不出來）。
//   所以「打得到最高評價」要看餘裕：最低的順序分數比門檻高多少。
// 規則假設同 optimize.js：同角色不重複、同一張快照只裝一次。

import { resolveCard, ownedCardIds, ownedSnapIds } from './state.js';
import { computeTeamPower } from './power.js?v=20261229-1';
import { cardEventBonus, snapEventBonus, teamEventBonus, challengeEventReward, challengeTeamPower, scoreRankName, teamStatBonus } from './event.js';
import { teamOrderScores } from './event-optimize.js?v=20261229-1';

const R = 10000;
const LEADER_SLOT = 2;

function rankRows(idx, songId) {
  return (idx.songs.get(songId)?.scoreRanks ?? []).slice().sort((a, b) => a[1] - b[1]);
}
const rankOfScore = (rows, score) => {
  let r = rows[0]?.[0] ?? 2;
  for (const [rank, need] of rows) if (score >= need) r = rank;
  return r;
};

/**
 * 評估一支隊伍打某首挑戰樂曲。
 * @param opts { perfectRate?, lifeAtActivation?, cost=200（消耗的挑戰 pt：200／400／800／1600） }
 * @returns { power, bonus, scores120（由小到大）, minScore, maxScore, topRank, topNeed（最高評價的門檻）, margin（minScore/topNeed − 1）,
 *            allTop（120 種順序都到最高評價）, rankProbs, expected: { point, item }（含消耗倍率）, value: { point, item }（不含倍率、不捨去） }
 */
export function evaluateChallengeTeam(idx, state, team, event, songId, pc, opts = {}) {
  const power = challengeTeamPower(idx, state, team, event, songId, computeTeamPower);
  const os = teamOrderScores(idx, state, team, pc, power, opts);
  const bonus = teamEventBonus(idx, state, team, event);
  const rows = rankRows(idx, songId);
  const [topRank, topNeed] = rows.at(-1);
  const counts = new Map();
  for (const s of os.scores) counts.set(rankOfScore(rows, s), (counts.get(rankOfScore(rows, s)) ?? 0) + 1);
  const rankProbs = [...counts].sort((a, b) => a[0] - b[0]).map(([rank, n]) => ({ rank, name: scoreRankName(idx, rank), p: n / os.scores.length }));
  const expected = { point: 0, item: 0 };
  const value = { point: 0, item: 0 };
  for (const { rank, p } of rankProbs) {
    const r = challengeEventReward(idx, event, { rank, cost: opts.cost ?? 200, bonus });
    expected.point += p * r.point;
    expected.item += p * r.item;
    value.point += p * (event.challengePoint?.[rank] ?? 0) * (1 + bonus.point / R);
    value.item += p * (event.challengeItem?.[rank] ?? 0) * (1 + bonus.item / R);
  }
  const minScore = os.sorted[0];
  return { power, bonus, scores120: os.sorted, minScore, maxScore: os.sorted.at(-1), average: os.average, topRank, topNeed, margin: minScore / topNeed - 1, allTop: minScore >= topNeed, rankProbs, expected, value };
}

/**
 * 從 items（{ id, b, group, tie }）挑 k 個、每個 group 最多一個，b 的總和最大。
 * 回傳 { best, sets }：sets 是所有總和＝best 的挑法（最多 limit 個；b 相同時 tie 大的先）。
 * b＝0 的項目太多時只留 tie 最大的幾個（它們對加成沒差，只是用來補滿人數）。
 */
function maxSumSets(items, k, limit, zeroKeep = 6) {
  const sorted = items.slice().sort((a, b) => b.b - a.b || b.tie - a.tie);
  const zeros = sorted.filter((x) => x.b <= 0);
  const pool = [...sorted.filter((x) => x.b > 0), ...zeros.slice(0, zeroKeep * 3)];
  // 最大總和：每個 group 取最大的，再取前 k 個 group
  const perGroup = new Map();
  for (const x of pool) if (!perGroup.has(x.group) || perGroup.get(x.group) < x.b) perGroup.set(x.group, x.b);
  const tops = [...perGroup.values()].sort((a, b) => b - a).slice(0, k);
  if (tops.length < k) return { best: 0, sets: [], truncated: false };
  const best = tops.reduce((s, v) => s + v, 0);
  const sets = [];
  let truncated = false;
  const pick = [];
  const used = new Set();
  const walk = (from, sum) => {
    if (truncated) return;
    if (pick.length === k) {
      if (sum === best) {
        if (sets.length >= limit) truncated = true;
        else sets.push(pick.map((x) => x.id));
      }
      return;
    }
    for (let i = from; i < pool.length; i++) {
      const x = pool[i];
      if (sum + x.b * (k - pick.length) < best) break; // 後面的只會更小
      if (used.has(x.group)) continue;
      used.add(x.group);
      pick.push(x);
      walk(i + 1, sum + x.b);
      pick.pop();
      used.delete(x.group);
    }
  };
  walk(0, 0);
  return { best, sets, truncated };
}

const teamOf = (cardIds, snapIds, leaderId) => {
  // 隊長放中間；其餘照給的順序
  const order = cardIds.map((id, i) => ({ cardId: id, snapId: snapIds[i] ?? null }));
  const leader = order.find((s) => s.cardId === leaderId) ?? order[0];
  const rest = order.filter((s) => s !== leader);
  const slots = [rest[0], rest[1], leader, rest[2], rest[3]];
  return { slots, leaderSlot: LEADER_SLOT };
};

/**
 * 找挑戰演出報酬最高的隊伍。
 * @param opts { perfectRate?, lifeAtActivation?, cost=200, currentTeam?（比較用）, cardIds?, snapIds?, maxSets=40, finalists=12 }
 * @returns { team, eval, proven, upperBound: { point, item }（不含倍率）, maxBonus: { point, item }, compare: { current? }, alternatives（加成相同的其他選法數）, stats, notes }
 */
export function optimizeChallengeTeam(idx, state, event, songId, pc, opts = {}) {
  const t0 = Date.now();
  const notes = [];
  const evalOpts = { perfectRate: opts.perfectRate, lifeAtActivation: opts.lifeAtActivation, cost: opts.cost ?? 200 };
  const ev = (team) => evaluateChallengeTeam(idx, state, team, event, songId, pc, evalOpts);
  const cardIds = opts.cardIds ?? ownedCardIds(idx, state);
  const snapIds = opts.snapIds ?? ownedSnapIds(idx, state);
  if (cardIds.length < 5) return { team: null, notes: ['持有的卡少於 5 張，無法組隊'], stats: { ms: Date.now() - t0 } };
  const rows = rankRows(idx, songId);
  const [topRank] = rows.at(-1);

  // 單獨一張卡（不裝快照）在挑戰演出的綜合力：加成相同時優先選強的
  const solo = (cardId, snapId = null) => challengeTeamPower(idx, state, { slots: [{ cardId, snapId }, {}, {}, {}, {}].map((s) => ({ cardId: s.cardId ?? null, snapId: s.snapId ?? null })), leaderSlot: 0 }, event, songId, computeTeamPower).total;
  const cardItems = cardIds.map((id) => ({ id, b: cardEventBonus(idx, state, event, id).value, group: idx.cards.get(id).characterId, tie: solo(id) }));
  const statOfSnap = (id) => teamStatBonus(idx, state, { slots: [{ cardId: null, snapId: id }] }, event).slots[0].snap;
  const snapItems = snapIds.map((id) => ({ id, b: snapEventBonus(idx, state, event, id).value, group: `s${id}`, tie: statOfSnap(id) }));
  const maxSets = opts.maxSets ?? 40;
  const C = maxSumSets(cardItems, 5, maxSets);
  const S = maxSumSets(snapItems, Math.min(5, snapItems.length), maxSets);
  const maxBonus = { point: C.best, item: S.best };
  const upperBound = { point: (event.challengePoint?.[topRank] ?? 0) * (1 + C.best / R), item: (event.challengeItem?.[topRank] ?? 0) * (1 + S.best / R) };
  if (C.truncated || S.truncated) notes.push(`加成相同的選法很多，只比較了前 ${maxSets} 種（依單張綜合力由高到低）。`);

  // 給定五張卡、隊長、可用的快照：每個位置的綜合力只跟自己裝的快照有關，所以「哪張快照裝在誰身上」是指派問題
  const bestAssignments = (cards, leaderId, pool, keep) => {
    const base = challengeTeamPower(idx, state, teamOf(cards, [], leaderId), event, songId, computeTeamPower).total;
    const gain = cards.map((cardId, i) =>
      pool
        .map((sid) => {
          const snaps = cards.map((_, j) => (j === i ? sid : null));
          return { sid, g: challengeTeamPower(idx, state, teamOf(cards, snaps, leaderId), event, songId, computeTeamPower).total - base };
        })
        .sort((a, b) => b.g - a.g)
        .slice(0, 5 + (pool.length === 5 ? 0 : 1)),
    );
    const out = [];
    const pick = [];
    const used = new Set();
    const need = Math.min(5, pool.length);
    const walk = (i, sum, filled) => {
      if (i === cards.length) {
        if (filled === need) out.push({ power: base + sum, snaps: pick.slice() });
        return;
      }
      for (const { sid, g } of gain[i]) {
        if (used.has(sid)) continue;
        used.add(sid);
        pick.push(sid);
        walk(i + 1, sum + g, filled + 1);
        pick.pop();
        used.delete(sid);
      }
      if (pool.length < cards.length) {
        pick.push(null);
        walk(i + 1, sum, filled);
        pick.pop();
      }
    };
    walk(0, 0, 0);
    return out.sort((a, b) => b.power - a.power).slice(0, keep);
  };

  // ---- 加成最高的卡 × 加成最高的快照：比綜合力，取前幾名做完整評估 ----
  const finalists = [];
  let combos = 0;
  for (const cards of C.sets) {
    for (const snaps of S.sets) {
      combos += 1;
      for (const leaderId of cards) for (const a of bestAssignments(cards, leaderId, snaps, 3)) finalists.push({ cards, leaderId, ...a });
    }
  }
  finalists.sort((a, b) => b.power - a.power);
  const seen = new Set();
  let best = null;
  let evaluated = 0;
  for (const f of finalists) {
    const key = `${f.leaderId}|${f.cards.map((c, i) => `${c}:${f.snaps[i]}`).sort().join(',')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (evaluated >= (opts.finalists ?? 12)) break;
    evaluated += 1;
    const team = teamOf(f.cards, f.snaps, f.leaderId);
    const e = ev(team);
    // 先比期望報酬（兩種都算），再比最低分數（離門檻的餘裕）
    const v = e.value.point / upperBound.point + e.value.item / upperBound.item;
    if (!best || v > best.v + 1e-9 || (Math.abs(v - best.v) <= 1e-9 && e.minScore > best.eval.minScore)) best = { team, eval: e, v };
  }

  let proven = !!best && best.eval.allTop && best.eval.bonus.point === C.best && best.eval.bonus.item === S.best;
  let method = 'maxBonus';

  // ---- 加成最高的隊打不到最高評價：在「分數」和「加成」之間取捨（不保證最佳） ----
  // 報酬是一階一階的（評價），從加成最高的隊一張一張換，常常換到一半還沒跨過下一個評價、每一步都變差，就卡住了
  // （2026-12-19 活動 9：卡在 A 評價，實際上有 SS 而且報酬高兩成以上的隊）。所以分兩步：
  //   1. 用平滑的指標「ln(綜合力) ＋ λ × 加成報酬」找隊，λ 由小到大各找一隊：小的＝分數優先，大的＝加成優先。
  //   2. 每一隊當起點，用真正的期望報酬逐步換卡／換快照／對調／換隊長，換強換弱都試；取最好的。
  if (best && !proven) {
    method = 'localSearch';
    const valueOf = (e) => e.value.point / upperBound.point + e.value.item / upperBound.item;
    const cardB = new Map(cardItems.map((x) => [x.id, x.b]));
    const snapB = new Map(snapItems.map((x) => [x.id, x.b]));
    const keyOf = (team) => `${team.slots[team.leaderSlot].cardId}|${team.slots.map((s) => `${s.cardId}:${s.snapId}`).sort().join(',')}`;
    const powerMemo = new Map();
    const powerOf = (team) => {
      const k = keyOf(team);
      if (!powerMemo.has(k)) powerMemo.set(k, challengeTeamPower(idx, state, team, event, songId, computeTeamPower).total);
      return powerMemo.get(k);
    };
    // 加成報酬（假設都打到最高評價）佔上限的比例，0～2
    const topPoint = event.challengePoint?.[topRank] ?? 0;
    const topItem = event.challengeItem?.[topRank] ?? 0;
    const bonusPart = (team) =>
      (topPoint * (1 + team.slots.reduce((a, s) => a + (cardB.get(s.cardId) ?? 0), 0) / R)) / upperBound.point +
      (topItem * (1 + team.slots.reduce((a, s) => a + (snapB.get(s.snapId) ?? 0), 0) / R)) / upperBound.item;
    // 反覆換一格，score 變高就換最好的那一個，直到換不動
    const climb = (start, score, rounds) => {
      let cur = start;
      let curV = score(cur);
      for (let round = 0; round < rounds; round++) {
        let next = null;
        let nextV = curV + 1e-9;
        const tryTeam = (team) => {
          const v = score(team);
          if (v > nextV) [next, nextV] = [team, v];
        };
        const slots = cur.slots;
        const usedSnaps = new Set(slots.map((s) => s.snapId));
        for (let a = 0; a < 5; a++) {
          const others = new Set(slots.filter((_, b) => b !== a).map((s) => idx.cards.get(s.cardId).characterId));
          for (const x of cardItems) if (x.id !== slots[a].cardId && !others.has(x.group)) tryTeam({ ...cur, slots: slots.map((s, b) => (b === a ? { ...s, cardId: x.id } : s)) });
          for (const sid of snapIds) if (!usedSnaps.has(sid)) tryTeam({ ...cur, slots: slots.map((s, b) => (b === a ? { ...s, snapId: sid } : s)) });
          for (let b = a + 1; b < 5; b++) tryTeam({ ...cur, slots: slots.map((x, k) => (k === a ? { ...x, snapId: slots[b].snapId } : k === b ? { ...x, snapId: slots[a].snapId } : x)) });
          if (a !== cur.leaderSlot) {
            const sw = slots.slice();
            [sw[a], sw[cur.leaderSlot]] = [sw[cur.leaderSlot], sw[a]];
            tryTeam({ ...cur, slots: sw });
          }
        }
        if (!next) break;
        cur = next;
        curV = nextV;
      }
      return cur;
    };
    // 起點：綜合力最高的五位不同角色＋能力值加成最高的快照（λ＝0 的起點），之後每個 λ 從上一個 λ 的隊接著爬
    const strong = [];
    for (const x of cardItems.slice().sort((a, b) => b.tie - a.tie)) if (strong.length < 5 && !strong.some((y) => y.group === x.group)) strong.push(x);
    const lead = strong[0].id;
    const bySolo = snapIds.map((id) => ({ id, p: solo(lead, id) })).sort((a, b) => b.p - a.p);
    let walkTeam = teamOf(strong.map((x) => x.id), bySolo.slice(0, 5).map((x) => x.id), lead);
    const starts = [best.team];
    for (const lambda of opts.lambdas ?? [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.65, 0.8, 1, 1.3, 1.7, 2.5]) {
      walkTeam = climb(walkTeam, (team) => Math.log(powerOf(team)) + lambda * bonusPart(team), 40);
      starts.push(walkTeam);
    }
    const evMemo = new Map();
    const evOf = (team) => {
      const k = keyOf(team);
      if (!evMemo.has(k)) evMemo.set(k, ev(team));
      return evMemo.get(k);
    };
    // 期望報酬為主；一樣時看離最高評價多近（小到不會蓋過報酬的差別）
    const real = (team) => {
      const e = evOf(team);
      return valueOf(e) + 1e-6 * Math.min(1.5, e.minScore / e.topNeed);
    };
    const tops = [...new Map(starts.map((team) => [keyOf(team), team])).values()].sort((a, b) => real(b) - real(a)).slice(0, opts.climbs ?? 4);
    let cur = best.team;
    for (const s of tops) {
      const c = climb(s, real, 20);
      if (real(c) > real(cur)) cur = c;
    }
    best = { team: cur, eval: evOf(cur), v: valueOf(evOf(cur)) };
    notes.push('加成最高的隊在部分技能順序打不到最高評價，改成在分數和加成之間取捨來找；結果不保證是最佳。');
  }

  const compare = {};
  if (opts.currentTeam?.slots?.every((s) => s.cardId)) compare.current = { team: opts.currentTeam, eval: ev(opts.currentTeam) };
  notes.push('挑戰演出的綜合力和遊戲相同（2026-12-06 驗證）；分數 2026-12-06 用推薦隊實打並逐顆比對過（看過錄影的譜面誤差 0.1% 以內，其餘最多高估約 0.6%）；評價門檻假設與一般演出相同。');
  return {
    team: best?.team ?? null,
    eval: best?.eval ?? null,
    proven,
    method,
    upperBound,
    maxBonus,
    alternatives: { cardSets: C.sets.length, snapSets: S.sets.length },
    compare,
    stats: { ms: Date.now() - t0, combos, evaluated },
    notes,
  };
}

/** 隊伍的簡短描述（報表用）：每個位置的卡、快照、pt 加成、獎章加成、能力值加成 */
export function describeChallengeTeam(idx, state, team, event) {
  const bonus = teamEventBonus(idx, state, team, event);
  const stat = teamStatBonus(idx, state, team, event).slots;
  return team.slots.map((s, i) => {
    const rc = resolveCard(idx, state, s.cardId);
    const snap = s.snapId ? idx.snaps.get(s.snapId) : null;
    return { slot: i, isLeader: i === team.leaderSlot, card: rc.card, snap, point: bonus.slots[i].point, item: bonus.slots[i].item, statCard: stat[i].card, statSnap: stat[i].snap };
  });
}
