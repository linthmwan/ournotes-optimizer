import { stateFingerprint, ownedCardIds } from '../src/engine/index.js?v=20261230-7';
import { EVENT_SEARCH_VERSION, CHALLENGE_SEARCH_VERSION } from '../src/engine/event-table.js?v=20261230-7';
import { autoValue, lossForPoint, pointFloor } from '../src/engine/event-optimize.js?v=20261230-7';
import { eventTableStale, songPlayable } from './event-model.js?v=20261230-7';
import { entryAtPoint } from '../src/engine/event-frontier.js?v=20261230-7';
import { store } from './ui-util.js?v=20261230-7';

const key = 'ournotes-optimizer:event-recommend-v2'; // 舊內容由 searchVersion 作廢，覆寫原位置避免占用兩份空間。
const verified = e => e?.team && e.proven && e.scoreProven;
const ready = row => verified(row?.point) && verified(row?.item) && (!row.frontier || row.frontier.every(verified));

// 每首最多做一次自動搜尋。任一已知隊可當下界，兩種單項最高值合起來則是上界。
export function autoPlan(table, playable) {
  const songs = table.songs.filter(r => playable(r.id));
  const norm = {
    point: Math.max(0, ...songs.map(r => r.point.valuePoint)),
    item: Math.max(0, ...songs.map(r => r.item.valueItem)),
  };
  if (table.autoNorm?.point !== norm.point || table.autoNorm?.item !== norm.item) {
    for (const r of table.songs) delete r.auto;
    table.autoNorm = norm;
  }
  let best = -Infinity, loss = 0;
  function consider(entry) {
    if (!entry?.proven) return;
    const value = autoValue(entry.valuePoint, entry.valueItem, norm);
    if (value > best + 1e-9) {
      best = value;
      loss = lossForPoint(entry.valuePoint, norm.point);
    }
  }
  for (const r of songs) {
    // 只比較已可達的報酬。全曲推薦以全曲最高值為基準，不能合併各曲的自動冠軍。
    if (r.frontier?.length) {
      for (const entry of r.frontier) consider(entry);
      continue;
    }
    for (const entry of [r.point, r.item, r.balanced, r.auto]) consider(entry);
  }
  const needed = task => task.upper > best + 1e-9;
  const queue = songs.filter(r => !r.frontier?.length && !r.auto?.proven).map(r => ({
    id: r.id, norm, pointTeam: r.point.team, itemTeam: r.item.team,
    upper: autoValue(r.point.valuePoint, r.item.valueItem, norm),
  })).filter(needed).sort((a,b) => b.upper - a.upper);
  table.autoLoss = queue.length ? null : loss;
  return { queue, consider, needed };
}

// 全曲 pt 基準必須等一般演出全部算完才確定。只對有機會達標的已開放歌曲派工。
export function balanceQueue(table, loss, playable) {
  const songs = table.songs.filter(r => playable(r.id));
  const maxPoint = Math.max(0, ...songs.map(r => r.point.valuePoint));
  const minPoint = pointFloor(maxPoint, loss);
  if (table.minPoint !== minPoint) {
    for (const r of table.songs) delete r.balanced;
  }
  Object.assign(table, { maxPoint, minPoint, pointLoss: loss });
  const queue = [];
  for (const r of songs) {
    if (r.point.valuePoint + 1e-9 < minPoint) continue;
    if (r.frontier?.length) {
      r.balanced = entryAtPoint(r.frontier, minPoint);
      continue;
    }
    // pt 最佳已在同分中最大化獎章。獎章最佳若達標，也不用再搜。
    if (Math.abs(r.point.valuePoint - minPoint) < 1e-9) r.balanced = r.point;
    else if (r.item.valuePoint + 1e-9 >= minPoint) r.balanced = r.item;
    // 若該曲的自動解剛好選了這個門檻，它已是此門檻下的最高獎章隊。
    else if (r.auto?.proven && table.autoNorm?.point === maxPoint && lossForPoint(r.auto.valuePoint, maxPoint) === loss)
      r.balanced = r.auto;
    else if (!r.balanced?.proven) queue.push({ id: r.id, minPoint, pointTeam: r.point.team });
  }
  return queue;
}

