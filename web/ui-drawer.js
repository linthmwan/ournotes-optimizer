// 帳號資料抽屜：載入我的帳號、全卡池滿等、匯入／匯出 JSON、逐張編輯（ui-holdings.js）、更新說明。
import { local } from './otonote-link.js';
import { h, trapFocus } from './ui-util.js';
import { buildHoldings } from './ui-holdings.js';

export function buildDrawer({ idx, game, A, act }) {
  const body = h('div', { class: 'db' });
  const holdWrap = h('div');
  const fileIn = h('input', { type: 'file', accept: '.json,application/json', style: 'display:none', onchange: (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) act.importFile(f); } });
  const bg = h('div', { class: 'drawer-bg', onclick: () => close() });
  const closeBtn = h('button', { onclick: () => close() }, '關閉');
  const panel = h('div', { class: 'drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': '帳號資料' },
    h('div', { class: 'dh' }, h('b', {}, '帳號資料'), h('span', { class: 'note' }, '修改後自動儲存在這個瀏覽器；分數與總表狀態會跟著更新。'), h('span', { class: 'spacer' }), closeBtn),
    body);
  const holdings = buildHoldings({ idx, game, A, onChange: () => act.stateChanged(), holdWrap });
  body.append(
    h('div', { class: 'panel' }, h('h2', {}, '快速設定'),
      h('div', { class: 'actions', style: 'margin-top:0' },
        local ? h('button', { class: 'primary', onclick: () => act.loadMyAccount(), title: '載入最新的團員卡、快照、角色等級、樂團道具與 T.G.W' }, '載入我的帳號') : null,
        h('button', { onclick: () => act.loadFullPool(), title: '全部卡片與快照都持有、滿等滿特訓滿覺醒；帳號加成歸零' }, '改成全卡池滿等'),
        h('button', { onclick: () => act.exportJson() }, '匯出 JSON'),
        h('button', { onclick: () => fileIn.click() }, '匯入 JSON'), fileIn)),
    h('div', { class: 'panel' }, h('h2', {}, '用 OtoNote 更新帳號'),
      h('div', { class: 'note' }, '可以從工作台上方同步帳號，或按「匯入 JSON」選取台港澳服的 OtoNote 養成檔。匯入後會自動配隊並重算一般歌曲總表。'),
      h('div', { class: 'note' }, '同步工具另會重算活動總表。匯入將取代目前卡庫與鎖定設定，保留手動修改請先匯出備份。')),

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
