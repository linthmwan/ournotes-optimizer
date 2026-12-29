import { h } from './ui-util.js';
import { cover } from './ui-music.js?v=20261229-1';
import { lineup } from './ui-lineup.js?v=20261229-1';
import * as M from './songtable-model.js?v=20261229-1';

export function buildSaved({ idx, A, act }) {
  const el = h('main',{ class:'planner',hidden:true,'aria-label':'存隊規劃' });
  function render() {
    if (el.hidden) return;
    if (!A.table) {
      el.replaceChildren(h('h2',{},'存隊規劃'),h('p',{},'請先到一般組隊的歌曲列表下方重新計算總表。'));
      return;
    }
    const sel = M.savedSelection(A.table,A.k);
    const rows = M.querySongs(A.table,{k:A.k});
    const groups = sel.teams.map(t => {
      const songs = rows.filter(r=>r.saved?.n===t.n);
      return h('section',{class:'panel planned'},
        h('h2',{},'第 '+t.n+' 隊',h('small',{class:'note'},'適用 '+songs.length+' 首')),
        lineup(idx,t.team),
        h('details',{},h('summary',{},'查看 '+songs.length+' 首歌曲'),
          h('div',{class:'plan-songs'},songs.map(r=>h('button',{title:'以這隊開啟 '+r.title,
            onclick:()=>act.openPlanSong(r.id,t.team)},cover(r), h('span',{},r.title),
            h('small',{class:'note'},r.saved.isBest?'最佳': '−'+r.saved.lossPct.toFixed(2)+'%'))))));
    });
    el.replaceChildren(h('div',{class:'planner-head'},
      h('h1',{},'存隊規劃'), h('span',{class:'note'},rows.length+' 首 EXPERT · 點歌曲可帶入這隊'),
      h('div',{class:'chips','aria-label':'存幾隊',role:'group'},M.kOptions(A.table).map(o=>
        h('button',{class:'chip'+(o.k===A.k?' on':''),'aria-pressed':String(o.k===A.k),onclick:()=>act.setK(o.k)},
          o.k+' 隊'+(o.isRecommended?' · 建議':'')))),
      h('span',{class:'note'},'相比逐曲最佳編隊，平均少 '+sel.meanLossPct.toFixed(2)+'%，最多少 '+sel.maxLossPct.toFixed(2)+'%'),
      M.isStale(A.table,A.state)&&h('p',{class:'warn'},'帳號資料已變更，請回到一般組隊重新計算總表。')),
      h('div',{class:'plan-grid'},groups));
  }
  return { el, render };
}
