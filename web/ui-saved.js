import { h, keepFocus, progressBlock } from './ui-util.js?v=20261230-7';
import { cover } from './ui-music.js?v=20261230-7';
import { lineup, lineupNames } from './ui-lineup.js?v=20261230-7';
import * as M from './songtable-model.js?v=20261230-7';

export function buildSaved({ idx, A, act, onRebuild, onCancelRebuild }) {
  const el = h('main',{ class:'planner',hidden:true,'aria-label':'存隊規劃' });
  // 重算進度只更新這一塊，展開的歌曲清單才不會被收起來。
  const table = h('div', { class: 'plan-table' });
  const running = progressBlock(onCancelRebuild);
  let progress = null;
  function renderProgress(p) {
    progress = p;
    if (el.hidden) return;
    const stale = A.table && M.isStale(A.table, A.state);
    table.hidden = !p && !!A.table && !stale;
    if (p) {
      running.update('正在用目前的卡庫計算每首歌的最佳隊伍… ' + p.done + ' / ' + p.total + (stale ? '。完成前先顯示舊卡庫的規劃。' : ''), p);
      if (running.el.parentNode !== table) table.replaceChildren(running.el);
      return;
    }
    table.replaceChildren(...(table.hidden ? [] : [
      h('span', { class: A.table ? 'warn-inline' : '' }, A.table ? '帳號資料已變更，下面是舊卡庫的規劃。' : '存隊規劃需要先算出每首歌的最佳隊伍（約 5～30 秒）。'),
      h('button', { class: 'primary', onclick: onRebuild }, '重新計算總表')]));
  }
  function render() {
    if (el.hidden) return;
    renderProgress(progress);
    if (!A.table) {
      el.replaceChildren(h('h1',{},'存隊規劃'),table);
      return;
    }
    const sel = M.savedSelection(A.table,A.k);
    const rows = M.querySongs(A.table,{k:A.k});
    const groups = sel.teams.map(t => {
      const songs = rows.filter(r=>r.saved?.n===t.n);
      return h('section',{class:'panel planned'},
        h('h2',{},'第 '+t.n+' 隊',h('small',{class:'note'},'適用 '+songs.length+' 首')),
        lineup(idx,t.team), lineupNames(idx,t.team),
        h('details',{},h('summary',{},'查看 '+songs.length+' 首歌曲'),
          h('div',{class:'plan-songs'},songs.map(r=>h('button',{title:'以這隊開啟 '+r.title,
            onclick:()=>act.openPlanSong(r.id,t.team)},cover(r), h('span',{},r.title),
            h('small',{class:'note'},r.saved.isBest?'最佳': '−'+r.saved.lossPct.toFixed(2)+'%'))))));
    });
    keepFocus(el, () => el.replaceChildren(h('div',{class:'planner-head'},
      h('h1',{},'存隊規劃'), h('span',{class:'note'},rows.length+' 首 EXPERT · 點歌曲可帶入這隊'),
      h('div',{class:'chips','aria-label':'存幾隊',role:'group'},M.kOptions(A.table).map(o=>
        h('button',{class:'chip'+(o.k===A.k?' on':''),'data-focus':'k-'+o.k,'aria-pressed':String(o.k===A.k),onclick:()=>act.setK(o.k)},
          o.k+' 隊'+(o.isRecommended?' · 建議':'')))),
      h('span',{class:'note'},'相比逐曲最佳編隊，平均少 '+sel.meanLossPct.toFixed(2)+'%，最多少 '+sel.maxLossPct.toFixed(2)+'%')), table,
      h('div',{class:'plan-grid'},groups)));
  }
  return { el, render, renderProgress };
}
