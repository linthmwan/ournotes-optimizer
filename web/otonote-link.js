import { h } from './ui-util.js?v=20261230-7';
import { previewAccount } from './account-preview.js?v=20261230-7';

export const local = ['127.0.0.1', 'localhost'].includes(globalThis.location?.hostname);
const growthPage = 'https://ournotes.stonebg.cn/global/zh-CN/my-growth/';

export async function convertGrowth(input, game) {
  const personal = input?.format === 'otonote-personal-growth';
  if (!personal && (input?.format !== 'ournotes-growth-snapshot' || !Number.isFinite(Date.parse(input.exportedAt))))
    throw Error('請選擇 OtoNote 匯出的養成 JSON。');
  if (!personal) for (const group of ['memberCards', 'supportCards', 'characterRanks', 'bandItems', 'tgw']) {
    if (input.coverage?.[group] !== 'observed') throw Error('缺少 ' + group + '，請重新讀取完整養成。');
  }
  const levels = personal ? null : await fetch('data/account-progress.json').then(r => r.json());
  const empty = { cards: {}, snaps: {}, account: { characterRanks: {}, bandItemLevels: {} } };
  let result;
  try { result = previewAccount(input, game, empty, levels); }
  catch (err) {
    // 歡迎頁和「活動模式」都有這顆按鈕。圖鑑也可能還沒收錄，不能保證更新一次就好。
    throw err.unknownCard ? Error(err.message + '請按「更新活動」（歡迎頁或「活動模式」都有），再重新匯入。若仍出現這個訊息，表示公開圖鑑還沒收錄，請過幾小時再試。') : err;
  }
  const { bundle, problems, warnings } = result;
  if (!bundle || warnings.length) throw Error('無法核對養成資料，' + (problems[0] || warnings[0]));
  return bundle.state;
}

// importFile 回傳 { ok, message } 或它的 Promise，結果留在橫幅上。沒有 ok 時由呼叫端自行提示，只收起橫幅。
export function buildWebImport(importFile) {
  const file = h('input', { hidden: true, type: 'file', accept: '.json,application/json',
    onchange() {
      const selected = file.files?.[0];
      file.value = '';
      if (selected) run(selected);
    } });
  const button = h('button', { class: 'primary', 'aria-controls': 'oto-import', 'aria-expanded': 'false',
    onclick: () => toggle(banner.hidden) }, '匯入 OtoNote');
  const select = h('button', { class: 'primary', onclick: () => file.click() }, '2. 匯入養成 JSON');
  const status = h('span', { class: 'oto-result', role: 'status', 'aria-live': 'polite' });
  const banner = h('section', { id: 'oto-import', class: 'sync-status', hidden: true, 'aria-label': '匯入 OtoNote 養成' },
    h('span', {}, '在 OtoNote 選台港澳服，登入並同步卡庫後按「匯出養成備份」。回到這裡選取下載的 JSON，就會自動配隊。'),
    h('a', { class: 'oto-open', href: growthPage, target: '_blank', rel: 'noopener noreferrer' }, '1. 開啟 OtoNote ↗'),
    select, file,
    h('button', { class: 'ghost', onclick: () => toggle(false) }, '關閉'), status);
  async function run(selected) {
    select.disabled = true;
    report('正在核對卡庫並重新配隊…');
    let result;
    try {
      result = importFile(selected);
      if (typeof result?.then === 'function') result = await result;
    } catch (err) {
      result = { ok: false, message: err instanceof SyntaxError ? '請選擇有效的 JSON 檔。' : err.message };
    }
    select.disabled = false;
    if (result?.ok) report(result.message ? '卡庫已匯入，但還沒有推薦隊伍：' + result.message : '匯入完成，已依新的卡庫重新配隊。', !!result.message);
    else if (result?.ok === false) {
      toggle(true); // 等待時可能已按關閉，失敗原因仍要看得到
      report('匯入失敗：' + (result.message || '請重新匯出養成 JSON 後再試。'), true);
    } else toggle(false);
  }
  function report(text, failed = false) {
    status.className = 'oto-result' + (failed ? ' failed' : '');
    status.textContent = text;
  }
  function toggle(open) {
    if (!select.disabled) report('');
    banner.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  }
  return { button, banner };
}

// 舊版未匯入時也會自動儲存「全卡池」和一支推薦隊伍，不能用 team 判斷是否已有帳號。
export function hasAccount(bundle, game) {
  const s = bundle?.state;
  if (!s?.cards || Array.isArray(s.cards) || typeof s.cards !== 'object' ||
      !s.snaps || Array.isArray(s.snaps) || typeof s.snaps !== 'object') return false;
  const known = (items, data) => items.some(({id}) => data[id] && typeof data[id] === 'object');
  return known(game.cards, s.cards) || known(game.snaps, s.snaps) ||
    (bundle.accountReady === true && !Object.keys(s.cards).length && !Object.keys(s.snaps).length);
}

export function buildWelcome(onImport, logo, update) {
  const status = h('p', { role: 'status' });
  const select = h('button', { class: 'primary', onclick: () => file.click() }, '匯入 JSON 開始組隊');
  const file = h('input', { type: 'file', hidden: true, accept: '.json,application/json',
    async onchange() {
      const selected = file.files?.[0];
      file.value = '';
      if (!selected) return;
      select.disabled = true;
      status.textContent = '正在核對卡庫…';
      try { await onImport(selected); }
      catch (err) {
        status.textContent = '匯入失敗，' + (err instanceof SyntaxError ? '請選擇有效的 JSON 檔。' : err.message);
        select.disabled = false;
      }
    } });
  return h('main', { class: 'welcome' },
    h('div', { class: 'brand' }, logo, h('b', {}, 'Our Notes')),
    h('h1', {}, '先匯入卡庫，再開始組隊'),
    h('p', {}, '依照你持有的團員卡、快照和養成等級，計算每首歌的推薦隊伍。'),
    h('section', {},
      h('h2', {}, '1　取得養成備份'),
      h('p', {}, '在 OtoNote 選擇台港澳服，登入並同步卡庫，再按「匯出養成備份」。'),
      h('a', { href: growthPage, target: '_blank', rel: 'noopener noreferrer' }, '開啟 OtoNote ↗')),
    h('section', {},
      h('h2', {}, '2　選擇備份檔'),
      h('p', {}, '可使用 OtoNote 養成 JSON 或工作台匯出的帳號 JSON。'),
      file, select, status, update),
    h('small', {}, '卡庫只儲存在這個瀏覽器。關閉所有無痕視窗後，下次需要重新匯入。'));
}
