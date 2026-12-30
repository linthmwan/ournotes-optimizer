// 帳號資料抽屜：載入我的帳號、全卡池滿等、匯入／匯出 JSON、逐張編輯（ui-holdings.js）、更新說明。
import { local } from './otonote-link.js?v=20261230-7';
import { h, trapFocus } from './ui-util.js?v=20261230-7';
import { buildHoldings } from './ui-holdings.js?v=20261230-7';

export function buildDrawer({ idx, game, A, act, drawerSummary }) {
  const body = h('div', { class: 'db' });
  const holdWrap = h('div');
  const fileIn = h('input', { type: 'file', accept: '.json,application/json', style: 'display:none', onchange: (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) act.importFile(f); } });
  const bg = h('div', { class: 'drawer-bg', onclick: () => close() });
  const closeBtn = h('button', { onclick: () => close() }, '關閉');
  const panel = h('div', { class: 'drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': '帳號資料' },
    h('div', { class: 'dh' }, h('b', {}, '帳號資料'), h('span', { class: 'note' }, '修改後自動儲存在這個瀏覽器；分數與總表狀態會跟著更新。'), h('span', { class: 'spacer' }), closeBtn),
    body);
  // 大量改動和匯入後可以復原，一次退一步。
  const undo = h('div', { class: 'undo-bar', role: 'status', hidden: true });
  function renderUndo() {
    const label = act.lastChange();
    undo.hidden = !label;
    undo.replaceChildren(...(label ? [h('span', {}, '上次改動：' + label),
      h('button', { onclick: async () => { await act.undoAccount(); (undo.hidden ? closeBtn : undo.querySelector('button')).focus(); } }, '復原到改動之前')] : []));
  }
  const holdings = buildHoldings({ idx, game, A, onChange: () => act.stateChanged(), onBulk: label => act.remember(label), holdWrap });
  body.append(
    h('div', { class: 'panel' }, h('h2', {}, '快速設定', drawerSummary),
      h('div', { class: 'actions', style: 'margin-top:0' },
        local ? h('button', { class: 'primary', onclick: () => act.loadMyAccount(), title: '載入最新的團員卡、快照、角色等級、樂團道具與 T.G.W' }, '載入我的帳號') : null,
        h('button', { onclick: () => act.loadFullPool(), title: '全部卡片與快照都持有、滿等滿特訓滿覺醒；帳號加成歸零' }, '改成全卡池滿等'),
        h('button', { onclick: () => act.exportJson() }, '匯出 JSON'),
        h('button', { onclick: () => fileIn.click() }, '匯入 JSON'), fileIn), undo),
    h('details', { class: 'panel' }, h('summary', {}, '如何用 OtoNote 更新帳號？'),
      h('div', { class: 'note' }, local
        ? '按上方「OtoNote 本機登入」，在本機工具選台港澳服，登入並讀取養成。工作台會自動更新帳號，無須下載 JSON。'
        : '按上方「匯入 OtoNote」，前往 OtoNote 登入、同步並匯出養成備份，回來選取 JSON。瀏覽器會自動配隊並重算一般歌曲總表。'),
      h('div', { class: 'note' }, '匯入養成會替換目前卡庫和鎖定設定。匯入後可在上方復原，最多保留 5 次改動。')),

    holdWrap);
  let release = () => {};
  function open() {
    A.drawerOpen = true;
    document.body.append(bg, panel);
    holdings.render();
    renderUndo();
    release = trapFocus(panel, { onEscape: () => close() });
    closeBtn.focus();
  }
  function close() {
    if (!A.drawerOpen) return;
    A.drawerOpen = false;
    bg.remove();
    panel.remove();
    release();
    act.drawerClosed();
  }
  return { open, close, renderUndo, refresh: () => (A.drawerOpen ? holdings.render() : null), invalidate: () => holdings.invalidate() };
}
