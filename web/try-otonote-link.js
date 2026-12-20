import { h } from './ui-util.js';
import { buildOtoNote } from './ui-otonote.js';
import { previewAccount } from './account-preview.js';

export const local = ['127.0.0.1', 'localhost'].includes(globalThis.location?.hostname);
const site = 'https://linthmwan.github.io';
const helper = 'http://127.0.0.1:8000';
const protocol = 'ournotes-otonote-v1';
export const otonote = 'https://ournotes.stonebg.cn';
const growthMessage = 'ournotes-growth-v1';

/* 書籤程式：由使用者在 OtoNote 頁面自己按下才執行（會轉成字串，不能引用外面的變數）。
   只讀 OtoNote 已存在這個瀏覽器的養成，傳給開啟它的工作台分頁。不讀帳號密碼，不呼叫 OtoNote 的服務。 */
export function sendGrowth(site, oto, type) {
  if (location.origin !== oto) return alert('請在 OtoNote 的頁面使用這個書籤。');
  if (!window.opener) return alert('請先從組隊工作台按「開啟 OtoNote」，再在開啟的分頁使用這個書籤。');
  const raw = localStorage.getItem('ournotes:personal-growth:global:global-hmt');
  if (!raw) return alert('還沒有台港澳服的養成。請先登入同步，並按「保存為當前養成」。');
  const { format, schemaVersion, region, serverId, inventory, account } = JSON.parse(raw);
  if (!window.confirm('要把台港澳服的卡片、快照、角色等級、樂團道具與 T.G.W 資料傳回 ' + site + ' 的配隊測試分頁嗎？只在這個瀏覽器套用。')) return;
  const timer = setTimeout(() => { removeEventListener('message', done); alert('工作台沒有回應。請回工作台重新按「開啟 OtoNote」。'); }, 8000);
  function done(event) {
    if (event.source !== window.opener || event.origin !== site || event.data?.type !== type) return;
    clearTimeout(timer);
    removeEventListener('message', done);
    if (event.data.error) alert('工作台沒有套用：' + event.data.error);
    else window.close();
  }
  addEventListener('message', done);
  window.opener.postMessage({ type, growth: { format, schemaVersion, region, serverId, inventory, account } }, site);
}
export const bookmarklet = origin =>
  'javascript:' + encodeURIComponent('(' + sendGrowth + ')(' + [origin, otonote, growthMessage].map(v => JSON.stringify(v)).join() + ')');

// 只收「由工作台開啟的那個 OtoNote 分頁」傳來的養成。格式不對就回報原因，不套用。
export async function acceptGrowth(event, tab, convert) {
  if (!tab || event.source !== tab || event.origin !== otonote || event.data?.type !== growthMessage) return null;
  const reply = error => tab.postMessage({ type: growthMessage, error }, otonote);
  try {
    const state = await convert(event.data.growth);
    reply();
    return state;
  } catch (e) { reply(e.message); throw e; }
}

export async function convertGrowth(input, game) {
  const personal = input?.format === 'otonote-personal-growth';
  if (!personal && (input?.format !== 'ournotes-growth-snapshot' || !Number.isFinite(Date.parse(input.exportedAt))))
    throw Error('請選擇 OtoNote 匯出的養成 JSON。');
  if (!personal) for (const group of ['memberCards', 'supportCards', 'characterRanks', 'bandItems', 'tgw']) {
    if (input.coverage?.[group] !== 'observed') throw Error('缺少 ' + group + '，請重新讀取完整養成。');
  }
  const levels = personal ? null : await fetch('data/account-progress.json').then(r => r.json());
  const empty = { cards: {}, snaps: {}, account: { characterRanks: {}, bandItemLevels: {} } };
  const { bundle, problems, warnings } = previewAccount(input, game, empty, levels);
  if (!bundle || warnings.length) throw Error('無法核對養成資料，' + (problems[0] || warnings[0]));
  return bundle.state;
}

async function readResult() {
  const [account, songs, events] = await Promise.all(['my-account', 'song-table', 'event-table'].map(async name => {
    const response = await fetch('presets/' + name + '.json', { cache: 'no-store' });
    if (!response.ok) throw Error('無法載入配隊結果。');
    return response.json();
  }));
  return { state: account.state, songs, events };
}

