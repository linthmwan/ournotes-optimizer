import { h } from './ui-util.js';

const messages = {
  starting: '正在開啟 OtoNote 本機登入頁…',
  waiting: '請在新開的 OtoNote 頁面選港澳台，登入並讀取養成。完成後可關閉該分頁，不必按下載。',
  reading: 'OtoNote 正在讀取養成，請勿重複登入。',
  retry: 'OtoNote 讀取失敗。請查看登入頁的提示，或取消後重新同步。',
  checking: '正在核對卡片、經驗值與帳號加成…',
  challenge: '正在計算挑戰演出的推薦隊伍…',
  songs: '正在重算一般歌曲總表…',
  event: '正在重算活動總表，可能需要幾分鐘。你可以繼續查看目前的隊伍。',
  publishing: '正在核對兩份總表並套用帳號…',
};
const phases = [['starting', 'waiting', 'reading', 'retry'], ['checking', 'challenge'], ['songs'], ['event'], ['publishing']];
const key = 'ournotes-optimizer:otonote-job';

async function request(action = '') {
  const opts = { cache: 'no-store' };
  if (action) {
    const response = await fetch('/api/token', opts);
    if (!response.ok) throw Error('本機服務無法連線，請重新開啟 start.bat。');
    const { token } = await response.json();
    opts.method = 'POST';
    opts.headers = { 'X-Upload-Token': token };
  }
  const response = await fetch('/api/otonote' + action, opts);
  if (response.status === 404) throw Error('請關閉舊的本機伺服器，重新開啟 start.bat。');
  if (!response.ok && response.status !== 409) throw Error('無法連線到同步服務，請確認本機伺服器仍開著。');
  return response.json();
}

async function readResult() {
  const [account, songs, events] = await Promise.all(['my-account', 'song-table', 'event-table'].map(async name => {
    const response = await fetch('presets/' + name + '.json', { cache: 'no-store' });
    if (!response.ok) throw Error('無法載入配隊結果。');
    return response.json();
  }));
  return { state: account.state, songs, events };
}

const loginLabel = 'OtoNote 本機登入';

export function buildOtoNote(apply) {
  const button = h('button', { class: 'primary', title: '用 OtoNote 本機工具登入台港澳服，自動更新帳號與推薦隊伍', onclick: start }, loginLabel);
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
      if (info.stage === 'done') {
        show(messages.publishing, 4);
        try {
          const result = await readResult();
          const applied = await apply(result);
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
      show(messages[info.stage], phase);
      timer = setTimeout(poll, phase === 0 ? 1000 : 2000);
    } catch (e) {
      if (job && ++retries <= 4) timer = setTimeout(poll, 2000);
      else finish(e instanceof TypeError ? '連線中斷，請檢查本機伺服器。' : e.message);
    } finally { busy = false; }
  }
  return { button, banner, start, resume() { if (job) poll(); } };
}
