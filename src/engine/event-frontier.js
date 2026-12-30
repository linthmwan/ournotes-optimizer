// 一般演出。所有報酬以整數分子比較，共同分母為 120 × 10000。
import { cardEventBonus, snapEventBonus } from './event.js?v=20261230-7';
import { ownedCardIds, ownedSnapIds } from './state.js?v=20261230-7';
import { LEADER_STAT_EFFECTS } from './skills.js?v=20261230-7';
import { makePowerModel } from './optimize.js?v=20261230-7';
import { SKILL_ORDERS } from './score.js?v=20261230-7';
import { evaluateEventTeam, makeEventPairs, eventComparisonTeams, pointFloor } from './event-optimize.js?v=20261230-7';

const lockError = '找不到符合鎖定條件的隊伍，請確認卡庫和鎖定。';
function check(condition) {
  if (!condition) throw Error('目前的技能、活動資料或計分結果無法驗證，請檢查資料版本。');
}
const N = 120,
  R = 10000,
  D = N * R;
const positions = Array.from({ length: 5 }, (_, m) => Int8Array.from(SKILL_ORDERS.all, (o) => o.indexOf(m)));

const sum = (a) => a.reduce((t, x) => t + x, 0);

// 按 pt 遞減、獎章嚴格遞增。證明見 docs/event-frontier.md。
// 固定輸入只搜尋一次，留下每組不可支配報酬中平均分最高的合法隊。
export function searchEventFrontier(idx, state, song, pc, event, opts = {}) {
  const startTime = performance.now();
  const char = (id) => idx.cards.get(id).characterId;
  const cache = opts.pairCache ?? { a: new Map() };
  const cardIds = [...new Set(opts.cardIds ?? ownedCardIds(idx, state))],
    snapIds = [...new Set(opts.snapIds ?? ownedSnapIds(idx, state))];
  const locks = (opts.locks ?? []).filter((l) => l && (l.cardId != null || l.snapId != null)),
    forced = new Map(),
    mustCard = new Set(),
    mustSnap = new Set();
  for (const x of locks) {
    if (x.cardId != null) mustCard.add(x.cardId);
    if (x.snapId != null) mustSnap.add(x.snapId);
    if (x.cardId != null && x.snapId != null) {
      if (forced.has(x.cardId) && forced.get(x.cardId) !== x.snapId) throw Error(lockError);
      forced.set(x.cardId, x.snapId);
    }
  }
  const reserved = new Set(forced.values()),
    requiredSnaps = new Set([...mustSnap].filter((s) => !reserved.has(s)));
  if (new Set(cardIds.map(char)).size < 5) throw Error('持有的角色不足五人，請確認卡庫。');
  if (
    mustCard.size > 5 ||
    mustSnap.size > 5 ||
    [...mustCard].some((c) => !cardIds.includes(c)) ||
    [...mustSnap].some((s) => !snapIds.includes(s)) ||
    mustCard.size !== new Set([...mustCard].map(char)).size ||
    reserved.size !== forced.size
  )
    throw Error(lockError);
  const power = makePowerModel(idx, state, song, cardIds);
  const { cards, snapBonus, c, K } = makeEventPairs(idx, state, pc, opts, event, cardIds, snapIds, cache);
  if (K !== 5 || !(c > 0)) throw Error('這份譜面不支援五個技能時窗。');
  const rate = Math.max(0, Math.min(1, opts.perfectRate ?? 1));
  const base = (rate + ((1 - rate) * (idx.scoring.judgementPercent['4'] ?? 80)) / 100) * pc.prefix[pc.n];
  const ranks = [...song.scoreRanks]
    .sort((a, b) => a[1] - b[1])
    .map(([r, n]) => ({ r, need: n, pt: event.livePoint[r], it: event.liveItem[r] }));
  check(
    ranks.length &&
      ranks.every((x, i) => x.pt > 0 && x.it > 0 && (!i || (x.pt >= ranks[i - 1].pt && x.it >= ranks[i - 1].it))),
  );
  const top = ranks.length - 1;
  check([...snapBonus.values(), ...[...cards.values()].map((t) => t.bp)].every((n) => Number.isSafeInteger(n) && n >= 0));
  const stats = { cardNodes: 0, cardLeaves: 0, snapRoots: 0, snapNodes: 0, leaf: 0, updates: 0 };
  const snapOrder = [...snapBonus].sort((a, b) => b[1] - a[1]);
  const biCap = sum(snapOrder.slice(0, 5).map((x) => x[1]));
  let front = [];

  function material(ids, picks) {
    const slots = ids.map((id, j) => ({ cardId: id, snapId: picks[j].sid }));
    [slots[0], slots[2]] = [slots[2], slots[0]];
    return { leaderSlot: 2, slots };
  }
  function dominated(p, i, mean = Infinity) {
    // front 依 pt 由高到低，獎章嚴格遞增。
    let a = 0,
      b = front.length;
    while (a < b) {
      const mid = (a + b) >>> 1;
      if (front[mid].p >= p) a = mid + 1;
      else b = mid;
    }
    if (!a) return false;
    const peer = front[a - 1];
    return peer.i > i || (peer.i === i && (peer.p > p || peer.mean >= mean));
  }
  function add(p, i, team, mean) {
    if (dominated(p, i, mean)) return;
    check(Number.isSafeInteger(p) && Number.isSafeInteger(i));

    front = front.filter((x) => x.p > p || x.i > i);
    // 平均分用原始期望四捨五入。要提高一分，原始平均至少要到 mean + 0.5。
    const scoreNeed = 2 * Math.sqrt(alpha * (mean + 0.5 - 0.001) / c) - base - sum(h) - 1e-7;
    front.push({ p, i, team, mean, scoreNeed });
    front.sort((a, b) => b.p - a.p);
    stats.updates++;
  }
  function evalReal(team) {
    check(team.leaderSlot === 2);
    const slots = team.slots.map(({ cardId, snapId }) => ({ cardId, snapId }));
    const cs = slots.map((x) => x.cardId),
      ss = slots.map((x) => x.snapId).filter((x) => x != null);
    check(slots.length === 5 && new Set(cs.map(char)).size === 5 && cs.every((id) => cards.has(id)));
    check(ss.every((s) => snapBonus.has(s)) && ss.length === new Set(ss).size);
    check(
      locks.every((l) =>
        slots.some((s) => (l.cardId == null || s.cardId === l.cardId) && (l.snapId == null || s.snapId === l.snapId)),
      ),
    );
    const ev = evaluateEventTeam(idx, state, { leaderSlot: 2, slots }, song, pc, event, opts);
    check(ev.power.unsupported.length === 0 && ev.score.unsupported.length === 0);
    const p = Math.round(ev.value.point * D),
      i = Math.round(ev.value.item * D);
    check(Math.abs(p / D - ev.value.point) < 1e-8 && Math.abs(i / D - ev.value.item) < 1e-8);
    return { p, i, ev };
  }
  // 每張快照的上界以該窗共同參考值為起點，對全部順序加回相同的和。
  // 平移後每個時窗仍恰好出現一次。每人每窗在 120 個順序各占 24 次。
  const h = Array.from(
    { length: 5 },
    (_, k) => [...cards.values()].map((t) => t.list[0].u[k]).sort((a, b) => b - a)[Math.min(3, cards.size - 1)],
  );
  // 任意正 alpha 和非負 nu 都給出必要條件。以下係數只影響剪枝率。
  // 小卡庫的 P 較低，取接近 Q/P 的斜率，避免把無法達成的高評價留到最後。
  const roughPower = sum(
    cardIds
      .map((id) => power.upperMemberPower(id, id) + cards.get(id).amax)
      .sort((a, b) => b - a)
      .slice(0, 5),
  );
  const alpha = Math.max((0.00075 * base) / 665, (base + sum(h)) / Math.max(1, roughPower));
  const nu = [0, 0.002, 0.004, 0.006, 0.008, 0.01, 0.012, 0.015, 0.018, 0.022, 0.028, 0.04, 0.064].map(
    (x) => (x * base) / 665,
  );
  const W = nu.length;
  const limits = [1, 61, 97, 115, 120, 121];
  const B = limits.length - 1;
  const width = W * B;
  // 最後一組剛好包含所有順序，故每格的時窗權重就是它的平均分貢獻。
  const meanBin = B - 1;
  const meanOff = meanBin * W;
  // 最高評價 r 出現 [lo,hi] 次時，基礎報酬以 hi 次 r、其餘 r-1 高估。
  // 至少 lo 次必須達標。用 2√(alpha*T) <= alpha*P + Q 夾住分數，
  // 再加 nu*必要獎章加成，逐一排除不可能同時滿足的區間。
  const bounds = [];
  for (let r = top; r >= 0; r--) {
    const hi = ranks[r],
      lo = ranks[Math.max(r - 1, 0)];
    const threshold = r === 0 ? 0 : Math.max(0, hi.need - 0.5 - 0.001) / c;
    const rhs = 2 * Math.sqrt(threshold * alpha) - base - sum(h) - 1e-7;
    for (let b = B - 1; b >= 0; b--) {
      if (!r && b < B - 1) continue;
      const count = limits[b + 1] - 1;
      bounds.push({
        off: b * W,
        r,
        b,
        rhs,
        pt: hi.pt * count + lo.pt * (N - count),
        it: hi.it * count + lo.it * (N - count),
      });
    }
  }
  // 只為實際用到的 pt 加成計算一次所需獎章門檻。
  const needs = new Map();
  function getNeeds(bp) {
    let obj = needs.get(bp);
    if (!obj) {
      obj = { rev: -1, a: new Float64Array(bounds.length), tie: new Array(bounds.length) };
      needs.set(bp, obj);
    }
    if (obj.rev !== stats.updates) {
      for (let q = 0; q < bounds.length; q++) {
        const x = bounds[q],
          p = x.pt * (R + bp);
        let a = 0,
          b = front.length;
        while (a < b) {
          const j = (a + b) >>> 1;
          if (front[j].p >= p) a = j + 1;
          else b = j;
        }
        // 一般須嚴格超過同 pt 或更高 pt 的最佳獎章。只有兩項上界都能精確
        // 追平同一點時才額外保留等號，此時仍須有機會提高該點的平均分。
        const peer = front[a - 1];
        const equal = peer?.p === p && peer.i % x.it === 0 && peer.i >= R * x.it;
        obj.tie[q] = equal ? peer : null;
        obj.a[q] = peer ? Math.max(0, Math.floor(peer.i / x.it) - R + (equal ? 0 : 1)) : 0;
      }
      obj.rev = stats.updates;
    }
    return obj;
  }
  // 可達的快照加成總和。忽略重複僅放鬆條件。
  const bonusValues = [...new Set([0, ...snapBonus.values()])];
  const nextSum = [];
  let possible = new Set([0]);
  for (let d = 0; d <= 5; d++) {
    const a = new Int32Array(biCap + 2);
    let next = biCap + 1;
    for (let i = biCap + 1; i >= 0; i--) {
      if (possible.has(i)) next = i;
      a[i] = next;
    }
    nextSum.push(a);
    possible = new Set([...possible].flatMap((z) => bonusValues.map((v) => z + v)).filter((x) => x <= biCap));
  }
  // 未選完五人時用純團上界。起始隊與完整隊伍都必須按實際組成選取技能表。
  const actualRow = t => t.mixed && rows.some(r => idx.cards.get(r.id).bandId !== idx.cards.get(t.id).bandId) ? t.mixed : t;
  for (const t of [...cards.values()].flatMap(row => row.mixed ? [row, row.mixed] : [row])) {
    const id = t.id;
    const allowed = forced.has(id)
      ? t.list.filter((x) => x.sid === forced.get(id))
      : t.list.filter((x) => !reserved.has(x.sid));
    t.options = allowed
      .filter((x) => {
        if (forced.has(id) || requiredSnaps.has(x.sid)) return true;
        // 其他四人最多占用四個替代選項。必裝與固定配對一律保留。
        let count = 0;
        for (const y of allowed) {
          if (y === x || y.a < x.a || y.bi < x.bi) continue;
          let ok = true,
            strict = y.a > x.a || y.bi > x.bi;
          for (let k = 0; k < 5; k++) {
            if (y.u[k] < x.u[k]) {
              ok = false;
              break;
            }
            if (y.u[k] > x.u[k]) strict = true;
          }
          if (ok && (strict || (y.sid ?? Infinity) < (x.sid ?? Infinity)) && ++count === 5) return false;
        }
        return true;
      })
      .sort((a, b) => b.bi - a.bi || b.a - a.a);
    t.best = new Float64Array(width).fill(-Infinity);
    t.winners = new Array(width);
    for (const x of t.options) {
      const delta = x.u.map((v, k) => v - h[k]).sort((a, b) => b - a);
      x.q = sum(x.u) / 5;
      x.w = new Float64Array(B);
      x.req = requiredSnaps.has(x.sid) ? 1 : 0;
      for (let b = 0; b < B; b++) {
        let d = 0;
        for (let j = 0; j < 5; j++) d += delta[j] * Math.min(24, Math.max(0, limits[b] - 24 * j));
        x.w[b] = alpha * x.a + d / limits[b];
        for (let v = 0; v < W; v++) {
          const g = b * W + v,
            y = x.w[b] + nu[v] * x.bi;
          if (y > t.best[g]) {
            t.best[g] = y;
            t.winners[g] = x;
          }
        }
      }
    }
    t.ch = char(id);
    const m = power.info.get(id);
    const lvl = idx.curves.cardRank[m.card.rankGroup]?.[m.rc.rank]?.leaderSkillLevel ?? 1;
    const fx = idx.skills.leader[m.card.leaderSkillId]?.levels[lvl]?.effects ?? [];
    check(
      fx.every((e) => LEADER_STAT_EFFECTS[e.type] && e.value >= 0 && (!e.cumulative || Number.isInteger(e.cumulative.max))),
    );
    t.dyn = fx.some((e) => e.condition || e.cumulative);
    t.own = new Map(cardIds.map((j) => [j, power.upperMemberPower(j, id)]));
  }
  // 完整隊伍逐一判定 120 個順序。分數在評價邊界附近時交回原引擎核算。
  const candidates = [...cards.values()];
  const rows = Array(5),
    picks = Array(5),
    ids = Array(5);
  const taken = new Set();
  function exact(P, bp, bi) {
    stats.leaf++;
    const d = P * c;
    let pt = 0,
      it = 0;
    const u0 = picks[0].u,
      u1 = picks[1].u,
      u2 = picks[2].u,
      u3 = picks[3].u,
      u4 = picks[4].u;
    const [p0, p1, p2, p3, p4] = positions;
    for (let k = 0; k < N; k++) {
      const value = d * (base + u0[p0[k]] + u1[p1[k]] + u2[p2[k]] + u3[p3[k]] + u4[p4[k]]);
      const s = Math.round(value);
      let r = top;
      while (r && s < ranks[r].need) r--;
      if (Math.abs(value - ranks[r].need + 0.5) < 0.001 || (r < top && Math.abs(value - ranks[r + 1].need + 0.5) < 0.001)) {
        const team = material(ids, picks),
          real = evalReal(team);
        add(real.p, real.i, team, real.ev.score.total);
        return;
      }
      pt += ranks[r].pt;
      it += ranks[r].it;
    }
    const p = pt * (R + bp),
      i = it * (R + bi);
    if (dominated(p, i)) return;
    // 每位團員在每一窗各出現 24 次。與一般 LIVE 相同，先算原始平均再取整。
    const raw = d * (base + picks[0].q + picks[1].q + picks[2].q + picks[3].q + picks[4].q);
    const mean = Math.round(raw);
    if (Math.abs(raw - mean) >= 0.499) {
      const team = material(ids, picks), real = evalReal(team);
      add(real.p, real.i, team, real.ev.score.total);
    } else if (!dominated(p, i, mean)) add(p, i, material(ids, picks), mean);
  }
  function setPower(l, team) {
    if (l.dyn)
      return power.teamPower(
        l.id,
        team.map((x) => x.id),
      );
    let P = 0;
    for (const t of team) P += l.own.get(t.id);
    return P;
  }
  const leaders = candidates
    .filter((t) => ![...mustCard].some((x) => x !== t.id && char(x) === t.ch))
    .sort((a, b) => b.own.get(b.id) - a.own.get(a.id));
  // 起始候選只提供已知可行下界，不限制搜尋範圍。
  if (!locks.length) {
    for (const l of leaders) {
      for (const v of [0, 3, 5, 7, 9, 12]) {
        const g = (B - 1) * W + v;
        for (const z of [0, 0.004, 0.009, 0.015, 0.024, 0.05]) {
          const mu = (z * base) / 665;
          const ord = candidates
            .map((t) => ({ t, w: alpha * l.own.get(t.id) + t.best[g] + mu * t.bp }))
            .sort((a, b) => b.w - a.w);
          const ch = new Set([l.ch]);
          rows[0] = l;
          let j = 1;
          for (const { t } of ord)
            if (!ch.has(t.ch)) {
              ch.add(t.ch);
              rows[j++] = t;
              if (j === 5) break;
            }
          if (j < 5) continue;
          let P = setPower(l, rows),
            bp = 0,
            bi = 0;
          taken.clear();
          for (let j = 0; j < 5; j++) {
            const t = actualRow(rows[j]);
            ids[j] = t.id;
            let x = t.winners[g];
            if (taken.has(x.sid)) {
              let best = -Infinity;
              for (const a of t.options)
                if (!taken.has(a.sid)) {
                  const w = a.w[B - 1] + nu[v] * a.bi;
                  if (w > best) {
                    best = w;
                    x = a;
                  }
                }
            }
            picks[j] = x;
            P += x.a;
            bp += t.bp;
            bi += x.bi;
            if (x.sid != null) taken.add(x.sid);
          }
          if (!dominated(ranks[top].pt * N * (R + bp), ranks[top].it * N * (R + bi))) exact(P, bp, bi);
        }
      }
    }
    taken.clear();
  }
  const suffix = Array.from({ length: 6 }, () => new Float64Array(width));
  const gain = Array.from({ length: 6 }, () => new Float64Array(B));
  function snapshots(P0, bp) {
    stats.snapRoots++;
    const selected = rows.map(actualRow);
    const info = selected.slice().sort((a, b) => a.options.length - b.options.length);
    const slots = info.map(x => selected.indexOf(x));
    for (let j = 4; j >= 0; j--) for (let q = 0; q < width; q++) suffix[j][q] = suffix[j + 1][q] + info[j].best[q];
    const own = P0 * alpha;
    const needsForTeam = getNeeds(bp); // 若更新則先前上界更寬鬆，依舊安全
    function visit(k, A, bi, req) {
      stats.snapNodes++;
      if (req > 5 - k) return;
      const left = 5 - k;
      let maxBi = bi,
        d = left;
      for (let i = 0; d > 0 && i < snapOrder.length; i++) {
        const [s, b] = snapOrder[i];
        if (taken.has(s)) continue;
        maxBi += b;
        d--;
      }
      const tail = suffix[k],
        w = gain[k],
        to = nextSum[left];
      let pass = false;
      outer: for (let q = 0; q < bounds.length; q++) {
        let want = needsForTeam.a[q];
        if (want > maxBi) continue;
        const peer = needsForTeam.tie[q];
        if (peer && bi <= want) {
          const floor = peer.scoreNeed - own - w[meanBin];
          for (let v = 0; v < W; v++) {
            if (tail[meanOff + v] < floor + nu[v] * (want - bi)) {
              want++; // 追平報酬但無法提高平均，仍可用更高獎章勝出
              break;
            }
          }
          if (want > maxBi) continue;
        }
        const target = want <= bi ? 0 : to[want - bi];
        if (target + bi > maxBi) continue;
        const x = bounds[q],
          rhs = x.rhs - own - w[x.b];
        for (let v = 0; v < W; v++) {
          if (tail[x.off + v] < rhs + nu[v] * target) continue outer;
        }
        pass = true;
        break;
      }
      if (!pass) return;
      if (k === 5) {
        const prev = stats.updates;
        exact(P0 + A, bp, bi);
        if (prev !== stats.updates) getNeeds(bp);
        return;
      }
      const next = gain[k + 1],
        slot = slots[k];
      for (const x of info[k].options) {
        if (taken.has(x.sid) || (req === left && !x.req)) continue;
        if (x.sid != null) taken.add(x.sid);
        picks[slot] = x;
        for (let b = 0; b < B; b++) next[b] = w[b] + x.w[b];
        visit(k + 1, A + x.a, bi + x.bi, req - x.req);
        if (x.sid != null) taken.delete(x.sid);
      }
    }
    visit(0, 0, 0, requiredSnaps.size);
  }
  // 列舉隊長與四名隊員。剩餘各種線性權重各自取前幾名，先忽略互斥。
  const acc = Array.from({ length: 6 }, () => new Float64Array(width));
  for (const l of leaders) {
    const forcedRows = [l, ...[...mustCard].filter((x) => x !== l.id).map((x) => cards.get(x))];
    if (forcedRows.length > 5) continue;
    const ch = new Set(forcedRows.map((t) => t.ch));
    const pool = candidates.filter((x) => !ch.has(x.ch)).map((t) => ({ t, own: alpha * l.own.get(t.id) }));
    const count = pool.length;
    pool.sort((a, b) => b.t.bp - a.t.bp || b.own + b.t.best[0] - a.own - a.t.best[0]);
    if (count + ch.size < 5) continue;
    const suf = new Float64Array((count + 1) * 5 * width);
    const best = new Float64Array(4 * width).fill(-Infinity);
    for (let i = count - 1; i >= 0; i--) {
      const x = pool[i];
      for (let g = 0; g < width; g++) {
        let val = x.own + x.t.best[g],
          total = 0;
        for (let j = 0; j < 4; j++) {
          const ix = j * width + g;
          if (val > best[ix]) {
            const a = val;
            val = best[ix];
            best[ix] = a;
          }
          total += best[ix];
          suf[(i * 5 + j + 1) * width + g] = total;
        }
      }
    }
    const start = forcedRows.length;
    acc[start].fill(0);
    for (let j = 0; j < start; j++) {
      const t = (rows[j] = forcedRows[j]);
      ids[j] = t.id;
      const a = alpha * l.own.get(t.id);
      for (let g = 0; g < width; g++) acc[start][g] += a + t.best[g];
    }
    function may(w, from, left, bp) {
      const target = getNeeds(bp);
      const off = (from * 5 + left) * width;
      outer: for (let q = 0; q < bounds.length; q++) {
        let need = target.a[q];
        if (need > biCap) continue;
        const peer = target.tie[q];
        if (peer) {
          for (let v = 0; v < W; v++) {
            if (w[meanOff + v] + suf[off + meanOff + v] < peer.scoreNeed + nu[v] * need) {
              need++;
              break;
            }
          }
          if (need > biCap) continue;
        }
        const x = bounds[q],
          a = x.off;
        for (let v = 0; v < W; v++) if (w[a + v] + suf[off + a + v] < x.rhs + nu[v] * need) continue outer;
        return true;
      }
      return false;
    }
    function visit(k, from, bp) {
      stats.cardNodes++;
      if (k === 5) {
        stats.cardLeaves++;
        const P = setPower(l, rows);
        for (let j = 1; j < 5; j++) {
          const other = rows[j],
            p = setPower(other, rows);
          if (p > P || (p === P && other.id < l.id)) return;
        }
        snapshots(P, bp);
        return;
      }
      const left = 5 - k,
        w = acc[k],
        w1 = acc[k + 1];
      for (let i = from; i <= count - left; i++) {
        let bpMax = bp;
        for (let r = 0; r < left; r++) bpMax += pool[i + r].t.bp;
        if (!may(w, i, left, bpMax)) break;
        const { t, own } = pool[i];
        if (ch.has(t.ch)) continue;
        for (let g = 0; g < width; g++) w1[g] = w[g] + t.best[g] + own;
        if (!may(w1, i + 1, left - 1, bpMax)) continue;
        rows[k] = t;
        ids[k] = t.id;
        ch.add(t.ch);
        visit(k + 1, i + 1, bp + t.bp);
        ch.delete(t.ch);
      }
    }
    visit(start, 0, sum(forcedRows.map((x) => x.bp)));
  }
  if (!front.length) throw Error(lockError);
  const entries = front.map(({ p, i, team, mean }) => {
    const real = evalReal(team);
    check(p === real.p && i === real.i && mean === real.ev.score.total && Number.isSafeInteger(p * 100) && Number.isSafeInteger(i * 200));
    const ev = real.ev;
    return {
      team,
      proven: true,
      scoreProven: true,
      valuePoint: p / D,
      valueItem: i / D,
      power: ev.power.total,
      mean: ev.score.total,
      bonus: { point: ev.bonus.point, item: ev.bonus.item },
      ranks: ev.rankProbs.map((x) => [x.rank, x.p]),
    };
  });
  stats.ms = performance.now() - startTime;
  return { frontier: entries, stats };
}

