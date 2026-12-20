import { createIndex, prepareChart, arenaSong } from '../src/engine/index.js';
import { optimizeArenaRows } from './arena-swap.js';
import { compareArenaTeams } from '../src/engine/gekisou-optimize.js';

// 一個 worker 只處理一組舞台條件。切換條件時由畫面終止先前的搜尋。
self.onmessage = async ({ data: { state, ids, diff, opts, previous } }) => {
  try {
    const idx = createIndex(await (await fetch('data/game.json')).json());
    const rows = [];
    for (const id of [...ids, ...previous.keys()]) {
      const song = idx.songs.get(id);
      const chart = await (await fetch('data/' + song.charts[diff].file)).json();
      const pc = prepareChart(idx, chart);
      const result = previous.get(id) ?? optimizeArenaRows(idx, state, song, pc, opts);
      if (!previous.has(id)) self.postMessage({ id, result });
      rows.push({ ...result, song: arenaSong(idx, song, opts), pc });
    }
    if (rows.length > 1) {
      const { stable } = compareArenaTeams(idx, state, rows, opts);
      self.postMessage({ stable, best: rows.map(r => [r.song.id, r.best]) });
    } else self.postMessage({ done: true });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
