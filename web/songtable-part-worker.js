// 總表重算的分工執行緒：由 songtable-worker.js 開啟，一次算一首歌。
import { createIndex } from '../src/engine/index.js?v=20261230-7';
import { songTasks } from '../src/engine/songtable.js?v=20261230-7';

let idx, state;
const pairCache = { a: new Map() }; // 同一份卡庫跨歌曲共用

self.onmessage = ({ data }) => {
  if (data.game) { idx = createIndex(data.game); state = data.state; return; }
  const { kind, j, songId, pc, sets } = data;
  try {
    self.postMessage({ j, value: songTasks[kind](idx, state, { song: idx.songs.get(songId), pc }, sets, pairCache) });
  } catch (err) { self.postMessage({ error: err.message }); }
};
