import { chartData } from './chart-data.js?v=20261229-1';
import { createIndex, prepareChart } from '../src/engine/index.js?v=20261230-1';
import { rebuildSongTable } from './songtable-model.js?v=20261230-1';

self.onmessage = async ({data:{game,state}}) => {
  try {
    const idx = createIndex(game);
    const table = await rebuildSongTable(idx,state,async song => {
      return prepareChart(idx, await chartData(song.charts.expert));
    },{onProgress:(done,total,phase) => self.postMessage({done,total,phase})});
    self.postMessage({table});
  } catch (err) { self.postMessage({error:err.message}); }
};
