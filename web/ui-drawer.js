// 帳號資料抽屜：載入我的帳號、全卡池滿等、匯入／匯出 JSON、逐張編輯（ui-holdings.js）、大量更新的說明。
import { h, trapFocus } from './ui-util.js';
import { buildHoldings } from './ui-holdings.js';

export function buildDrawer({ idx, game, A, act }) {
  const body = h('div', { class: 'db' });
  const holdWrap = h('div');
  const fileIn = h('input', { type: 'file', accept: '.json,application/json', style: 'display:none', onchange: (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) act.importFile(f); } });
  const upStatus = h('div', { class: 'note' });
  const upIn = h('input', { type: 'file', multiple: true, accept: '.png,.jpg,.jpeg,.webp,.mp4,.mov,.webm,image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/webm', style: 'display:none', onchange: (e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; if (fs.length) uploadFiles(fs); } });
  async function uploadFiles(list) {
    let info;
    try {
      const r = await fetch('/api/token', { cache: 'no-store' });
      if (!r.ok) throw new Error();
      info = await r.json();
    } catch (e) {
      upStatus.replaceChildren(h('div', { class: 'warn' }, '上傳需要新版的本機伺服器：請關掉目前的黑色視窗，再雙擊 start.bat 重新開啟。'));
      return;
    }
    const lines = [];
    const show = () => upStatus.replaceChildren(...lines.map((t) => h('div', {}, t)));
    for (const f of list) {
      if (f.size > info.maxFileBytes) { lines.push(`✗ ${f.name}：檔案太大（上限 ${Math.round(info.maxFileBytes / 1048576)} MB）`); show(); continue; }
      lines.push(`… ${f.name} 上傳中`); show();
      try {
        const r = await fetch('/api/upload', { method: 'POST', headers: { 'X-Upload-Token': info.token, 'X-Filename': encodeURIComponent(f.name), 'Content-Type': f.type || 'application/octet-stream' }, body: f });
        const j = await r.json().catch(() => ({}));
        lines[lines.length - 1] = r.ok ? `✓ ${f.name} → ${j.saved}` : `✗ ${f.name}：${j.error ?? 'HTTP ' + r.status}`;
      } catch (e) {
        lines[lines.length - 1] = `✗ ${f.name}：${e.message}`;
      }
      show();
    }
  }
  const bg = h('div', { class: 'drawer-bg', onclick: () => close() });
  const closeBtn = h('button', { onclick: () => close() }, '關閉');
  const panel = h('div', { class: 'drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': '帳號資料' },
    h('div', { class: 'dh' }, h('b', {}, '帳號資料'), h('span', { class: 'note' }, '修改後自動儲存在這個瀏覽器；分數與總表狀態會跟著更新。'), h('span', { class: 'spacer' }), closeBtn),
    body);
  const holdings = buildHoldings({ idx, game, A, onChange: () => act.stateChanged(), holdWrap });
  body.append(
    h('div', { class: 'panel' }, h('h2', {}, '快速設定'),
      h('div', { class: 'actions', style: 'margin-top:0' },
        h('button', { class: 'primary', onclick: () => act.loadMyAccount(), title: '25 位角色等級、25 個樂團道具、帳號持有的全部卡片與快照（遊戲畫面抄錄）；其他卡視為未持有' }, '載入我的帳號'),
        h('button', { onclick: () => act.loadFullPool(), title: '全部卡片與快照都持有、滿等滿特訓滿覺醒；帳號加成歸零' }, '改成全卡池滿等'),
        h('button', { onclick: () => act.exportJson() }, '匯出 JSON'),
        h('button', { onclick: () => fileIn.click() }, '匯入 JSON'), fileIn)),
    h('div', { class: 'panel' }, h('h2', {}, '大量更新'),
      h('div', { class: 'note' }, '升級了很多張卡、拿到新卡或新快照時，逐張改很花時間：把遊戲的「團員詳情」「快照詳情」截圖或錄影交給 Claude，整理成帳號資料後再按「載入我的帳號」。少量變動直接在下面改就好。'),
      h('div', { class: 'actions' }, h('button', { onclick: () => upIn.click() }, '選擇檔案上傳'), upIn, h('span', { class: 'note' }, '截圖或錄影會存進專案的 import/ 資料夾（只收 png、jpg、webp、mp4、mov、webm）。')),
      upStatus),
    holdWrap);
  let release = () => {};
  function open() {
    A.drawerOpen = true;
    document.body.append(bg, panel);
    holdings.render();
    release = trapFocus(panel, { onEscape: () => close() });
    closeBtn.focus();
  }
  function close() {
    if (!A.drawerOpen) return;
    A.drawerOpen = false;
    bg.remove();
    panel.remove();
    release();
  }
  return { open, close, refresh: () => (A.drawerOpen ? holdings.render() : null), invalidate: () => holdings.invalidate() };
}
