// 活動模式的全曲目總表：每首歌（EXPERT）「每場期望活動 pt」與「每場期望活動獎章」最高的隊伍。
// Node 腳本（tools/build-event-table.mjs）用；瀏覽器端也可以呼叫（會花幾分鐘，介面目前不提供重算）。
//
// 取捨：只算 pt 與獎章兩個目標（pt 每首約 1～3 秒；獎章沒證明的歌每首約 15 秒，全部約 15～20 分鐘）。兩者加權（mix）每首要 10～30 秒，
// 100 首會到半小時以上，所以總表不存 mix；介面選了 mix 時，對選中的那一首當場算（Web Worker）。
// 評價門檻每首不同、基礎值只看評價，所以「哪首歌最容易拿到高評價＋高加成」就是這張表要回答的。

import { optimizeEventTeam } from './event-optimize.js';
import { stateFingerprint } from './fingerprint.js';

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
    const base = { perfectRate: opts.perfectRate, pairCache, currentTeam: opts.currentTeam };
    const pt = optimizeEventTeam(idx, state, song, pc, event, { ...base, objective: 'point' });
    // 獎章目標在強隊的歌收斂得慢（SS＋部分加成快照的組合很多），給比較大的節點預算；仍可能沒證明，總表會標 proven:false 與上界
    const it = optimizeEventTeam(idx, state, song, pc, event, { ...base, objective: 'item', maxNodes: opts.itemMaxNodes ?? 8_000_000 });
    const ch = song.charts?.expert ?? {};
    rows.push({
      id: song.id,
      title: song.title,
      bandIds: song.bandIds,
      level: ch.displayLevel ?? ch.level,
      thresholds: song.scoreRanks,
      point: summary(pt),
      item: summary(it),
      current: pt.compare.current ? { valuePoint: pt.compare.current.eval.value.point, valueItem: pt.compare.current.eval.value.item, ranks: pt.compare.current.eval.rankProbs.map((x) => [x.rank, x.p]), mean: pt.compare.current.eval.score.total } : null,
      ms: pt.stats.ms + it.stats.ms,
    });
    done++;
    opts.onProgress?.(done, songs.length);
  }
  return {
    _about:
      (opts.source ?? '') +
      ' 活動模式總表：每首 EXPERT 的「每場期望活動 pt」與「每場期望活動獎章」最佳隊伍（不含加速倍率；120 種技能順序平均；在模型內證明最佳的標 proven）。' +
      '帳號資料是 web/presets/my-account.json（2026-11-30 起含 T.G.W 16 與反推的 millsage 等級，docs/event.md）；帳號升級後要重算。',
    generatedAt: new Date().toISOString(),
    event: { id: event.id, name: event.name, startAt: event.startAt, endAt: event.endAt },
    accountFingerprint: stateFingerprint(state),
    perfectRate: opts.perfectRate ?? 1,
    songs: rows,
    stats: { ms: Date.now() - t0, provenPoint: rows.filter((r) => r.point?.proven).length, provenItem: rows.filter((r) => r.item?.proven).length },
  };
}
