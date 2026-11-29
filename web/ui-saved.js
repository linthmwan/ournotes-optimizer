// 存隊建議：遊戲裡只存 k 隊時存哪幾隊（每首用其中最好的一隊）；點「只看這隊的歌」篩左欄，或把那隊套用到目前歌曲。
import { h, TYPE_VAR } from './ui-util.js';
import * as M from './songtable-model.js';

export function buildSaved({ idx, A, act }) {
  const el = h('section', { class: 'panel', 'aria-label': '存隊建議' });
  function render() {
    if (!A.table) { el.replaceChildren(h('h2', {}, '存隊建議'), h('div', { class: 'note' }, '需要總表（左欄底部「重新計算總表」）。')); return; }
    const opts = M.kOptions(A.table);
    const sel = M.savedSelection(A.table, A.k);
    const kChips = h('div', { class: 'chips', role: 'group', 'aria-label': '存幾隊' }, opts.map((o) =>
      h('button', { class: 'chip' + (o.k === A.k ? ' on' : ''), 'aria-pressed': String(o.k === A.k), title: `平均損失 ${o.meanLossPct}%、最差 ${o.maxLossPct}%`, onclick: () => act.setK(o.k) },
        `${o.k} 隊${o.isRecommended ? '・建議' : o.isMinimal ? '・最少' : ''}`)));
    const cards = sel.teams.map((t) => {
      const mem = M.describeTeam(idx, t.team);
      return h('div', { class: 'saved-team' + (A.savedN === t.n ? ' on' : '') },
        h('div', { class: 'hd' }, h('b', {}, `存隊 #${t.n}`), h('span', { class: 'note' }, `${t.songs} 首用它`)),
        ...mem.map((m) => {
          const c = idx.cards.get(m.cardId);
          return h('div', { class: 'mem', style: `--tc:${TYPE_VAR(c?.type)}` }, h('span', { class: 'bar' }),
            h('span', { class: 'nm' }, (m.isLeader ? '★' : '') + `${m.character}［${m.cardTitle}］`), h('small', {}, m.snapTitle ? '＋' + m.snapTitle : ''));
        }),
        h('div', { class: 'actions', style: 'margin-top:4px' },
          h('button', { 'aria-pressed': String(A.savedN === t.n), onclick: () => act.filterSaved(A.savedN === t.n ? null : t.n) }, A.savedN === t.n ? '顯示全部歌曲' : '只看這隊的歌'),
          h('button', { onclick: () => act.applyTeam(t.team, `已套用存隊 #${t.n}`) }, '套用到這首')));
    });
    el.replaceChildren(
      h('h2', {}, '存隊建議', h('span', { class: 'note', style: 'font-weight:400;letter-spacing:0' }, '遊戲裡只存幾隊、每首用其中最好的一隊時，相對每首各自的最佳隊損失多少（★＝隊長）。每隊連卡、隊長、快照一起存，同一張快照可以同時放在不同隊。')),
      kChips,
      h('div', { class: 'note', style: 'margin:6px 0 8px' }, `存 ${A.k} 隊：平均損失 ${sel.meanLossPct.toFixed(2)}%、最差 ${sel.maxLossPct.toFixed(2)}%。差距小於 2%（技能順序浮動）時實際打一場分不出來。`),
      h('div', { class: 'saved-grid' }, cards));
  }
  return { el, render };
}