// 相同設定的推薦總表已涵蓋所有目標。自選時只補比較列，不重搜活動隊。
export function buildCustomEvent(idx, state, song, pc, event, opts = {}, knownFrontier = null) {
  const start = performance.now(),
    pairCache = opts.pairCache ?? { a: new Map() };
  const locks = opts.locks ?? [];
  const { frontier, stats } = knownFrontier?.length
    ? { frontier: knownFrontier, stats: { fromTable: true } }
    : searchEventFrontier(idx, state, song, pc, event, { ...opts, pairCache });
  const cardIds = opts.cardIds ?? ownedCardIds(idx, state),
    snapIds = opts.snapIds ?? ownedSnapIds(idx, state);
  const cards = new Map(cardIds.map((id) => [id, { bp: cardEventBonus(idx, state, event, id).value }]));
  const snapBonus = new Map(snapIds.map((id) => [id, snapEventBonus(idx, state, event, id).value]));
  const { scoreBest, bonusCards, bonusSnaps, withLocks } = eventComparisonTeams(
    idx,
    state,
    song,
    pc,
    { ...opts, pairCache },
    { cards, snapBonus },
    cardIds,
    snapIds,
    locks,
  );
  const cardsOnly = bonusCards.map((cardId) => ({ cardId })),
    snapsOnly = bonusSnaps.map((snapId) => ({ snapId }));
  const bonus = (extra) => (extra.length ? withLocks(extra) : scoreBest.team);
  const point = bonus(cardsOnly),
    item = bonus(snapsOnly);
  const compare = {
    scoreBest: scoreBest.team,
    point,
    item,
    auto: !cardsOnly.length ? item : !snapsOnly.length ? point : bonus([...cardsOnly, ...snapsOnly]),
  };

  return { frontier, compare, stats: { ...stats, ms: performance.now() - start } };
}

