// Pages 無寫檔後端。完整版本（含新增譜面）在同一筆 IndexedDB 交易內切換。
import { local } from './otonote-link.js?v=20261230-7';
import { h, toast } from './ui-util.js?v=20261230-7';
import { icon } from './ui-music.js?v=20261230-7';
import titles from './data/song-titles.js';
import { eventAt, gameTimeMs } from '../src/engine/event.js?v=20261230-7';
import { nextEvent, shortTime } from './event-model.js?v=20261230-7';

const key = 'ournotes-optimizer:catalog-result';
function snapshot(value) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('ournotes-optimizer-catalog', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('versions');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('versions', value ? 'readwrite' : 'readonly');
      const store = tx.objectStore('versions');
      const req = value ? store.put(value, 'intl') : store.get('intl');
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  });
}

export async function loadCatalog() {
  const shipped = await (await fetch('data/game.json', { cache: 'no-store' })).json();
  const saved = local ? null : await snapshot().catch(() => null);
  const game = saved?.base === shipped.meta.builtAt ? saved.game : shipped;
  Object.assign(titles, game.catalogTitles);
  return game;
}

async function updateLocal(game) {
  const auth = await fetch('/api/token', { cache: 'no-store' });
  if (!auth.ok) throw Error('請用本機工作台啟動伺服器。');
  const { token } = await auth.json();
  const res = await fetch('/api/catalog/update', { method: 'POST', headers: { 'X-Upload-Token': token } });
  if (res.status === 404) throw Error('請關閉舊版伺服器，重新啟動工作台。');
  const result = await res.json();
  if (!res.ok) throw Error(result.error || '本機資料更新失敗。');
  return result.updated || result.version !== game.meta.builtAt ? result.message || '已載入新版資料。' : null;
}

async function updateBrowser(game, progress) {
  const { downloadCatalog } = await import('../src/catalog/update.js?v=20261230-7');
  // 用尚未被介面改過標題的版本。只傳送公開目錄請求，帳號不離開瀏覽器。
  const shipped = await (await fetch('data/game.json', { cache: 'no-store' })).json();
  const saved = await snapshot();
  const base = saved?.base === shipped.meta.builtAt ? saved.game : shipped;
  const result = await downloadCatalog(base, progress);
  if (!result) return game.meta.builtAt === base.meta.builtAt ? null : '已載入新版資料。';
  await snapshot({ base: shipped.meta.builtAt, game: result.game });
  return result.message;
}

// 來源沒有更新時的說明。下一期已在目前資料裡，就不能說尚未公布。
export function upToDateText(game, now = Date.now()) {
  const event = eventAt({ game }, now), next = nextEvent({ game }, now);
  if (event && now <= gameTimeMs(event.endAt)) return '已是最新資料。';
  return next ? '已是最新資料。下一期〈' + next.name + '〉' + shortTime(next.startAt) + ' 開始。' : '來源尚未公布下一期，請稍後再試。';
}

export function updateControl(game, beforeReload) {
  const openedEvent = eventAt({ game });
  const status = h('span', { class: 'note', role: 'status', 'aria-live': 'polite' });
  const button = h('button', { onclick: run, title: '更新台港澳服活動、加成、卡片、快照與譜面，保留目前卡庫' },
    icon('refresh', 15), '更新活動');
  async function run() {
    if (button.disabled) return;
    button.disabled = true;
    const progress = text => { status.textContent = text; };
    progress('正在核對活動、卡片與譜面，請保持此頁開啟…');
    try {
      const message = local ? await updateLocal(game) : await updateBrowser(game, progress);
      const event = eventAt({ game });
      if (!message && event?.id === openedEvent?.id) {
        progress(upToDateText(game));
        return;
      }
      beforeReload?.();
      try { sessionStorage.setItem(key, message || '已切換到本期活動。'); } catch {}
      const url = new URL(location.href);
      url.searchParams.delete('load');
      location.replace(url.href);
    } catch (err) {
      progress((err instanceof TypeError ? '無法讀取公開資料，請檢查連線或稍後重試。' : err.message) + ' 目前頁面仍使用原資料。');
    } finally { button.disabled = false; }
  }
  return h('div', { class: 'ev-ctl' }, button, status);
}

export function showUpdateResult() {
  try {
    const message = sessionStorage.getItem(key);
    if (!message) return false;
    sessionStorage.removeItem(key);
    toast(message);
    return true;
  } catch { return false; }
}
