import { stateFingerprint, ownedCardIds } from '../src/engine/index.js';
import { EVENT_SEARCH_VERSION } from '../src/engine/event-table.js?v=20261222-1';
import { eventTableStale } from './event-model.js?v=20261222-1';
import { store } from './ui-util.js';

const key = 'ournotes-optimizer:event-recommend-v2';
const ready = row => row?.point?.team && row.item?.team && row.mix?.team;

// 按空閒的 worker 逐首派工。重新整理或重試時只補缺少的歌曲。
export function eventRecommendations(idx, A, redraw) {
  const workers = new Set();
  const version = idx.game.meta?.builtAt;
  const songs = idx.game.songs.filter(s => s.charts?.expert && s.charts.expert.available !== false);
  const ids = new Set(songs.map(s => s.id));
  let active = null, error = '';
  const matches = (t, ev) => !eventTableStale(t, A.state, ev) && !t.quick &&
    t.searchVersion === EVENT_SEARCH_VERSION && t.perfectRate === 1 &&
    t.version === version && Array.isArray(t.songs);
  const needsSpecial = (t, ev) => (ev.challengeMusics?.length && !t.challenge) || (ev.trialMusics?.length && !t.trial);
  const complete = (t, ev) => matches(t, ev) && !needsSpecial(t, ev) &&
    t.songs.length === ids.size && t.songs.every(r => ready(r) && ids.has(r.id)) &&
    new Set(t.songs.map(r => r.id)).size === ids.size;

  function stop() {
    for (const w of workers) w.terminate();
    workers.clear();
    active = null;
    error = '';
  }

  function ensure(ev) {
    if (active && (A.event.table !== active || eventTableStale(active, A.state, ev))) stop();
    if (active || complete(A.event.table, ev)) return;
    let cached = A.event.table;
    if (!matches(cached, ev)) {
      try { cached = JSON.parse(store.get(key)); } catch { cached = null; }
    }
    if (complete(cached, ev)) {
      A.event.table = cached;
      return;
    }
    const source = matches(cached, ev) ? cached : null;
    const done = new Map((source?.songs ?? []).filter(r => ready(r) && ids.has(r.id)).map(r => [r.id, r]));
    const table = active = A.event.table = {
      searchVersion: EVENT_SEARCH_VERSION, version, event: { id: ev.id }, accountFingerprint: stateFingerprint(A.state),
      perfectRate: 1, songs: [...done.values()], challenge: source?.challenge, trial: source?.trial,
    };
    if (!source) A.event.pick = {};
    const queue = songs.filter(s => !done.has(s.id)).map(s => ({ id: s.id }));
    queue.sort((a,b) => Number(b.id === A.songId) - Number(a.id === A.songId));
    if (needsSpecial(table, ev)) queue.splice(1, 0, { special: true });

    function current() {
      if (active !== table || error) return false;
      if (A.event.table === table && !eventTableStale(table, A.state, A.event.status.event)) return true;
      stop();
      return false;
    }
    function fail(message) {
      if (!current()) return;
      stop();
      active = table;
      error = message;
      redraw();
    }
    function dispatch(worker, initial = {}) {
      const task = queue.shift();
      if (!task) {
        workers.delete(worker);
        worker.terminate();
        return;
      }
      worker.onmessage = ({ data }) => {
        if (!current()) return;
        if (data.error) return fail(data.error);
        if (task.special) {
          table.challenge = data.challenge;
          table.trial = data.trial;
          if (needsSpecial(table, ev)) return fail('活動限定曲資料不完整。');
        } else {
          if (data.row?.id !== task.id || !ready(data.row)) return fail('活動編隊結果不完整。');
          table.songs.push(data.row);
        }
        if (table.songs.length === songs.length && !needsSpecial(table, ev)) stop();
        else dispatch(worker);
        store.set(key, JSON.stringify(table));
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
        const worker = new Worker(new URL('./event-recommend-worker.js?v=20261222-1', import.meta.url), { type: 'module' });
        workers.add(worker);
        worker.onerror = () => fail('無法啟動活動計算，請檢查連線。');
        dispatch(worker, { game: idx.game, state: A.state, eventId: ev.id });
      }
    } catch (e) {
      stop();
      active = table;
      error = e.message || '瀏覽器無法啟動背景計算。';
    }
  }
  function progress() {
    if (!active || error) return null;
    return { done: active.songs.length, total: songs.length };
  }
  function message() {
    if (error) return error;
    const p = progress();
    if (!p) return '';
    if (p.done === p.total) return '正在計算活動限定曲…';
    return '完整搜尋中 · ' + p.done + ' / ' + p.total + ' 首 · 排行會隨計算更新';
  }
  return { ensure, progress, message, failed: () => !!error, retry() { stop(); redraw(); } };
}
