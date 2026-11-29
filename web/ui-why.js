// 為什麼是這隊：各成員貢獻（綜合力帶來的分數＋技能加分）、基礎／COMBO／技能佔比、綜合力九項、與其他候選隊的差距。
import { h, fmt, TYPE_VAR } from './ui-util.js';

export function buildWhy({ idx, A, act }) {
  const el = h('section', { class: 'panel', 'aria-label': '為什麼是這隊' });
  const cardName = (id) => { const c = idx.cards.get(id); return c ? `${(idx.characters.get(c.characterId)?.name ?? '').replace(/^.*\/\s*/, '')}［${c.title}］` : '?'; };
  const snapName = (id) => (id == null ? '（不裝）' : idx.snaps.get(id)?.title ?? '?');
  function render() {
    const w = A.why;
    if (!w) { el.replaceChildren(h('h2', {}, '為什麼是這隊'), h('div', { class: 'note' }, '—')); return; }
    const maxT = Math.max(1, ...w.members.map((m) => m.total));
    const bars = w.members.filter((m) => m.cardId).sort((a, b) => b.total - a.total).map((m) => h('div', { class: 'cbar', style: `--tc:${TYPE_VAR(m.type)}`, title: `綜合力 ${fmt(m.memberPower)} 帶來 ${fmt(m.powerPart)}；技能期望加分 ${fmt(m.skillPart)}` },
      h('span', { class: 'nm' }, m.name),
      h('span', { class: 'track' },
        h('span', { class: 'seg p', style: `width:${(m.powerPart / maxT) * 100}%` }),
        h('span', { class: 'seg s', style: `width:${(m.skillPart / maxT) * 100}%` })),
      h('span', { class: 'num' }, fmt(m.total))));
    const parts = h('div', { class: 'stack' }, w.parts.map((p, i) => h('span', { class: `seg k${i}`, style: `width:${p.pct}%`, title: `${p.label} ${fmt(p.value)}（${p.pct.toFixed(1)}%）` }, p.pct > 14 ? `${p.label} ${p.pct.toFixed(0)}%` : '')));
    const alts = w.alternatives.map((a) => h('div', { class: 'alt' },
      h('div', {}, h('b', {}, `第 ${a.rank} 名`), ' ', h('span', { class: a.diffPct < 0 ? 'gap-neg' : 'gap-zero' }, `${a.diffPct >= 0 ? '+' : ''}${a.diffPct.toFixed(2)}%`), a.same ? h('span', { class: 'badge same', style: 'margin-left:6px' }, '差不多') : null, ' ', h('span', { class: 'note' }, fmt(a.total))),
      h('div', { class: 'note' }, [
        ...a.cardsOut.map((id, i) => `${cardName(id)} → ${cardName(a.cardsIn[i])}`),
        ...a.snapChanges.map((s) => `${cardName(s.cardId)} 的快照：${snapName(s.from)} → ${snapName(s.snapId)}`),
        ...(a.leaderChange ? [`隊長改為 ${cardName(a.leaderChange)}`] : []),
      ].join('；') || '（站位不同，分數相同）'),
      h('button', { onclick: () => act.applyTeam(a.team, `已套用第 ${a.rank} 名`) }, '套用這隊')));
    el.replaceChildren(
      h('h2', {}, '為什麼是這隊'),
      h('div', { class: 'why-grid' },
        h('div', {},
          h('h3', {}, '各成員的貢獻（期望）'),
          h('div', { class: 'note' }, '深色＝技能加分（期望），淺色＝這張卡的綜合力帶來的基礎＋COMBO 分數（依綜合力比例分攤）。'),
          ...bars,
          h('h3', {}, '分數的組成'), parts),
        h('div', {},
          h('h3', {}, '綜合力明細'),
          h('table', {}, h('tbody', {}, ...w.breakdown.map((b) => h('tr', {}, h('td', { class: 'l' }, b.label), h('td', {}, fmt(b.value)))), h('tr', { class: 'tot' }, h('td', { class: 'l' }, '合計'), h('td', {}, fmt(w.powerTotal)))))),
        h('div', {},
          h('h3', {}, '其他候選隊'),
          alts.length ? alts : h('div', { class: 'note' }, '目前隊伍就是推薦的前幾名之一，沒有其他候選可比。'),
          h('div', { class: 'note' }, '差距小於 2%（技能順序浮動）時，實際打一場分不出高下。'))));
  }
  return { el, render };
}
