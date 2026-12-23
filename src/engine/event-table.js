// 活動模式的全曲目總表：每首歌（EXPERT）「每場期望活動 pt」與「每場期望活動獎章」最高的隊伍。
// 網頁先建立 pt 與獎章排行，再按使用者設定的 pt 下限搜尋兼顧隊。
//
// 離線腳本每首算三種隊：pt 最佳、獎章最佳、兩者各半的兼顧隊。單執行緒每首約 9 秒（最慢約 40 秒）；tools/build-event-table.mjs 預設用多個 worker
// 同時算不同的歌，8 核心約 3 分鐘，結果相同（2026-12-19 加速後的數字，見 docs/event.md）。
// 評價門檻每首不同、基礎值只看評價，所以「哪首歌最容易拿到高評價＋高加成」就是這張表要回答的。

import { optimizeEventTeam } from './event-optimize.js?v=20261223-1';
import { stateFingerprint } from './fingerprint.js';
import { optimizeChallengeTeam } from './challenge-optimize.js';
import { optimizeTrialTeam } from './trial-optimize.js';
import { teamStatBonus } from './event.js';

export const EVENT_SEARCH_VERSION = 2; // 完整搜尋，活動 pt 相同時優先獎章

const strip = (t) => (t ? { leaderSlot: t.leaderSlot, slots: t.slots.map((s) => ({ cardId: s.cardId, snapId: s.snapId ?? null })) } : null);
const summary = (r) =>
  r?.team
    ? {
        value: r.value,
        proven: r.proven,
        upperBound: r.upperBound,
        team: strip(r.team),
        power: r.eval.power.total,
        mean: r.eval.score.total,
        bonus: { point: r.eval.bonus.point, item: r.eval.bonus.item },
        ranks: r.eval.rankProbs.map((x) => [x.rank, x.p]),
        valuePoint: r.eval.value.point,
        valueItem: r.eval.value.item,
      }
    : null;

// 全曲使用同一對最高值，才可以跨歌曲比較 pt 和獎章的保留比例。
export function buildAutoEntry(idx, state, song, pc, event, { norm, pointTeam, itemTeam }, pairCache) {
  return summary(optimizeEventTeam(idx, state, song, pc, event, {
    objective: 'mix', pointLoss: 'auto', norm, pointTeam, itemTeam, pairCache,
  }));
}

// 已知全曲 pt 門檻後，再搜尋達標隊伍。不能只在原有幾支推薦隊中挑選。
export function buildBalancedEntry(idx, state, song, pc, event, minPoint, pointTeam, pairCache) {
  return summary(optimizeEventTeam(idx, state, song, pc, event, {
    objective: 'item', minPoint, pointTeam, pairCache, maxNodes: Infinity,
  }));
}

/**
 * 一首歌的總表列（pt 最佳、獎章最佳、目前的隊）。平行計算時每個 worker 各自呼叫；pairCache 只是「卡×快照」綜合力的備忘表，
 * 共不共用都不影響結果。
 * @param opts { perfectRate?, currentTeam?, pointMaxNodes?, itemMaxNodes?, mixMaxNodes?, pairCache? }
 */
export function buildEventTableRow(idx, state, song, pc, event, opts = {}) {
  const base = { perfectRate: opts.perfectRate, pairCache: opts.pairCache ?? { a: new Map() }, currentTeam: opts.currentTeam };
  const pt = optimizeEventTeam(idx, state, song, pc, event, { ...base, objective: 'point', maxNodes: opts.pointMaxNodes ?? 60_000_000 });
  // 獎章目標的組合最多，給比較大的節點預算（12-19 的帳號最多用約 1400 萬）；萬一沒證明完，總表會標 proven:false 與上界
  const it = optimizeEventTeam(idx, state, song, pc, event, { ...base, objective: 'item', maxNodes: opts.itemMaxNodes ?? 60_000_000 });
  // 兼顧隊（pt 與獎章各自除以這首的最佳值後各半）：有了兩個最佳值當基準，每首約 2 秒
  const mx = !opts.skipMix && pt.team && it.team ? optimizeEventTeam(idx, state, song, pc, event, { ...base, objective: 'mix', mixWeight: 0.5, norm: { point: pt.value, item: it.value }, maxNodes: opts.mixMaxNodes ?? 30_000_000 }) : null;
  const ch = song.charts?.expert ?? {};
  return {
    id: song.id,
    title: song.title,
    bandIds: song.bandIds,
    level: ch.displayLevel ?? ch.level,
    thresholds: song.scoreRanks,
    point: summary(pt),
    item: summary(it),
    mix: mx?.team ? { ...summary(mx), proven: mx.proven && pt.proven && it.proven } : null,
    current: pt.compare.current ? { valuePoint: pt.compare.current.eval.value.point, valueItem: pt.compare.current.eval.value.item, ranks: pt.compare.current.eval.rankProbs.map((x) => [x.rank, x.p]), mean: pt.compare.current.eval.score.total } : null,
    ms: pt.stats.ms + it.stats.ms + (mx?.stats.ms ?? 0),
  };
}

