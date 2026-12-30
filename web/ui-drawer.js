// 帳號資料抽屜：載入我的帳號、全卡池滿等、匯入／匯出 JSON、逐張編輯（ui-holdings.js）、更新說明。
import { local } from './otonote-link.js?v=20261229-1';
import { h, trapFocus } from './ui-util.js';
import { buildHoldings } from './ui-holdings.js?v=20261230-1';

export function buildDrawer({ idx, game, A, act, drawerSummary }) {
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
    h('div', { class: 'panel' }, h('h2', {}, '快速設定', drawerSummary),
      h('div', { class: 'actions', style: 'margin-top:0' },
        local ? h('button', { class: 'primary', onclick: () => act.loadMyAccount(), title: '載入最新的團員卡、快照、角色等級、樂團道具與 T.G.W' }, '載入我的帳號') : null,
        h('button', { onclick: () => act.loadFullPool(), title: '全部卡片與快照都持有、滿等滿特訓滿覺醒；帳號加成歸零' }, '改成全卡池滿等'),
        h('button', { onclick: () => act.exportJson() }, '匯出 JSON'),
        h('button', { onclick: () => fileIn.click() }, '匯入 JSON'), fileIn)),
    h('details', { class: 'panel' }, h('summary', {}, '如何用 OtoNote 更新帳號？'),
      h('div', { class: 'note' }, local
        ? '按上方「OtoNote 本機登入」，在本機工具選台港澳服，登入並讀取養成。工作台會自動更新帳號和兩份總表，無須下載 JSON。'
        : '按上方「匯入 OtoNote」，前往 OtoNote 登入、同步並匯出養成備份，回來選取 JSON。瀏覽器會自動配隊並重算一般歌曲總表。'),
      h('div', { class: 'note' }, '匯入養成會替換目前卡庫和鎖定設定。要保留手動修改，請先匯出備份。')),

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
