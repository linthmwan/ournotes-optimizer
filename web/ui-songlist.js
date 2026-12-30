// 左欄「選歌」：搜尋、樂團 chips、排序、歌單（上下鍵移動、Enter 載入）、底部總表狀態與重算。
import * as W from './workbench-model.js?v=20261230-3';
import { h, fmt, debounce } from './ui-util.js';
import { icon, cover, rankBadge } from './ui-music.js?v=20261230-3';
import * as M from './songtable-model.js?v=20261230-1';

export function buildSongList({ idx, game, A, onSelect, onRebuild, onCancelRebuild, onClearSaved }) {
  const S = { cursor: null, rows: [], building: false };
  const search = h('input', { type: 'search', placeholder: '搜尋歌名', 'aria-label': '搜尋歌名', oninput: debounce((e) => { A.list.q = e.target.value; renderRows(); }, 120) });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); list.focus(); move(1); }
    if (e.key === 'Enter' && S.rows.length) { e.preventDefault(); onSelect(S.rows[0].id); }
  });
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': '依樂團篩選' });
  const sortSel = h('select', { 'aria-label': '排序', onchange: (e) => { A.list.sort = e.target.value; renderRows(); } },
    [['mean-desc', '預估分數 ↓'], ['mean-asc', '預估分數 ↑'], ['level-desc', '等級 ↓'], ['title', '歌名']].map(([v, t]) => h('option', { value: v }, t)));
  const count = h('span', { class: 'note' });
  const savedFilter = h('div');
  const list = h('div', { class: 'songlist', tabindex: '0', role: 'listbox', 'aria-label': '歌曲（上下鍵移動，Enter 載入）' });
  list.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter' && S.cursor != null) { e.preventDefault(); onSelect(S.cursor); }
    else if (e.key === 'Home') { e.preventDefault(); S.cursor = S.rows[0]?.id ?? null; paintCursor(true); }
    else if (e.key === 'End') { e.preventDefault(); S.cursor = S.rows.at(-1)?.id ?? null; paintCursor(true); }
  });
  const foot = h('div', { class: 'foot' });
  const el = h('aside', { class: 'songs', 'aria-label': '選歌' },
    h('div', { class: 'tools' }, h('div', { class: 'list-h' }, icon('list', 22), h('b', {}, '歌曲列表'), count),
      h('label', { class: 'search-box' }, icon('search', 16), search, h('kbd', {}, '/')), chips,
      h('div', { class: 'row2' }, h('span', { class: 'note' }, 'EXPERT · 全 PERFECT'), sortSel), savedFilter),
    list, foot);

  function renderChips() {
    const mk = (id, name) => h('button', { class: 'chip' + (String(A.list.band) === String(id) ? ' on' : ''), 'aria-pressed': String(String(A.list.band) === String(id)), onclick: () => { A.list.band = id; renderChips(); renderRows(); } }, name);
    chips.replaceChildren(mk('', '全部'), ...game.bands.map((b) => mk(b.id, b.name)));
  }
  function move(d) {
    if (!S.rows.length) return;
    let i = S.rows.findIndex((r) => r.id === S.cursor);
    if (i < 0) i = S.rows.findIndex((r) => r.id === A.songId);
    i = Math.max(0, Math.min(S.rows.length - 1, i + d));
    S.cursor = S.rows[i].id;
    paintCursor(true);
  }
  function paintCursor(scroll) {
    for (const n of list.children) {
      const on = Number(n.dataset.id) === S.cursor;
      n.classList.toggle('cursor', on);
      if (on && scroll) n.scrollIntoView({ block: 'nearest' });
    }
    if (S.cursor != null) list.setAttribute('aria-activedescendant', 'song-' + S.cursor);
  }
  function rowsNow() {
    if (A.table) return M.querySongs(A.table, { q: A.list.q, band: A.list.band, sort: A.list.sort, k: A.k, savedN: A.savedN });
    // 沒有總表：只列歌名
    const q = String(A.list.q ?? '').toLowerCase();
    return game.songs.filter((s) => s.charts?.expert && M.matchesTitle(s,q) && (!A.list.band || s.bandIds.includes(Number(A.list.band))))
      .map((s) => ({ id: s.id, title: s.title, bandIds: s.bandIds, level: s.charts.expert.displayLevel, mean: null }));
  }
  function renderRows() {
    S.rows = rowsNow();
    count.textContent = `${S.rows.length} 首`;
    savedFilter.replaceChildren(...(A.savedN ? [h('button', { class: 'chip on', onclick: onClearSaved, title: '取消只看這隊' }, `只看存隊 #${A.savedN} 的歌 ✕`)] : []));
    list.replaceChildren(...S.rows.map((r) => h('div', {
      class: 'songrow' + (r.id === A.songId ? ' sel' : ''), role: 'option', id: 'song-' + r.id, 'data-id': r.id, 'aria-selected': String(r.id === A.songId),
      onclick: () => { S.cursor = r.id; onSelect(r.id); },
    },
    cover(r), h('span', { class: 't', title: r.title }, r.title),
    h('span', { class: 'm' }, r.mean != null ? fmt(r.mean) : '—'),
    h('span', { class: 'sub' },
      h('span', {}, M.bandText(idx, r.bandIds),
        ...((mm) => (mm ? [' ', h('span', { class: 'mismatch', title: mm.text, 'aria-label': mm.text }, '⚠ 譜面不符')] : []))(W.chartMismatch(idx.songs.get(r.id)?.charts?.expert))),
      h('span', { class: 'song-level' }, rankBadge(idx, r.id, r.mean), `Lv ${r.level}`)))));
    if (!S.rows.length) list.append(h('div', { class: 'loading' }, '找不到歌曲，請試試其他關鍵字或樂團。'));
    paintCursor(false);
  }
  function renderFoot(progress) {
    const kids = [];
    if (!A.table) kids.push(h('div', {}, '還沒有總表，列表沒有預估分數。'));
    else {
      const stale = M.isStale(A.table, A.state);
      kids.push(h('div', { class: stale ? 'status-stale' : 'status-ok' }, stale ? '持有資料已變更，列表分數可能過期。' : '總表與持有資料一致'));
      kids.push(h('div', { class: 'note' }, `${A.tableSource === 'browser' ? '瀏覽器重算' : '專案檔案'} · ${new Date(A.table.generatedAt).toLocaleString('zh-TW', { hour12: false })}`));
    }
    if (progress) {
      kids.push(h('div', {}, `${progress.phase}… ${progress.done} / ${progress.total}`), h('div', { class: 'progress' }, h('div', { style: `width:${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` })),
        h('button', { onclick: onCancelRebuild }, '取消重算'));
    } else {
      kids.push(h('button', { class: A.table && !M.isStale(A.table, A.state) ? '' : 'primary', onclick: onRebuild, title: '用目前的持有資料重算全部 EXPERT 歌曲（約 10～30 秒）' }, icon('refresh', 15), '重新計算總表'));
    }
    foot.replaceChildren(...kids);
  }
  renderChips();
  sortSel.value = A.list.sort;
  return {
    el,
    render() { renderRows(); renderFoot(S.progress); },
    renderFoot(progress) { S.progress = progress; renderFoot(progress); },
    focusSearch() { search.focus(); search.select(); },
  };
}
