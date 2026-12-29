import { h, TYPE_VAR } from './ui-util.js';
import { art, cardArt, icon } from './ui-music.js?v=20261229-1';

// 先配對相同角色，再將新成員放入空位。隊長標示仍依原始位置。
export function alignLineup(idx, team, base) {
  const character = slot => idx.cards.get(slot.cardId)?.characterId;
  const slots = team.slots.map((s,i) => ({ ...s, leader: i === team.leaderSlot }));
  if (!base) return slots;
  const aligned = base.slots.map(b => {
    const i = slots.findIndex(s => character(s) === character(b));
    return i < 0 ? null : slots.splice(i, 1)[0];
  });
  return aligned.map((match,i) => {
    const s = match ?? slots.shift(), ref = base.slots[i];
    const changes = [];
    if (!match) changes.push('換人');
    else if (s.cardId !== ref.cardId) changes.push('換卡');
    if (s.snapId !== ref.snapId) changes.push('換快照');
    if (s.leader !== (base.leaderSlot === i)) changes.push(s.leader ? '新隊長' : '卸任隊長');
    return { ...s, changes };
  });
}

export function lineup(idx, team, { base, compact = false, onCard, onSnap } = {}) {
  return h('div', {class:'visual-team' + (compact ? ' compact' : '')},
    alignLineup(idx, team, base).map(({cardId,snapId,leader,changes},i) => {
      const c = idx.cards.get(cardId), snap = idx.snaps.get(snapId);
      const name = (idx.characters.get(c?.characterId)?.name || '空位').replace(/^.*\/\s*/, '');
      const note = changes?.join(' · ');
      const title = [name,c?.title,snap?.title || '無快照',note].filter(Boolean).join('／');
      const change = (handler, label) => handler && h('button', { class: 'lineup-change', type: 'button',
        'aria-label': label, title: label, onclick: () => handler(i) }, icon('swap', 14));
      return h('div', {class:'visual-slot' + (leader?' captain':'') + (base ? note ? ' changed':' same' : ''), title, style:'--tc:'+TYPE_VAR(c?.type)},
        h('div',{class:'visual-face'},cardArt(idx,cardId),
          leader && h('span',{class:'captain-pin','aria-label':'隊長',title:'隊長'},icon('crown',16)),
          !compact && c && h('small',{class:'rarity'}, c.rarity === 'SP'?'EX':c.rarity),
          change(onCard, '更換卡片：' + name + '［' + (c?.title ?? '空位') + '］')),
        h('b',{class:'member-name'},name), h('small',{class:'visual-title'},c?.title),
        h('div',{class:'visual-snap'}, snap ? art('snap',snapId,snap.title) : '無快照',
          change(onSnap, '更換快照：' + name + '／' + (snap?.title ?? '未裝快照'))),
        snap && h('small',{class:'visual-title'},snap.title),
        base && h('small',{class:'changes'},note || '相同'));
    }));
}
