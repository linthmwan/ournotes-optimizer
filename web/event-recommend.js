import { stateFingerprint } from '../src/engine/index.js';
import { eventTableStale } from './event-model.js';
import { store } from './ui-util.js';

const key = 'ournotes-optimizer:event-recommend-v1';

// 完整總表優先。瀏覽器產生的結果另存，計算中或中斷的資料不能當成完整快取。
export function eventRecommendations(idx, A, redraw) {
  let worker, active, error = '';
  const version = idx.game.meta?.builtAt;
  const valid = (t, ev) => !eventTableStale(t,A.state,ev) &&
    t.songs?.some(r => r.point && r.item && r.mix) &&
    (t.quick ? t.version === version && t.complete :
      (!ev.challengeMusics?.length || t.challenge) && (!ev.trialMusics?.length || t.trial));

  function stop() {
    worker?.terminate();
    worker = null;
    active = null;
    error = '';
  }
  function ensure(ev) {
    if (active && (A.event.table !== active || eventTableStale(active,A.state,ev))) stop();
    if (active || valid(A.event.table,ev)) return;
    try {
      const cached = JSON.parse(store.get(key));
      if (cached?.quick && valid(cached,ev)) {
        A.event.table = cached;
        return;
      }
    } catch {}
    const table = active = A.event.table = {
      quick:true, version, event:{id:ev.id}, accountFingerprint:stateFingerprint(A.state),
      perfectRate:1, songs:[], total:0,
    };
    A.event.pick = {};
    const current = () => active === table && table === A.event.table &&
      !eventTableStale(table,A.state,A.event.status.event);
    function fail(message) {
      if (!current()) return;
      worker?.terminate();
      worker = null;
      error = message;
      redraw();
    }
    try {
      worker = new Worker(new URL('./event-recommend-worker.js?v=20261220-2',import.meta.url),{type:'module'});
      worker.onerror = () => fail('無法啟動活動計算，請檢查連線。');
      worker.onmessage = ({data}) => {
        if (!current()) { if (active === table) stop(); return; }
        if (data.error) return fail(data.error);
        if (data.complete) {
          Object.assign(table,data);
          stop();
          store.set(key,JSON.stringify(table));
        } else {
          table.songs.push(...data.rows);
          table.total = data.total;
        }
        redraw();
      };
      worker.postMessage({game:idx.game, state:A.state, eventId:ev.id, first:A.songId});
    } catch {
      worker?.terminate();
      worker = null;
      error = '瀏覽器無法啟動背景計算。';
    }
  }
  function message() {
    if (error) return error;
    if (!active) return '';
    if (!active.total) return '正在讀取譜面並計算第一首歌…';
    if (active.songs.length === active.total) return '一般演出已完成，正在計算活動限定曲…';
    return '正在依卡庫計算推薦隊伍 · ' + active.songs.length + ' / ' + active.total + ' 首';
  }
  return { ensure, message, failed:() => !!error, retry() { stop(); redraw(); } };
}
