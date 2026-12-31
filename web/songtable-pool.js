// 總表重算時，把「一首歌一份」的計算分給幾個背景執行緒同時做。結果依歌曲編號放回，和單一執行緒算的相同。

/** 最多用一半的核心，上限 4 個，重算時電腦仍可順暢做其他事。 */
export const tableWorkerCount = cores => Math.max(1, Math.min(4, Math.floor((cores || 2) / 2)));

/** 開不了分工執行緒。改用單一執行緒仍算得出來，和計算本身出錯不同。 */
export class PoolUnavailable extends Error {}

/**
 * @param create () => Worker（songtable-part-worker.js）
 * @param init { game, state } 每個執行緒開始時收到一次
 * @param songs [{ song, pc }]
 */
export function songPool(count, create, init, songs) {
  const workers = [];
  function stop() { for (const w of workers.splice(0)) w.terminate(); }
  try {
    for (let i = 0; i < Math.min(count, songs.length); i++) {
      const w = create();
      workers.push(w);
      w.postMessage(init);
    }
  } catch (cause) {
    // 建構時就被瀏覽器拒絕的話，不會有 onerror，也還沒有 pool 可以交給呼叫端清理。
    stop();
    throw new PoolUnavailable('無法啟動歌曲總表計算', { cause });
  }
  return {
    /** 每首歌各算一次；先做完的執行緒接著領下一首。任何一首失敗就整批失敗。 */
    run: (kind, sets, onResult) => new Promise((resolve, reject) => {
      let next = 0, left = songs.length;
      const give = w => {
        if (next >= songs.length) return;
        const j = next++;
        w.postMessage({ kind, j, songId: songs[j].song.id, pc: songs[j].pc, sets });
      };
      if (!left) resolve();
      for (const w of workers) {
        w.onerror = e => { e.preventDefault?.(); reject(new PoolUnavailable('無法啟動歌曲總表計算，請重新載入。')); };
        w.onmessage = ({ data }) => {
          try {
            if (data.error) throw Error(data.error);
            onResult(data.j, data.value);
            if (--left) give(w); else resolve();
          } catch (e) { reject(e); }
        };
        give(w);
      }
    }),
    stop,
  };
}
