// 全曲目最佳隊伍總表（一般演出）：對每首歌跑自動編隊（前 3 名），再算「只存 k 隊」時各首用其中最好一隊的損失。
// Node 腳本（tools/build-song-table.mjs）與瀏覽器（「重新計算總表」）共用。可分批執行、回報進度、取消。

import { optimizeTeam, evaluateTeam } from './optimize.js?v=20261230-7';
import { stateFingerprint } from './fingerprint.js?v=20261230-7';

export const SONG_TABLE_TOP_N = 3; // 每首另外留前 3 名（看「差不多」與當作存隊的候選）
export const SONG_TABLE_K_MAX = 8;
export const NOISE = 0.02; // 技能順序隨機造成的浮動約 ±2%：差距小於這個就當作「差不多」
export const REC_LOSS = 0.01; // 建議 k：每首的損失都小於 1%

const strictKey = (t) => `${t.slots[t.leaderSlot].cardId}|${t.slots.map((s) => `${s.cardId}:${s.snapId ?? '-'}`).sort().join(',')}`;
const cardKey = (t) => t.slots.map((s) => s.cardId).sort((a, b) => a - b).join(',');

const plainTeam = (t) => ({ leaderSlot: t.leaderSlot, slots: t.slots.map((s) => ({ cardId: s.cardId, snapId: s.snapId ?? null })) });

/** 一首歌一份、彼此獨立的計算。結果只含資料，可以在別的執行緒算完再傳回。 */
export const songTasks = {
  /** 最佳隊伍與前 3 名 */
  best(idx, state, { song, pc }, _sets, pairCache) {
    const r = optimizeTeam(idx, state, song, pc, { pairCache, topN: SONG_TABLE_TOP_N });
    const best = r.ranked[0];
    const ev = evaluateTeam(idx, state, best.team, song, pc, { orderRange: true });
    return {
      team: plainTeam(best.team),
      power: ev.power.total,
      mean: ev.score.total,
      min: ev.score.range.min,
      max: ev.score.range.max,
      alts: r.ranked.slice(1).map((x) => ({ team: plainTeam(x.team), power: x.power.total, mean: x.score.total })),
      proven: r.proven,
    };
  },
  /** 每組 5 張卡在這首重新選隊長與快照後的平均分 */
  cardSets: (idx, state, { song, pc }, sets, pairCache) => sets.map((cardIds) => optimizeTeam(idx, state, song, pc, { cardIds, pairCache }).score.total),
};

/**
 * @param songs [{ song, pc, difficulty }]（song＝idx.songs 的項目；pc＝prepareChart 的結果）
 * @param opts { onProgress?: (done, total, phase) => void, signal?: AbortSignal, yieldEvery?: number（每幾個步驟讓出一次執行緒，瀏覽器用）,
 *   cardSet?: boolean（是否也算「卡組觀點」，預設 true）, source?: string（記在 _about）,
 *   runSongs?: (kind, sets, onResult(j, value), songs) => Promise（把 songTasks[kind] 分給多個執行緒；省略就在這裡逐首算） }
 */
