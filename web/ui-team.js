// 隊伍區：五格（隊長在中間），每格可鎖卡、鎖快照；點卡或快照開選擇器手動換（列出換上後的分數差）。
import { h, keepFocus } from './ui-util.js?v=20261230-7';
import { memberSlot } from './ui-member.js?v=20261230-7';
import { openPicker } from './ui-picker.js?v=20261230-7';
import { icon, typeIcon } from './ui-music.js?v=20261230-7';
import * as W from './workbench-model.js?v=20261230-7';

export function buildTeam({ idx, A, act }) {
  const slotsEl = h('div', { class: 'slots', id: 'team-slots' });
  const detailBtn = h('button', { 'aria-controls': 'team-slots', 'aria-expanded': 'false', onclick() {
    const open = slotsEl.classList.toggle('expanded');
    detailBtn.setAttribute('aria-expanded', String(open));
    detailBtn.textContent = open ? '收合技能' : '技能詳情';
  } }, '技能詳情');
  const reLabel = h('span', {}, '重新編隊');
  const reBtn = h('button', { class: 'primary', onclick: () => act.reoptimize() }, icon('refresh', 16), reLabel);
  const backBtn = h('button', { onclick: () => act.backToRecommended() }, '回到推薦');
  const clearBtn = h('button', { onclick: () => act.clearLocks() }, '清除鎖定');
  const undoBtn = h('button', { onclick: () => act.undoTeam(), title: '回到上一個隊伍（單步）' }, '上一個隊伍');
  const info = h('span', { class: 'note', role: 'status' });
  const title = h('h2');
  const el = h('section', { class: 'lineup', 'aria-label': '隊伍' },
    h('div', { class: 'team-head' },
      title, h('div', { class: 'actions' }, detailBtn, backBtn, undoBtn, clearBtn, reBtn)),
    slotsEl, h('div', { class: 'team-note note' }, info));

  function slotEl(d) {
    return memberSlot(idx, d, { onCard:openCardPicker, onSnap:openSnapPicker,
      lockCards:A.lockCards, lockSnaps:A.lockSnaps, toggleCard:act.toggleLockCard, toggleSnap:act.toggleLockSnap });
  }

  function render() {
    const details = W.slotDetails(idx, A.state, A.team, A.song());
    keepFocus(slotsEl, () => slotsEl.replaceChildren(...details.map(slotEl)));
    const nLock = A.lockCards.size + A.lockSnaps.size;
    const recommended = A.rec?.team && W.stabilizeOrder(A.rec.team, A.team);
    const isRecommended = recommended?.slots.every((s, i) =>
      s.cardId === A.team.slots[i].cardId && s.snapId === A.team.slots[i].snapId);
    title.replaceChildren(icon('team', 21), isRecommended ? '推薦隊伍' : '目前隊伍');
    clearBtn.hidden = nLock === 0;
    backBtn.hidden = !recommended || isRecommended;
    undoBtn.hidden = !A.prevTeam;
    info.textContent = nLock ? `重新編隊時保留已鎖定的 ${A.lockCards.size} 張卡、${A.lockSnaps.size} 張快照。`
      : '點選團員可換卡。鎖定卡片或快照後，重新編隊會保留它們。';
  }

  // ---- 選擇器 ----
  function openCardPicker(slot) {
    if (!A.pc) return;
    openPicker({
      idx,
      title: `第 ${slot + 1} 格：換卡${slot === A.team.leaderSlot ? '（隊長）' : ''}`,
      kinds: ['band'],
      compute: (F) => W.cardChoices(idx, A.state, A.team, slot, A.song(), A.pc, A.evalOpts(), F),
      label: (it) => {
        const c = idx.cards.get(it.cardId);
        return h('span', {}, typeIcon(idx, c.type), h('b', {}, `${(idx.characters.get(c.characterId)?.name ?? '').replace(/^.*\/\s*/, '')}［${c.title}］`), ' ',
          h('small', {}, `${c.rarity}・${idx.bands.get(c.bandId)?.name ?? ''}${it.swapWith != null ? `・與第 ${it.swapWith + 1} 格交換` : ''}${it.current ? '・目前' : ''}`));
      },
      onPick: (it) => act.setTeam(W.applyCard(idx, A.team, slot, it.cardId), '已換卡'),
    });
  }
  function openSnapPicker(slot) {
    if (!A.pc) return;
    openPicker({
      idx,
      title: `第 ${slot + 1} 格：換快照`,
      kinds: [],
      compute: (F) => W.snapChoices(idx, A.state, A.team, slot, A.song(), A.pc, A.evalOpts(), F),
      label: (it) => {
        if (it.snapId == null) return h('span', {}, h('b', {}, '不裝快照'));
        const s = idx.snaps.get(it.snapId);
        return h('span', {}, typeIcon(idx, s.type), h('b', {}, s.title), ' ',
          h('small', {}, `${s.rarity}・${s.name}${it.swapWith != null ? `・與第 ${it.swapWith + 1} 格交換` : ''}${it.current ? '・目前' : ''}`));
      },
      onPick: (it) => act.setTeam(W.applySnap(A.team, slot, it.snapId), '已換快照'),
    });
  }
  return { el, render, setBusy(b) { el.classList.toggle('busy', b); reLabel.textContent = b ? '計算中…' : '重新編隊'; } };
}
