import { chartData } from './chart-data.js?v=20261230-7';
import { createIndex, prepareChart } from '../src/engine/index.js?v=20261230-7';
import { rebuildSongTable } from './songtable-model.js?v=20261230-7';
import { songPool, tableWorkerCount, PoolUnavailable } from './songtable-pool.js?v=20261230-7';

self.onmessage = async ({data:{game,state}}) => {
  // 瀏覽器不支援或擋下「在背景執行緒裡再開執行緒」時，就在這裡逐首計算。
  const count = globalThis.Worker ? tableWorkerCount(globalThis.navigator?.hardwareConcurrency) : 1;
  let pool = null;
  try {
    const idx = createIndex(game);
    const create = () => new Worker(new URL('./songtable-part-worker.js?v=20261230-7', import.meta.url), { type: 'module' });
    const rebuild = runSongs => rebuildSongTable(idx,state,async song => {
      return prepareChart(idx, await chartData(song.charts.expert));
    },{ onProgress:(done,total,phase) => self.postMessage({done,total,phase}), runSongs });
    const shared = (kind, sets, onResult, songs) => (pool ??= songPool(count, create, { game, state }, songs)).run(kind, sets, onResult);
    const table = count > 1
      ? await rebuild(shared).catch(err => {
        if (!(err instanceof PoolUnavailable)) throw err;
        pool?.stop();
        return rebuild();
      })
      : await rebuild();
    self.postMessage({table});
  } catch (err) { self.postMessage({error:err.message}); }
  finally { pool?.stop(); }
};