export async function buildSongTableData(idx, state, songs, opts = {}) {
  const t0 = Date.now();
  const pairCache = { a: new Map() };
  const teams = new Map();
  const addTeam = (team) => {
    const key = strictKey(team);
    if (!teams.has(key)) teams.set(key, { key, team });
    return key;
  };
  const withCardSet = opts.cardSet !== false;
  let done = 0;
  let total = songs.length * 2 + (withCardSet ? songs.length : 0); // 粗估：編隊、分數矩陣、卡組
  const tick = (phase) => {
    done++;
    if (opts.signal?.aborted) {
      const e = new Error('已取消');
      e.name = 'AbortError';
      throw e;
    }
    opts.onProgress?.(done, total, phase);
  };
  const step = async (phase) => {
    tick(phase);
    // 讓出執行緒：MessageChannel 不受背景分頁的計時器限制
    if (opts.yieldEvery && done % opts.yieldEvery === 0) await new Promise((r) => { const ch = new MessageChannel(); ch.port1.onmessage = () => { ch.port1.close(); r(); }; ch.port2.postMessage(0); });
  };

  // 每首各算一次，依歌曲順序收好；先算完哪一首不影響結果。
  const eachSong = async (phase, kind, sets) => {
    const out = new Array(songs.length);
    if (opts.runSongs) await opts.runSongs(kind, sets, (j, value) => { out[j] = value; tick(phase); }, songs);
    else for (let j = 0; j < songs.length; j++) {
      out[j] = songTasks[kind](idx, state, songs[j], sets, pairCache);
      await step(phase);
    }
    return out;
  };

  // ---- 1. 每首的最佳隊伍（＋前 3 名）----
  const rows = [];
  let proven = 0;
  const found = await eachSong('編隊', 'best');
  for (const [j, { song, difficulty = 'expert' }] of songs.entries()) {
    const r = found[j];
    if (r.proven) proven++;
    const ch = song.charts?.[difficulty] ?? {};
    rows.push({
      id: song.id,
      title: song.title,
      bandIds: song.bandIds,
      level: ch.displayLevel ?? ch.level,
      notes: ch.notes,
      team: addTeam(r.team),
      power: r.power,
      mean: r.mean,
      min: r.min,
      max: r.max,
      alts: r.alts.map((x) => ({ ...x, team: addTeam(x.team) })),
      proven: r.proven,
    });
  }

  // ---- 2. 只存 k 隊：候選＝各首前 3 名；分數矩陣用引擎實算 ----
  const cand = [...teams.values()];
  const score = cand.map(() => new Array(rows.length));
  for (let j = 0; j < rows.length; j++) {
    for (let t = 0; t < cand.length; t++) score[t][j] = evaluateTeam(idx, state, cand[t].team, songs[j].song, songs[j].pc).score.total;
    await step('存隊分析');
  }
  const bestOf = rows.map((r) => r.mean);

  // 卡組觀點：同 5 張卡，每首重新選隊長與快照
  const cardSets = new Map();
  for (const c of cand) if (!cardSets.has(cardKey(c.team))) cardSets.set(cardKey(c.team), c.team.slots.map((s) => s.cardId));
  const csList = [...cardSets.entries()];
  const csScore = csList.map(() => new Array(rows.length));
  if (withCardSet) {
    const scores = await eachSong('卡組分析', 'cardSets', csList.map(([, cardIds]) => cardIds));
    scores.forEach((list, j) => list.forEach((x, t) => { csScore[t][j] = x; }));
  }

  const selectK = (M, k) => {
    const n = bestOf.length;
    const value = (S) => {
      let v = 0;
      for (let j = 0; j < n; j++) v += Math.max(...S.map((t) => M[t][j])) / bestOf[j];
      return v;
    };
    const S = [];
    while (S.length < Math.min(k, M.length)) {
      let bi = -1;
      let bv = -Infinity;
      for (let t = 0; t < M.length; t++) {
        if (S.includes(t)) continue;
        const v = value([...S, t]);
        if (v > bv) [bi, bv] = [t, v];
      }
      S.push(bi);
    }
    for (let improved = true; improved; ) {
      improved = false;
      const cur = value(S);
      for (let i = 0; i < S.length && !improved; i++) {
        for (let t = 0; t < M.length && !improved; t++) {
          if (S.includes(t)) continue;
          const T = S.slice();
          T[i] = t;
          if (value(T) > cur + 1e-12) {
            S.splice(0, S.length, ...T);
            improved = true;
          }
        }
      }
    }
    const loss = bestOf.map((b, j) => 1 - Math.max(...S.map((t) => M[t][j])) / b);
    const use = bestOf.map((_, j) => S.reduce((bt, t) => (M[t][j] > M[bt][j] ? t : bt), S[0]));
    const count = new Map(S.map((t) => [t, use.filter((u) => u === t).length]));
    S.sort((a, b) => count.get(b) - count.get(a));
    return { picks: S, meanLoss: loss.reduce((a, b) => a + b, 0) / loss.length, maxLoss: Math.max(...loss), within: loss.filter((x) => x < NOISE).length, use, loss };
  };
  const fmtSel = (list, labelOf) =>
    list.map((x, i) => ({
      k: i + 1,
      meanLossPct: +(x.meanLoss * 100).toFixed(2),
      maxLossPct: +(x.maxLoss * 100).toFixed(2),
      songsWithin2pct: x.within,
      teams: x.picks.map(labelOf),
      songsPerTeam: x.picks.map((t) => x.use.filter((u) => u === t).length),
      // 每首（與 songs 同順序）：用第幾隊（1 起算，對應 teams）、相對該首最佳的損失 %
      perSong: x.use.map((t, j) => [x.picks.indexOf(t) + 1, +(x.loss[j] * 100).toFixed(2)]),
    }));

  const strict = [];
  const cardset = [];
  for (let k = 1; k <= SONG_TABLE_K_MAX; k++) {
    strict.push(selectK(score, k));
    if (withCardSet) cardset.push(selectK(csScore, k));
  }
  const recK = strict.findIndex((x) => x.maxLoss < REC_LOSS) + 1 || SONG_TABLE_K_MAX;
  const minK = strict.findIndex((x) => x.maxLoss < NOISE) + 1 || SONG_TABLE_K_MAX;
  const rec = strict[recK - 1];
  rows.forEach((row, j) => {
    row.saved = { team: cand[rec.use[j]].key, mean: score[rec.use[j]][j], lossPct: +(rec.loss[j] * 100).toFixed(2) };
  });
  total = done;
  opts.onProgress?.(done, total, '完成');
  return {
    _about:
      '全曲目最佳隊伍總表（一般演出、EXPERT、ALL PERFECT、LIFE ≥ 900）。' + (opts.source ?? '') +
      '帳號資料有變（升級、新卡）就要重算。分數是 120 種技能順序的平均，min／max 是 120 種的範圍。',
    version: idx.game.meta?.builtAt,
    generatedAt: new Date().toISOString(),
    accountFingerprint: stateFingerprint(state),
    noisePct: NOISE * 100,
    songs: rows,
    teams: Object.fromEntries([...teams.values()].map((t) => [t.key, t.team])),
    saved: {
      recommendedK: recK,
      minimalK: minK,
      rule: `建議 k＝每首歌的損失都小於 ${REC_LOSS * 100}% 的最小 k；最少 k＝每首都小於 ${NOISE * 100}%（技能順序浮動，單場分不出來）的最小 k。候選隊伍＝各首的前 ${SONG_TABLE_TOP_N} 名。`,
      strict: fmtSel(strict, (t) => cand[t].key),
      cardSet: withCardSet ? fmtSel(cardset, (t) => csList[t][0]) : [],
    },
    stats: { songs: rows.length, proven, candidates: cand.length, cardSets: csList.length, ms: Date.now() - t0 },
  };
}
