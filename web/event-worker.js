// 自選歌曲一次取得所有報酬與比較隊伍，切換目標不需要再派工。
import { buildCustomEvent } from '../src/engine/event-frontier.js?v=20261223-2';
import { createIndex, eventById, prepareChart } from '../src/engine/index.js';

let idx, fingerprint, pairCache;
self.onmessage = async ({ data }) => {
  const { id, songId, diff, eventId, state, opts, knownFrontier } = data;
  try {
    if (!idx) idx = createIndex(await (await fetch('data/game.json')).json());
    if (fingerprint !== data.fingerprint || !pairCache) {
      fingerprint = data.fingerprint;
      pairCache = { a: new Map() };
    }
    const song = idx.songs.get(songId);
    const chart = await fetch('data/' + song.charts[diff].file);
    if (!chart.ok) throw Error('無法讀取譜面。');
    const pc = prepareChart(idx, await chart.json());
    const result = buildCustomEvent(idx, state, song, pc, eventById(idx, eventId), { ...opts, pairCache }, knownFrontier);
    self.postMessage({ id, result });
  } catch (e) {
    self.postMessage({ id, error: String(e?.message ?? e) });
  }
};