/** 把每首的列（照歌曲順序）組成總表；ms＝整體耗時 */
export function assembleEventTable(rows, state, event, opts = {}, ms = 0) {
  return {
    _about:
      (opts.source ?? '') +
      ' 活動模式總表：每首 EXPERT 的「每場期望活動 pt」與「每場期望活動獎章」最佳隊伍（不含加速倍率；120 種技能順序平均；在模型內證明最佳的標 proven）；mix＝兩者各半的兼顧隊；trial＝試煉樂曲的高分隊（不保證最佳）；challenge＝挑戰演出報酬最高的隊（每場的值是消耗最少的挑戰 pt 時的）。' +
      '帳號資料是 web/presets/my-account.json（由 validation/ 的抄錄檔重建，資料到哪一次截圖見該檔的 _about；docs/event.md）；帳號升級後要重算。',
    generatedAt: new Date().toISOString(),
    searchVersion: EVENT_SEARCH_VERSION,
    version: opts.version,
    event: { id: event.id, name: event.name, startAt: event.startAt, endAt: event.endAt },
    accountFingerprint: stateFingerprint(state),
    perfectRate: opts.perfectRate ?? 1,
    songs: rows,
    trial: opts.trial ?? null,
    challenge: opts.challenge ?? null,
    stats: { ms, provenPoint: rows.filter((r) => r.point?.proven).length, provenItem: rows.filter((r) => r.item?.proven).length },
  };
}

/**
 * 試煉樂曲的高分隊（活動有 trialMusics 才有）。loadChart(songId)＝那首 EXPERT 的 prepareChart 結果，沒有譜面回傳 null。
 * @returns {{ difficulty, steps, songs: [{ id, title, team, mean, min, max, power, stat: [{ card, snap }] }], total } | null}
 */
export function buildEventTrial(idx, state, event, loadChart, opts = {}) {
  const list = (event?.trialMusics ?? []).filter((m) => m.songId);
  if (!list.length) return null;
  const songs = [];
  for (const m of list) {
    const pc = loadChart(m.songId);
    if (!pc) continue;
    // 兩輪：先在強度前 28 名裡找，再把找到的隊當起點、用全部的卡和快照繼續換（第二輪不會比第一輪差）
    const r1 = optimizeTrialTeam(idx, state, event, m.songId, pc, { perfectRate: opts.perfectRate, pool: 28 });
    const r = optimizeTrialTeam(idx, state, event, m.songId, pc, { perfectRate: opts.perfectRate, pool: 9999, seedTeams: [r1.team] });
    songs.push({ id: m.songId, title: idx.songs.get(m.songId)?.title, team: strip(r.team), mean: r.mean, min: r.min, max: r.max, power: r.power, stat: teamStatBonus(idx, state, r.team, event).slots.map((s) => ({ card: s.card, snap: s.snap })) });
  }
  return { difficulty: 'expert', steps: event.trialTotalScoreSteps ?? [], songs, total: songs.reduce((a, s) => a + s.mean, 0) };
}

/**
 * 挑戰演出報酬最高的隊（活動有 challengeMusics 才有）。每場的 pt／獎章是倍率 1（消耗 200 挑戰 pt）時的期望值，介面再乘消耗倍率。
 * loadChart(songId)＝那首 EXPERT 的 prepareChart 結果，沒有譜面回傳 null（那首列進 missing）。
 * @returns {{ difficulty, songs: [{ id, title, team, point, item, bonus, maxBonus, ranks, min, max, margin, power, proven }], missing: [歌名] } | null}
 */
export function buildEventChallenge(idx, state, event, loadChart, opts = {}) {
  const list = event?.challengeMusics ?? [];
  if (!list.length) return null;
  const songs = [];
  const missing = [];
  for (const m of list) {
    const title = idx.songs.get(m.songId)?.title ?? String(m.songId);
    const pc = loadChart(m.songId);
    const r = pc ? optimizeChallengeTeam(idx, state, event, m.songId, pc, { perfectRate: opts.perfectRate, cost: 200 }) : null;
    if (!r?.team) {
      missing.push(title);
      continue;
    }
    const e = r.eval;
    songs.push({ id: m.songId, title, team: strip(r.team), point: e.expected.point, item: e.expected.item, bonus: { point: e.bonus.point, item: e.bonus.item }, maxBonus: r.maxBonus, ranks: e.rankProbs.map((x) => [x.rank, x.p]), min: e.minScore, max: e.maxScore, margin: e.margin, power: e.power.total, proven: r.proven });
  }
  return { difficulty: 'expert', songs, missing };
}

/**
 * @param songs [{ song, pc }]
 * @param event game.events 的一筆
 * @param opts { onProgress?, signal?, perfectRate?, source?, currentTeam?（一起評估，看「目前的隊」在每首的值） }
 */
export async function buildEventTableData(idx, state, songs, event, opts = {}) {
  const t0 = Date.now();
  const pairCache = { a: new Map() };
  const rows = [];
  let done = 0;
  for (const { song, pc } of songs) {
    if (opts.signal?.aborted) {
      const e = new Error('已取消');
      e.name = 'AbortError';
      throw e;
    }
    rows.push(buildEventTableRow(idx, state, song, pc, event, { ...opts, pairCache }));
    done++;
    opts.onProgress?.(done, songs.length);
  }
  const byId = new Map(songs.map((x) => [x.song.id, x.pc]));
  const trial = opts.trial ?? buildEventTrial(idx, state, event, (id) => byId.get(id) ?? null, opts);
  const challenge = opts.challenge ?? buildEventChallenge(idx, state, event, (id) => byId.get(id) ?? null, opts);
  return assembleEventTable(rows, state, event, { ...opts, version: idx.game.meta?.builtAt, trial, challenge }, Date.now() - t0);
}
