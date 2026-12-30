// 活動一般演出使用同一份非支配隊伍，讓各目標與全曲門檻共用。
// 指定有限節點預算的離線呼叫保留原有上界與未完成標記。
import { searchEventFrontier, eventPolicy, entryAtPoint } from './event-frontier.js?v=20261230-7';
import { optimizeEventTeam, evaluateEventTeam, autoValue } from './event-optimize.js?v=20261230-7';
import { stateFingerprint } from './fingerprint.js?v=20261230-7';
import { optimizeChallengeTeam } from './challenge-optimize.js?v=20261230-7';
import { optimizeTrialTeam } from './trial-optimize.js?v=20261230-7';
import { teamStatBonus } from './event.js?v=20261230-7';

export const CHALLENGE_SEARCH_VERSION = 2; // 收益相同時取最高平均分，獨立更新挑戰曲快取
export const EVENT_SEARCH_VERSION = 4; // 每組收益保留已驗證的最高平均分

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

// 若快取只有兩個端點，補算兼顧隊時也沿用完整前緣的同收益選隊規則。
export function buildAutoEntry(idx, state, song, pc, event, { norm }, pairCache) {
  const { frontier } = searchEventFrontier(idx, state, song, pc, event, { pairCache });
  const { auto } = eventPolicy(frontier, norm.point, norm.item);
  const value = autoValue(auto.valuePoint, auto.valueItem, norm);
  return { ...auto, value, upperBound: value };
}

export function buildBalancedEntry(idx, state, song, pc, event, minPoint, _pointTeam, pairCache) {
  const { frontier } = searchEventFrontier(idx, state, song, pc, event, { pairCache });
  const e = entryAtPoint(frontier, minPoint);
  return e && { ...e, value: e.valueItem, upperBound: e.valueItem };
}

/**
 * 一首歌的總表列（pt 最佳、獎章最佳、目前的隊）。平行計算時每個 worker 各自呼叫；pairCache 只是「卡×快照」綜合力的備忘表，
 * 共不共用都不影響結果。
 * @param opts { perfectRate?, currentTeam?, pointMaxNodes?, itemMaxNodes?, mixMaxNodes?, pairCache? }
 */
export function buildEventTableRow(idx, state, song, pc, event, opts = {}) {
  if (![opts.pointMaxNodes, opts.itemMaxNodes, opts.mixMaxNodes].some(Number.isFinite)) {
    const { frontier, stats } = searchEventFrontier(idx, state, song, pc, event, opts);
    const point = frontier[0], item = frontier.at(-1);
    const valued = (entry, value) => ({ ...entry, value, upperBound: value });
    // 舊版離線總表的 mix 欄仍採連續的五五加權。工作台直接查 frontier。
    let mix = null;
    if (!opts.skipMix) {
      for (const e of frontier) {
        const v = (e.valuePoint / point.valuePoint + e.valueItem / item.valueItem) / 2;
        if (!mix || v > mix.value) mix = valued(e, v);
      }
    }
    const cur = opts.currentTeam?.slots?.every(s => s.cardId)
      ? evaluateEventTeam(idx, state, opts.currentTeam, song, pc, event, opts) : null;
    const ch = song.charts?.expert ?? {};
    return {
      id: song.id, title: song.title, bandIds: song.bandIds, level: ch.displayLevel ?? ch.level,
      thresholds: song.scoreRanks, frontier, ms: stats.ms,
      point: valued(point, point.valuePoint), item: valued(item, item.valueItem), mix,
      current: cur ? { valuePoint: cur.value.point, valueItem: cur.value.item,
        ranks: cur.rankProbs.map(x => [x.rank, x.p]), mean: cur.score.total } : null,
    };
  }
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
      ' 活動模式總表：每首 EXPERT 的「每場期望活動 pt」與「每場期望活動獎章」最佳隊伍（不含加速倍率；120 種技能順序平均；在模型內證明最佳的標 proven，同收益平均分已驗證標 scoreProven）；mix＝兩者各半的兼顧隊；trial＝試煉樂曲的高分隊（不保證最佳）；challenge＝挑戰演出收益優先，同收益取最高平均分（每場的值是消耗最少的挑戰 pt 時的）。' +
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
 * @returns {{ difficulty, songs: [{ id, title, team, point, item, bonus, maxBonus, ranks, mean, min, max, margin, power, proven, scoreProven }], missing: [歌名] } | null}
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
    songs.push({ id: m.songId, title, team: strip(r.team), point: e.expected.point, item: e.expected.item, bonus: { point: e.bonus.point, item: e.bonus.item }, maxBonus: r.maxBonus, ranks: e.rankProbs.map((x) => [x.rank, x.p]), mean: e.average, min: e.minScore, max: e.maxScore, margin: e.margin, power: e.power.total, proven: r.proven, scoreProven: r.scoreProven });
  }
  return { searchVersion: CHALLENGE_SEARCH_VERSION, difficulty: 'expert', songs, missing };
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