// 按空閒的 worker 逐首派工。重新整理或重試時只補缺少的歌曲。
export function eventRecommendations(idx, A, redraw) {
  const version = idx.game.meta?.builtAt;
  const songs = idx.game.songs.filter(s => s.charts?.expert && s.charts.expert.available !== false);
  const ids = new Set(songs.map(s => s.id));
  let active = null, lastRun = null;
  const emptyTable = ev => ({
    searchVersion: EVENT_SEARCH_VERSION, version, event: { id: ev.id }, accountFingerprint: stateFingerprint(A.state),
    perfectRate: 1, songs: [],
  });
  const matches = (t, ev) => !eventTableStale(t, A.state, ev) && !t.quick &&
    t.searchVersion === EVENT_SEARCH_VERSION && t.perfectRate === 1 &&
    t.version === version && Array.isArray(t.songs);
  const needsSpecial = (t, ev) => (ev.challengeMusics?.length && t.challenge?.searchVersion !== CHALLENGE_SEARCH_VERSION) || (ev.trialMusics?.length && !t.trial);

  function stop() {
    for (const w of active?.workers ?? []) w.terminate();
    active = null;
  }

  function ensure(ev, loss = null) {
    if (active && (A.event.table !== active.table || eventTableStale(active.table, A.state, ev) ||
        (active.balance && loss != null && active.loss !== loss))) stop();
    if (active) return;
    let table = A.event.table;
    if (!matches(table, ev)) {
      try { table = JSON.parse(store.get(key)); } catch { table = null; }
      if (!matches(table, ev)) table = emptyTable(ev);
      A.event.table = table;
      A.event.pick = {};
    }
    // 只更新挑戰曲，保留已算好的整份一般演出排行。重算期間也不展示舊隊。
    if (ev.challengeMusics?.length && table.challenge?.searchVersion !== CHALLENGE_SEARCH_VERSION) table.challenge = null;
    const done = new Map(table.songs.filter(r => ready(r) && ids.has(r.id)).map(r => [r.id, r]));
    if (done.size !== table.songs.length) table.songs = [...done.values()];
    let queue = songs.filter(s => !done.has(s.id)).map(s => ({ id: s.id }));
    queue.sort((a,b) => Number(b.id === A.songId) - Number(a.id === A.songId));
    if (needsSpecial(table, ev)) queue.splice(1, 0, { special: true });
    const balance = !queue.length && loss != null;
    const playable = id => songPlayable(idx, id);
    const auto = balance && loss === 'auto' ? autoPlan(table, playable) : null;
    if (balance) queue = auto?.queue.length ? auto.queue : balanceQueue(table, auto ? table.autoLoss : loss, playable);
    if (!queue.length && songs.length) return;

    const started = performance.now(), initialDone = done.size;
    const job = active = { table, workers: new Set(), balance, loss, estimating: !!auto?.queue.length, done: balance ? 0 : done.size,
      total: balance ? queue.length : songs.length };
    function current() {
      if (active !== job || job.error) return false;
      if (A.event.table === table && !eventTableStale(table, A.state, A.event.status.event)) return true;
      stop();
      return false;
    }
    function fail(message) {
      if (!current()) return;
      store.set(key, JSON.stringify(table));
      stop();
      active = job;
      job.error = message;
      redraw();
    }
    function dispatch(worker, initial = {}) {
      while (job.estimating && queue.length && !auto.needed(queue[0])) {
        queue.shift();
        job.done++;
      }
      const task = queue.shift();
      if (!task) {
        job.workers.delete(worker);
        worker.terminate();
        if (!job.workers.size) stop();
        return;
      }
      worker.onmessage = ({ data }) => {
        if (!current()) return;
        if (data.error) return fail(data.error);
        if (task.special) {
          table.challenge = data.challenge;
          table.trial = data.trial;
          if (needsSpecial(table, ev)) return fail('活動限定曲資料不完整。');
        } else if (job.estimating) {
          const e = data.entry;
          if (data.id !== task.id || !verified(e) || !Number.isFinite(e.valuePoint) || !Number.isFinite(e.valueItem))
            return fail('無法完成自動推薦。');
          done.get(task.id).auto = e;
          auto.consider(e);
          job.done++;
        } else if (balance) {
          if (data.id !== task.id || !verified(data.entry) || data.entry.valuePoint + 1e-9 < task.minPoint)
            return fail('兼顧隊未達 pt 門檻。');
          done.get(task.id).balanced = data.entry;
          job.done++;
        } else {
          if (data.row?.id !== task.id || !ready(data.row)) return fail('活動編隊結果不完整。');
          table.songs.push(data.row);
          job.done++;
        }
        const finished = job.done === job.total && !needsSpecial(table, ev);
        if (finished) {
          if (!balance && job.done > initialDone) {
            table.timing = { count: job.done - initialDone, ms: performance.now() - started };
            lastRun = table;
          }
          stop();
        } else dispatch(worker);
        // 將較大的前緣分批寫入，避免每收到一首就同步序列化整份總表。
        if (finished || job.done === initialDone + 1 || job.done % 8 === 0) store.set(key, JSON.stringify(table));
        redraw();
      };
      worker.postMessage({ ...initial, ...task });
    }
    try {
      if (!songs.length) throw Error('找不到 EXPERT 譜面。');
      const chars = new Set(ownedCardIds(idx, A.state).map(id => idx.cards.get(id).characterId));
      if (chars.size < 5) throw Error('持有的角色不足五人，請確認卡庫。');
      const cores = globalThis.navigator?.hardwareConcurrency || 2;
      const count = Math.min(6, Math.max(1, cores - 1), queue.length);
      for (let i = 0; i < count; i++) {
        const worker = new Worker(new URL('./event-recommend-worker.js?v=20261230-7', import.meta.url), { type: 'module' });
        job.workers.add(worker);
        worker.onerror = () => fail('無法啟動活動計算，請檢查連線。');
        dispatch(worker, { game: idx.game, state: A.state, eventId: ev.id });
      }
    } catch (e) {
      for (const w of job.workers) w.terminate();
      job.error = e.message || '瀏覽器無法啟動背景計算。';
    }
  }
  function progress() {
    if (!active || active.error) return null;
    return { done: active.done, total: active.total };
  }
  function message() {
    if (active?.error) return active.error;
    const p = progress();
    if (!p) return '';
    if (active.estimating) return '正在計算最划算的比例 · ' + p.done + ' / ' + p.total + ' 首';
    if (p.done === p.total) return '正在計算活動限定曲…';
    return (active.balance ? '正在搜尋達標隊伍' : '完整搜尋中') + ' · ' + p.done + ' / ' + p.total + ' 首 · 排行會隨計算更新';
  }
  function timing() {
    const table = A.event.table;
    if (active || !table?.songs?.length) return '';
    const t = table.timing;
    if (table !== lastRun) return '已讀取快取 · ' + table.songs.length + ' 首';
    return '本次計算 ' + t.count + ' 首 · ' + (t.ms / 1000).toFixed(2) + ' 秒';
  }
  function recalculate() {
    if (active) return;
    A.event.table = emptyTable(A.event.status.event);
    redraw();
  }
  return { ensure, progress, message, timing, recalculate, failed: () => !!active?.error, retry() { stop(); redraw(); } };
}