// 最多 101 個整數損失比例。達標前綴只會加長，游標總共移動 f 次。
// 傳入全曲基準時，某些單曲可能沒有達標隊伍。自動同分時保留較小損失。
export function eventPolicy(frontier, maxPoint = frontier[0].valuePoint, maxItem = frontier.at(-1).valueItem) {
  const point = frontier[0],
    item = frontier.at(-1);
  const p = Math.round(maxPoint * D),
    i = Math.round(maxItem * D);
  let index = -1,
    autoLoss = null,
    best = -Infinity;
  const manual = [];
  for (let loss = 0; loss <= 100; loss++) {
    const k = 100 - loss;
    while (index + 1 < frontier.length && 100 * Math.round(frontier[index + 1].valuePoint * D) >= k * p) index++;
    const entry = frontier[index] ?? null;
    manual.push(entry);
    if (entry) {
      const score = k * i + 100 * Math.round(entry.valueItem * D);
      if (score > best) {
        autoLoss = loss;
        best = score;
      }
    }
  }
  return { point, item, manual, autoLoss, auto: manual[autoLoss], maxPoint };
}

// 前緣已依 pt 排列。全曲排行的每首歌沿用同一個 pt 門檻。
export function entryAtPoint(frontier, minPoint) {
  let lo = 0,
    hi = frontier.length;
  while (lo < hi) {
    const m = (lo + hi) >>> 1;
    if (frontier[m].valuePoint + 1e-9 >= minPoint) lo = m + 1;
    else hi = m;
  }
  return frontier[lo - 1] ?? null;
}

export function customEventChoice(policy, objective, pointLoss) {
  if (objective === 'point' || objective === 'item') return policy[objective];
  const auto = pointLoss === 'auto';
  const loss = auto ? policy.autoLoss : pointLoss;
  const minPoint = pointFloor(policy.maxPoint, loss);
  const entry = Number.isInteger(loss) ? policy.manual[loss] : null;
  if (!entry) throw Error('請使用 0～100 的整數損失比例。');
  return { ...entry, minPoint, maxPoint: policy.maxPoint, ...(auto ? { autoLoss: loss } : {}) };
}
