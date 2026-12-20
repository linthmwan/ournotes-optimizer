import { h } from './ui-util.js';
import { buildOtoNote } from './ui-otonote.js';
import { previewAccount } from './account-preview.js';

export const local = ['127.0.0.1', 'localhost'].includes(globalThis.location?.hostname);
const site = 'https://linthmwan.github.io';
const helper = 'http://127.0.0.1:8000';
const protocol = 'ournotes-otonote-v1';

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

export function buildSync(apply, importFile) {
  if (local) return buildOtoNote(async () => { await apply(await readResult()); });
  const button = h('button', { class: 'primary', onclick: open }, '同步 OtoNote');
  const file = h('input', { hidden: true, type: 'file', accept: '.json,application/json',
    onchange() { const f = file.files[0]; file.value = ''; if (f) { close(); importFile(f); } } });
  const message = h('span', { role: 'status' });
  const go = h('button', { class: 'desktop-sync', onclick: pair }, '連接 Windows 同步工具');
  const banner = h('section', { class: 'sync-status', hidden: true }, message,
    h('a', { class: 'oto-open', href: 'https://ournotes.stonebg.cn/global/zh-CN/my-growth/', target: '_blank', rel: 'noopener noreferrer' }, '開啟 OtoNote ↗'),
    h('button', { class: 'primary', onclick: () => file.click() }, '匯入養成 JSON'), file, go,
    h('a', { href: 'https://github.com/linthmwan/ournotes-optimizer/blob/main/docs/otonote-sync.md', target: '_blank', rel: 'noopener noreferrer' }, '設定說明'),
    h('button', { class: 'ghost', onclick: close }, '關閉'));
  let popup, timer, port;
  function close() {
    clearInterval(timer);
    window.removeEventListener('message', receive);
    port?.close();
    port = popup = null;
    banner.hidden = true;
    go.disabled = false;
  }
  function open() {
    if (!banner.hidden) { popup?.focus(); return; }
    banner.hidden = false;
    message.textContent = '免安裝 · 在 OtoNote 選港澳台服，登入同步「卡庫與養成檔案」，按「匯出養成備份」，再回這裡選檔。配隊資料只存在這個瀏覽器。';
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