// 只有本機確認頁會執行。連線由本機發起，接收頁取得的是一次性訊息通道。
export function connect() {
  const root = document.querySelector('#link');
  if (!local || !window.opener || window.top !== window.self) return;
  const channel = new MessageChannel();
  const port = channel.port1;
  const sync = buildOtoNote(async () => {
    port.postMessage(await readResult());
    return '已完成配隊，等待線上版確認。';
  });
  port.onmessage = ({ data }) => {
    if (data === 'ready') {
      sync.button.textContent = '同意並開啟 OtoNote 登入';
      root.replaceChildren(h('h1', {}, '同步到組隊工作台'),
        h('p', {}, '將在這部電腦開啟 OtoNote。請選港澳台服，登入並讀取養成。'),
        h('p', {}, '完成後會更新本機帳號，並將計分所需的養成資料與兩份配隊總表交給目前開啟的 linthmwan.github.io 分頁，儲存在這個瀏覽器。'),
        h('p', {}, '只有 OtoNote 需要登入。工作台不接收密碼或登入憑證。'),
        sync.button, sync.banner);
    }
    if (data === 'applied') { port.close(); window.close(); }
    if (data === 'failed') root.textContent = '線上版未套用配隊結果。請回工作台查看原因。';
  };
  window.opener.postMessage(protocol, site, [channel.port2]);
}

export function buildSync(apply, importFile, convert) {
  if (local) return buildOtoNote(async () => { await apply(await readResult()); });
  const button = h('button', { class: 'primary', onclick: open }, '同步 OtoNote');
  const file = h('input', { hidden: true, type: 'file', accept: '.json,application/json',
    onchange() { const f = file.files[0]; file.value = ''; if (f) { close(); importFile(f); } } });
  const message = h('span', { role: 'status' });
  const go = h('button', { class: 'desktop-sync', onclick: pair }, '連接 Windows 同步工具');
  const banner = h('section', { class: 'sync-status', hidden: true }, message,
    h('button', { class: 'primary', onclick: openOto }, '開啟 OtoNote ↗'),
    h('a', { class: 'oto-mark', href: bookmarklet(site), title: '拖到書籤列；手機請按一下複製，再貼到書籤的網址', onclick: copyMark }, '傳回工作台'),
    h('button', { onclick: () => file.click() }, '改用養成 JSON'), file, go,
    h('button', { class: 'ghost', onclick: close }, '關閉'));
  let popup, timer, port, oto;
  // 保留 opener，書籤才能把養成傳回這個分頁。
  function openOto() { oto = window.open(otonote + '/global/zh-CN/my-growth/', 'otonote'); if (!oto) message.textContent = '瀏覽器擋下了新分頁，請允許後再按一次。'; }
  async function copyMark(event) {
    event.preventDefault();
    try { await navigator.clipboard.writeText(bookmarklet(site)); message.textContent = '已複製。請新增一個書籤，把它的網址換成剛才複製的內容，名稱取「傳回工作台」。只要設定一次。'; }
    catch { message.textContent = '無法複製。請用電腦把「傳回工作台」拖到書籤列，或改用養成 JSON。'; }
  }
  window.addEventListener('message', async event => {
    try {
      const state = await acceptGrowth(event, oto, convert);
      if (state) { close(); await apply({ state }); }
    } catch (e) { banner.hidden = false; message.textContent = '沒有套用：' + e.message; }
  });
  function close() {
    clearInterval(timer);
    window.removeEventListener('message', receive);
    port?.close();
    port = popup = oto = null;
    banner.hidden = true;
    go.disabled = false;
  }
  function open() {
    if (!banner.hidden) { popup?.focus(); return; }
    banner.hidden = false;
    message.textContent = '先將「傳回工作台」拖到書籤列，手機可點一下複製並另存為書籤。從這裡開啟 OtoNote，登入港澳台服並保存養成後，按書籤確認傳回。測試卡庫與正式版分開儲存。';
  }
  function fail(text) { close(); banner.hidden = false; message.textContent = text; }
  function pair() {
    if (location.origin !== site) return fail('此網址不支援連線，請改用養成 JSON。');
    window.addEventListener('message', receive);
    popup = window.open(helper + '/web/otonote-bridge.html', '_blank', 'popup,width=560,height=560');
    if (!popup) return fail('請允許開啟同步視窗後再試。');
    go.disabled = true;
    message.textContent = '正在連接這部電腦的同步工具…';
    const started = Date.now();
    timer = setInterval(() => {
      if (popup.closed) fail('同步視窗已關閉。');
      else if (!port && Date.now() - started > 10000) fail('沒有連上同步工具。請先執行 sync-online.bat，或直接匯入 JSON。');
    }, 700);
  }
  function receive(event) {
    if (event.origin !== helper || event.source !== popup || event.data !== protocol || event.ports.length !== 1) return;
    window.removeEventListener('message', receive);
    port = event.ports[0];
    message.textContent = '請在同步視窗確認，再到 OtoNote 登入並讀取養成。完成後自動更新，請保留兩個視窗。';
    const stream = port;
    stream.onmessage = async ({ data }) => {
      clearInterval(timer);
      stream.onmessage = null;
      try { await apply(data); stream.postMessage('applied'); close(); }
      catch (e) { stream.postMessage('failed'); fail(e.message); }
    };
    stream.postMessage('ready');
  }
  return { button, banner, resume() {} };
}
