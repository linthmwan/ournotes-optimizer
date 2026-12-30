// 試煉樂曲的高分隊（活動的「試煉樂曲」看分數，報酬看三首最高分的總和）。tools/trial-teams.mjs 與 tools/build-event-table.mjs 用。
//   - 綜合力：和挑戰演出同一套（一般算法＋每一格的活動能力值加成；歌曲屬性用試煉樂曲自己的設定）。
//   - 分數：和一般演出同一套，取 120 種技能發動順序的平均。
//   - 找法：先用綜合力挑候選，再反覆「換一張卡／換一張快照／兩格快照對調／換隊長」，平均分數變高就換，直到換不動；
//     從幾個不同的起點各做一次，取最好的。**不保證是最佳解**。
import { computeTeamPower } from './power.js?v=20261230-7';
import { ownedCardIds, ownedSnapIds } from './state.js?v=20261230-7';
import { challengeTeamPower } from './event.js?v=20261230-7';
import { teamOrderScores } from './event-optimize.js?v=20261230-7';
import { LEADER_SLOT } from './optimize.js?v=20261230-7';

/** 遊戲裡隊長固定在正中間那一格：把隊長那一格和正中間對調（綜合力、分數都跟站哪一格無關，只是顯示和遊戲一致） */
export function centerLeader(team) {
  if (!team || team.leaderSlot === LEADER_SLOT) return team;
  const slots = team.slots.slice();
  [slots[LEADER_SLOT], slots[team.leaderSlot]] = [slots[team.leaderSlot], slots[LEADER_SLOT]];
  return { ...team, leaderSlot: LEADER_SLOT, slots };
}

/** 找某一首試煉樂曲分數最高的隊。回傳 { team, mean, min, max, power, evals } */
export function optimizeTrialTeam(idx, state, event, songId, pc, opts = {}) {
  const pool = opts.pool ?? 28;
  const evalOpts = { perfectRate: opts.perfectRate };
  const power = (team) => challengeTeamPower(idx, state, team, event, songId, computeTeamPower);
  const cache = new Map();
  const keyOf = (t) => `${t.leaderSlot}|${t.slots.map((s) => `${s.cardId}:${s.snapId}`).join(',')}`;
  let evals = 0;
  const score = (team) => {
    const k = keyOf(team);
    if (cache.has(k)) return cache.get(k);
    const p = power(team);
    const os = teamOrderScores(idx, state, team, pc, p, evalOpts);
    const out = { mean: os.average, min: os.sorted[0], max: os.sorted.at(-1), power: p.total };
    cache.set(k, out);
    evals += 1;
    return out;
  };
  const solo = (cardId, snapId) => power({ leaderSlot: 0, slots: [{ cardId, snapId }, ...Array.from({ length: 4 }, () => ({ cardId: null, snapId: null }))] }).total;
  const cards = ownedCardIds(idx, state).map((id) => ({ id, ch: idx.cards.get(id).characterId, p: solo(id, null) })).sort((a, b) => b.p - a.p);
  const best = cards[0];
  const snaps = ownedSnapIds(idx, state).map((id) => ({ id, p: solo(best.id, id) })).sort((a, b) => b.p - a.p);
  const cardPool = cards.slice(0, pool);
  const snapPool = snaps.slice(0, pool).map((s) => s.id);

  // 起點：強度最高的五位不同角色＋最強的五張快照；隊長試每一格
  const first = [];
  for (const c of cards) if (!first.some((x) => x.ch === c.ch) && first.length < 5) first.push(c);
  const starts = [0, 1, 2, 3, 4].map((leaderSlot) => ({ leaderSlot, slots: first.map((c, i) => ({ cardId: c.id, snapId: snapPool[i] ?? null })) }));
  if (opts.seedTeams) starts.push(...opts.seedTeams);

  const climb = (team) => {
    let cur = team;
    let curS = score(cur).mean;
    for (let round = 0; round < 30; round++) {
      let improved = false;
      const tryTeam = (t) => {
        const s = score(t).mean;
        if (s > curS + 1e-6) {
          cur = t;
          curS = s;
          improved = true;
        }
      };
      for (let i = 0; i < 5; i++) {
        for (const c of cardPool) {
          if (cur.slots.some((s, j) => j !== i && idx.cards.get(s.cardId).characterId === c.ch) || cur.slots[i].cardId === c.id) continue;
          tryTeam({ ...cur, slots: cur.slots.map((s, j) => (j === i ? { ...s, cardId: c.id } : s)) });
        }
        for (const sid of snapPool) {
          if (cur.slots.some((s) => s.snapId === sid)) continue;
          tryTeam({ ...cur, slots: cur.slots.map((s, j) => (j === i ? { ...s, snapId: sid } : s)) });
        }
        for (let j = i + 1; j < 5; j++) {
          tryTeam({ ...cur, slots: cur.slots.map((s, k) => (k === i ? { ...s, snapId: cur.slots[j].snapId } : k === j ? { ...s, snapId: cur.slots[i].snapId } : s)) });
        }
        if (i !== cur.leaderSlot) tryTeam({ ...cur, leaderSlot: i });
      }
      if (!improved) break;
    }
    return cur;
  };
  let bestTeam = null;
  for (const st of starts) {
    const t = climb(st);
    if (!bestTeam || score(t).mean > score(bestTeam).mean) bestTeam = t;
  }
  return { team: centerLeader(bestTeam), ...score(bestTeam), evals, score };
}
