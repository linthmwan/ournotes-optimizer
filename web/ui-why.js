// 隊伍比較：各成員貢獻（綜合力帶來的分數＋技能加分）、基礎／COMBO／技能佔比、綜合力九項、與其他候選隊的差距。
import { h, fmt, TYPE_VAR } from './ui-util.js?v=20261230-7';

import { lineup, lineupNames } from './ui-lineup.js?v=20261230-7';

export function buildWhy({ idx, A, act }) {
  const el = h('section', { class: 'panel', 'aria-label': '隊伍比較' });
  const opened = new Set(); // 重算時保留展開的名稱清單
  const names = (key, team, base) => lineupNames(idx, team, { base, open: opened.has(key), ontoggle: e => { e.target.open ? opened.add(key) : opened.delete(key); } });
  function render() {
    const w = A.why;
    if (!w) { el.replaceChildren(h('h2', {}, '隊伍比較'), h('div', { class: 'note' }, '—')); return; }
    const maxT = Math.max(1, ...w.members.map((m) => m.total));
    const bars = w.members.filter((m) => m.cardId).sort((a, b) => b.total - a.total).map((m) => h('div', { class: 'cbar', style: `--tc:${TYPE_VAR(m.type)}`, title: `綜合力 ${fmt(m.memberPower)} 帶來 ${fmt(m.powerPart)}；技能期望加分 ${fmt(m.skillPart)}` },
      h('span', { class: 'nm' }, m.name),
      h('span', { class: 'track' },
        h('span', { class: 'seg p', style: `width:${(m.powerPart / maxT) * 100}%` }),
        h('span', { class: 'seg s', style: `width:${(m.skillPart / maxT) * 100}%` })),
      h('span', { class: 'num' }, fmt(m.total))));
    const parts = h('div', { class: 'stack' }, w.parts.map((p, i) => h('span', { class: `seg k${i}`, style: `width:${p.pct}%`, title: `${p.label} ${fmt(p.value)}（${p.pct.toFixed(1)}%）` }, p.pct > 14 ? `${p.label} ${p.pct.toFixed(0)}%` : '')));
    const alts = w.alternatives.map(a => {
      const delta = Math.round(a.total) - Math.round(w.total);
      const gap = (delta > 0 ? '+' : '') + fmt(delta) + ' 分（' + (a.diffPct > 0 ? '+' : '') + a.diffPct.toFixed(2) + '%）';
      return h('section', {class:'compare-row'},
        h('div', {class:'compare-score'}, h('b',{},'第 ' + a.rank + ' 名'),h('strong',{},fmt(a.total)),
          h('span',{class:delta<0?'gap-neg':'gap-zero'}, gap),
          h('button',{onclick:()=>act.applyTeam(a.team,'已套用第 '+a.rank+' 名')},'套用這隊')),
        h('div',{},lineup(idx,a.team,{base:A.team,compact:true}), names(a.rank,a.team,A.team)));
    });
    el.replaceChildren(
      h('h2',{},'隊伍比較',h('small',{class:'note'},'與目前隊伍相比，亮框標示變動')),
      h('section',{class:'compare-row'},h('div',{class:'compare-score'},h('b',{},'目前隊伍'),h('strong',{},fmt(w.total)),
        h('small',{class:'note'},'預估平均分數')),h('div',{},lineup(idx,A.team,{compact:true}), names(0,A.team))),
      !A.rec ? h('div',{class:'actions'},'條件已改變。',h('button',{class:'primary',onclick:()=>act.reoptimize()},'更新比較'))
        : alts.length ? h('div',{},alts) : h('p',{class:'note'},'目前沒有其他候選隊可比。'),
      h('details',{class:'contribution'},h('summary',{},'目前隊伍的個人貢獻與分數組成'),
      h('div', { class: 'why-grid' },
        h('div', {},
          h('h3', {}, '各成員的貢獻（期望）'),
          h('div', { class: 'note' }, '深色是技能加分，淺色是基礎與 COMBO 分數。'),
          ...bars,
          h('h3', {}, '分數的組成'), parts),
        h('details', {},
          h('summary', {}, '綜合力明細 · ' + fmt(w.powerTotal)),
          h('table', {}, h('tbody', {}, ...w.breakdown.map((b) => h('tr', {}, h('td', { class: 'l' }, b.label), h('td', {}, fmt(b.value)))), h('tr', { class: 'tot' }, h('td', { class: 'l' }, '合計'), h('td', {}, fmt(w.powerTotal)))))))));
  }
  return { el, render };
}
