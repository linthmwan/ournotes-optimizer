export function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'checked' || k === 'disabled' || k === 'value') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  const add = (c) => {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    else e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  kids.forEach(add);
  return e;
}
export const fmt = (n) => (Number.isFinite(Number(n)) ? Math.round(Number(n)).toLocaleString('en-US') : '—');
// 切換時保留原節點，搜尋、捲動位置和背景試算都能延續。
export function switcher(label, entries, initial = 0, onChange = () => {}) {
  const nav = h('nav', { class: 'tool-nav', 'aria-label': label });
  function select(index) {
    entries.forEach(([, panel], i) => {
      panel.hidden = i !== index;
      nav.children[i].setAttribute('aria-pressed', String(i === index));
    });
  }
  entries.forEach(([name, panel], i) => nav.append(h('button', {
    'aria-controls': panel.id || null, onclick() { select(i); onChange(i); },
  }, name)));
  select(initial);
  return { nav, select };
}
export const TYPE_COLORS = { 1: '#e5484d', 2: '#3b82f6', 3: '#22a06b', 4: '#d9a000', 5: '#8b5cf6' };
export const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } },
};
export function debounce(fn, ms) { let t = 0; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
export const TYPE_VAR = (type) => `var(--t${type ?? 0}, var(--line))`;
export const SVGNS = 'http://www.w3.org/2000/svg';
export function svg(tag, attrs, ...kids) {
  const e = document.createElementNS(SVGNS, tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return e;
}
// 滑過提示（全站共用一個）
let tipEl = null;
export function showTip(ev, content) {
  if (!tipEl) { tipEl = h('div', { class: 'tip', role: 'tooltip' }); document.body.append(tipEl); }
  tipEl.replaceChildren(...[].concat(content));
  tipEl.style.display = '';
  const x = Math.min(ev.clientX + 14, window.innerWidth - tipEl.offsetWidth - 8);
  const y = Math.min(ev.clientY + 14, window.innerHeight - tipEl.offsetHeight - 8);
  tipEl.style.left = x + 'px';
  tipEl.style.top = y + 'px';
}
export function hideTip() { if (tipEl) tipEl.style.display = 'none'; }
let toastT = 0;
export function toast(text) {
  let el = document.querySelector('.toast');
  if (!el) { el = h('div', { class: 'toast', role: 'status' }); document.body.append(el); }
  el.textContent = text;
  el.style.display = '';
  clearTimeout(toastT);
  toastT = setTimeout(() => { el.style.display = 'none'; }, 3500);
}
// 讓「計算中」先畫出來再做重的計算。背景分頁不會觸發 requestAnimationFrame（以前在背景開啟會一直停在「計算中…」），
// 所以分頁隱藏時改用 MessageChannel；顯示中也加 100 ms 保險，哪個先到用哪個。
export const nextFrame = () => new Promise((resolve) => {
  let done = false;
  const go = () => { if (!done) { done = true; resolve(); } };
  if (typeof document !== 'undefined' && document.hidden) {
    const ch = new MessageChannel();
    ch.port1.onmessage = go;
    ch.port2.postMessage(0);
    return;
  }
  requestAnimationFrame(() => setTimeout(go, 0));
  setTimeout(go, 100);
});

/**
 * 對話框的焦點陷阱：Tab／Shift+Tab 只在 container 裡循環、Esc 呼叫 onEscape；release() 解除並把焦點還給打開前的元素。
 * 給選卡／選快照彈窗、帳號資料抽屜用（aria-modal 的對話框不能讓焦點跑到背景）。
 */
export function trapFocus(container, { onEscape } = {}) {
  const before = document.activeElement;
  const focusables = () => [...container.querySelectorAll('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])')]
    .filter((el) => !el.disabled && el.offsetParent !== null && el.getAttribute('tabindex') !== '-1');
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); onEscape?.(); return; }
    if (e.key !== 'Tab') return;
    const els = focusables();
    if (!els.length) { e.preventDefault(); return; }
    const first = els[0], last = els[els.length - 1];
    const inside = container.contains(document.activeElement);
    if (e.shiftKey && (document.activeElement === first || !inside)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (document.activeElement === last || !inside)) { e.preventDefault(); first.focus(); }
  };
  document.addEventListener('keydown', onKey, true);
  return function release() {
    document.removeEventListener('keydown', onKey, true);
    if (before && typeof before.focus === 'function' && document.contains(before)) before.focus();
  };
}
