import { createIndex, prepareChart } from '../src/engine/index.js';
import { rebuildSongTable } from './songtable-model.js';

self.onmessage = async ({data:{game,state}}) => {
  try {
    const idx = createIndex(game);
    const table = await rebuildSongTable(idx,state,async song => {
      const res = await fetch('data/' + song.charts.expert.file);
      if (!res.ok) throw Error('讀取譜面失敗，請檢查連線。');
      return prepareChart(idx,await res.json());
    },{onProgress:(done,total,phase) => self.postMessage({done,total,phase})});
    self.postMessage({table});
  } catch (err) { self.postMessage({error:err.message}); }
};
