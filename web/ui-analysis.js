// 計算明細（收合）：技能時段表、各成員的綜合力計算。九項明細在「為什麼是這隊」。
import * as E from '../src/engine/index.js?v=20261230-7';
import { h, fmt } from './ui-util.js?v=20261230-7';

export function buildAnalysis({ idx, A }) {
  const el = h('section', { class: 'panel', 'aria-label': '分析' });
  const pct = (r) => (r / 100).toFixed(2).replace(/\.?0+$/, '') + '%';
  function render() {
    const cur = A.cur;
    if (!cur) { el.replaceChildren(h('h2', {}, '計算明細'), h('div', { class: 'note' }, '—')); return; }
    const { power, score } = cur;
    const trs = [];
    const f = (a) => (a || [0, 0, 0]).map((x) => fmt(x));
    for (const m of (power.members || []).filter((x) => x?.cardId)) {
      const card = idx.cards.get(m.cardId);
      trs.push(h('tr', { class: 'tot' }, h('td', { class: 'l', colspan: 6 }, `第 ${m.slot + 1} 格${m.isLeader ? '（隊長）' : ''}　${card ? E.cardLabel(idx, card) : ''}`)));
      trs.push(h('tr', {}, h('td', { class: 'l' }, '卡片詳情頁數值'), h('td', {}, ''), ...f(m.cardStats).map((x) => h('td', {}, x)), h('td', {}, '')));
      if (m.flat) trs.push(h('tr', {}, h('td', { class: 'l sub' }, `角色等級 ${m.flat.characterRank}（+${m.flat.characterRankBonus}）＋角色總等級（+${m.flat.totalRankBonus}）`), h('td', { class: 'sub' }, '固定值'), ...[0, 1, 2].map(() => h('td', { class: 'sub' }, '+' + fmt(m.flat.total))), h('td', {}, '')));
      trs.push(h('tr', {}, h('td', { class: 'l' }, '基數 B'), h('td', {}, ''), ...f(m.base).map((x) => h('td', {}, x)), h('td', {}, '')));
      for (const b of m.bonuses || []) trs.push(h('tr', {}, h('td', { class: 'l sub' }, b.label), h('td', { class: 'sub' }, [0, 1, 2].map((i) => pct(b.rate?.[i] || 0)).join(' / ')), ...f(b.stats).map((x) => h('td', { class: 'sub' }, '+' + x)), h('td', {}, '')));
      trs.push(h('tr', { class: 'tot' }, h('td', { class: 'l' }, '最終'), h('td', {}, ''), ...f(m.final).map((x) => h('td', {}, x)), h('td', {}, fmt(m.total))));
    }
    const wrows = (score.windows || []).filter((w) => w.cardId).map((w) => {
      const card = idx.cards.get(w.cardId);
      return h('tr', {}, h('td', {}, w.k + 1), h('td', { class: 'l' }, card ? E.cardLabel(idx, card) : '?'), h('td', { class: 'l' }, w.skillText || w.skillName || ''),
        h('td', {}, `${(w.startMs / 1000).toFixed(1)}–${(w.endMs / 1000).toFixed(1)}`),
        h('td', {}, Number(w.durationSec).toFixed(1) + (w.extendSec ? `（含延長 ${Number(w.extendSec).toFixed(1)}）` : '')),
        h('td', {}, fmt(w.judgements)), h('td', {}, fmt(w.extra)));
    });
    el.replaceChildren(
      h('div', {},
        h('details', {}, h('summary', {}, '技能時段表（其中一種發動順序：第 k 個時間點由第 k 格發動）'),
          h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['順序', '成員', '技能', '時間（秒）', '秒數', '判定數', '加分'].map((t, i) => h('th', { class: i === 1 || i === 2 ? 'l' : '' }, t)))), h('tbody', {}, wrows))))),
      h('details', { style: 'margin-top:8px' }, h('summary', {}, '各成員的綜合力計算（可對照遊戲的「綜合力明細」畫面）'),
        h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { class: 'l' }, '項目'), h('th', {}, '加成 %（表演/技巧/形象）'), ...E.STAT_NAMES.map((n) => h('th', {}, n)), h('th', {}, '成員綜合力'))), h('tbody', {}, trs)))));
  }
  return { el, render };
}
