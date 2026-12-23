// 自選歌曲在背景搜尋，兩者兼顧時先算本曲最高 pt，再算達標隊伍的最高獎章。
// 訊息：{ id, songId, diff, eventId, state, opts } → { id, result } 或 { id, error }
// 回傳的結果不含 eval（評估在主執行緒重算，很快），只有隊伍、目標值、證明與比較隊伍。
import { optimizeEventTeam } from '../src/engine/event-optimize.js?v=20261223-1';
import * as E from '../src/engine/index.js';

let idxP = null;
const charts = new Map();
const loadIdx = () => (idxP ??= fetch('data/game.json').then((r) => r.json()).then((g) => E.createIndex(g)));
async function loadChart(idx, song, diff) {
  const key = `${song.id}:${diff}`;
  if (!charts.has(key)) charts.set(key, fetch('data/' + song.charts[diff].file).then((r) => r.json()).then((c) => E.prepareChart(idx, c)));
  return charts.get(key);
}
const slim = (x) => (x ? { team: x.team, value: x.value } : null);

self.onmessage = async (ev) => {
  const { id, songId, diff, eventId, state, opts } = ev.data;
  try {
    const idx = await loadIdx();
    const song = idx.songs.get(songId);
    const pc = await loadChart(idx, song, diff);
    const event = E.eventById(idx, eventId);
    const r = optimizeEventTeam(idx, state, song, pc, event, opts);
    self.postMessage({
      id,
      result: {
        team: r.team,
        value: r.value,
        objective: r.objective,
        minPoint: r.minPoint, maxPoint: r.maxPoint, autoLoss: r.autoLoss,
        norm: r.norm,
        proven: r.proven,
        upperBound: r.upperBound,
        notes: r.notes,
        stats: r.stats,
        compare: { scoreBest: slim(r.compare.scoreBest), bonusBest: slim(r.compare.bonusBest), current: slim(r.compare.current) },
      },
    });
  } catch (e) {
    self.postMessage({ id, error: String(e?.message ?? e) });
  }
};
