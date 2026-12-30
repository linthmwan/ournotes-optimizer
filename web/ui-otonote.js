import { h } from './ui-util.js?v=20261230-7';

const messages = {
  starting: '正在開啟 OtoNote 本機登入頁…',
  installing: '首次使用，正在安裝並驗證 OtoNote Windows x64 版（約 20 MB）…',
  waiting: '請在 OtoNote 頁面選台港澳服並讀取養成。讀取完成後請回到工作台查看結果。',
  reading: 'OtoNote 正在讀取養成，請勿重複登入。',
  retry: 'OtoNote 讀取失敗。請查看登入頁的提示，或取消後重新同步。',
  checking: '正在核對卡片、經驗值與帳號加成…',
  challenge: '正在計算挑戰演出的推薦隊伍…',
  songs: '正在重算一般歌曲總表…',
  event: '正在重算活動總表，可能需要幾分鐘。你可以繼續查看目前的隊伍。',
  publishing: '正在核對兩份總表並套用帳號…',
};
const phases = [['starting', 'installing', 'waiting', 'reading', 'retry'], ['checking', 'challenge'], ['songs'], ['event'], ['publishing']];
const key = 'ournotes-optimizer:otonote-job';

async function request(action = '') {
  const opts = { cache: 'no-store' };
  if (action) {
    const response = await fetch('/api/token', opts);
    if (!response.ok) throw Error('本機服務無法連線，請重新啟動工作台。');
    const { token } = await response.json();
    opts.method = 'POST';
    opts.headers = { 'X-Upload-Token': token };
  }
  const response = await fetch('/api/otonote' + (action === '/start' ? '/start?mode=account' : action), opts);
  if (response.status === 404) throw Error('請關閉舊的本機伺服器，重新啟動工作台。');
  if (!response.ok && response.status !== 409) throw Error('無法連線到同步服務，請確認本機伺服器仍開著。');
  const info = await response.json();
  // 409 帶 error 是拒絕開始，內附的狀態屬於上一次同步，不能當成這次的結果。
  if (response.status === 409 && info.error) throw Error(info.error);
  return info;
}

async function readResult(accountOnly) {
  const files = accountOnly ? ['my-account'] : ['my-account', 'song-table', 'event-table'];
  const [account, songs, events] = await Promise.all(files.map(async name => {
    const response = await fetch('presets/' + name + '.json', { cache: 'no-store' });
    if (!response.ok) throw Error('無法載入配隊結果。');
    return response.json();
  }));
  return accountOnly ? { state: account.state, accountOnly } : { state: account.state, songs, events };
}

const loginLabel = 'OtoNote 本機登入';

export function buildOtoNote(apply) {
  const button = h('button', { class: 'primary', title: '用 OtoNote 本機工具登入台港澳服並更新帳號', onclick: start }, loginLabel);
  const status = h('span', { role: 'status', 'aria-live': 'polite' });
  const action = h('button', { class: 'ghost' });
  const steps = h('div', { class: 'sync-steps', 'aria-hidden': 'true' }, phases.map(() => h('i')));
  const banner = h('div', { class: 'sync-status', hidden: true },
    h('b', {}, 'OtoNote'), status, action, steps);
  let job = null, timer, busy = false, retries = 0;
  try { job = sessionStorage.getItem(key); } catch {}
  function remember(value) {
    job = value;
    try { if (value) sessionStorage.setItem(key, value); else sessionStorage.removeItem(key); } catch {}
  }
  function show(text, phase = -1) {
    banner.hidden = false;
    if (status.textContent !== text) status.textContent = text;
    steps.hidden = phase < 0;
    Array.from(steps.children).forEach((el, i) => { el.className = i <= phase ? 'lit' : ''; });
    action.hidden = phase > 0;
    action.textContent = phase < 0 ? '關閉' : '取消登入';
    action.onclick = phase < 0 ? () => { banner.hidden = true; } : () => poll('/cancel');
  }
  function finish(text) {
    clearTimeout(timer);
    remember(null);
    button.disabled = false;
    button.textContent = loginLabel;
    if (text) show(text);
    else banner.hidden = true;
  }
  function start() {
    if (button.disabled || busy) return;
    retries = 0;
    remember(null); // 清掉上一次的工作編號，開始失敗時才會直接顯示原因而不是重試
    button.disabled = true;
    show(messages.starting, 0);
    poll('/start');
  }
  async function poll(command = '') {
    if (busy) return;
    clearTimeout(timer);
    busy = true;
    try {
      const info = await request(command);
      retries = 0;
      if (command === '/start') remember(String(info.job));
      if (String(info.job) !== job || info.stage === 'idle') return finish('同步工作已結束或服務已重啟，請重新同步。');
      if (info.stage === 'cancelled') return finish();
      if (info.stage === 'error') return finish(info.message);
      const accountOnly = info.accountOnly === true;
      if (info.stage === 'done') {
        show(accountOnly ? '正在套用帳號資料…' : messages.publishing, 4);
        try {
          const result = await readResult(accountOnly);
          const applied = await apply(result);
          if (accountOnly) return finish(applied?.unchanged ? '帳號資料已確認，養成數值與工作台相同。' : '已更新帳號資料。');
          finish(applied?.unchanged
            ? '同步完成，養成數值與工作台相同，已更新一般歌曲與活動總表。'
            : '同步完成，已更新帳號、一般歌曲與活動總表。');
        }
        catch { finish('資料已更新，工作台載入失敗。請重新開啟「帳號資料 → 載入我的帳號」。'); }
        return;
      }
      const phase = phases.findIndex(p => p.includes(info.stage));
      if (phase < 0) return finish('無法辨認同步狀態，請重新整理。');
      button.disabled = true;
      button.textContent = '同步中…';
      show(accountOnly && info.stage === 'publishing' ? '正在儲存帳號資料…' : messages[info.stage], phase);
      timer = setTimeout(poll, phase === 0 ? 1000 : 2000);
    } catch (e) {
      if (job && ++retries <= 4) timer = setTimeout(poll, 2000);
      else finish(e instanceof TypeError ? '連線中斷，請檢查本機伺服器。' : e.message);
    } finally { busy = false; }
  }
  return { button, banner, start, resume() { if (job) poll(); } };
}
