import { h, TYPE_VAR, showTip, hideTip } from './ui-util.js?v=20261230-7';
import { icon, cardArt, art, typeIcon } from './ui-music.js?v=20261230-7';

// 鎖頭切換鈕：未鎖＝開鎖圖示（淡色），已鎖＝上鎖圖示（強調色）
const lockIcon = (on) => {
  const NS = 'http://www.w3.org/2000/svg';
  const g = document.createElementNS(NS, 'svg');
  g.setAttribute('viewBox', '0 0 16 16'); g.setAttribute('width', '14'); g.setAttribute('height', '14'); g.setAttribute('aria-hidden', 'true');
  const body = document.createElementNS(NS, 'rect');
  Object.entries({ x: 3, y: 7, width: 10, height: 7, rx: 1.5, fill: on ? 'currentColor' : 'none', stroke: 'currentColor', 'stroke-width': 1.5 }).forEach(([k, v]) => body.setAttribute(k, v));
  const sh = document.createElementNS(NS, 'path');
  sh.setAttribute('d', on ? 'M5 7V5a3 3 0 0 1 6 0v2' : 'M5 7V5a3 3 0 0 1 5.8-1');
  sh.setAttribute('fill', 'none'); sh.setAttribute('stroke', 'currentColor'); sh.setAttribute('stroke-width', '1.5');
  g.append(body, sh);
  return g;
};
const lockBtn = (on, what, title, focus, onclick) => h('button', { class: 'lock', 'data-focus': focus, 'aria-pressed': String(on), 'aria-label': `${on ? '解除鎖定' : '鎖定'}${what}`, title: `${on ? '已鎖定（點一下解除）' : '點一下鎖定'}：${title}`, onclick }, lockIcon(on));

function fittedTitle(tag, cls, text) {
  const width = Array.from(text ?? '').reduce((n, ch) => n + (ch.charCodeAt(0) < 128 ? .62 : 1), 0);
  return h(tag, { class: cls + ' fitted-title', style: '--title-width:' + Math.max(1, width) }, text);
}

function skillTip(heading, text) {
  const show = e => showTip(e, [h('b', {}, heading), ...text.split('\n').map(line => h('div', {}, line))]);
  return {
    'aria-description': heading + ' ' + text,
    onmouseenter: show, onmouseleave: hideTip, onblur: hideTip,
    onfocus(e) {
      // 滑鼠點選後把焦點還給卡片時不跳提示，只給鍵盤操作的人看。
      if (!e.currentTarget.matches(':focus-visible')) return;
      const box = e.currentTarget.getBoundingClientRect();
      show({ clientX: box.left, clientY: box.bottom });
    },
    onkeydown(e) { if (e.key === 'Escape') hideTip(); },
  };
}

// 換卡要等譜面時，中途的畫面沒有按鈕能接焦點。算完再交給 data-focus 相同的按鈕，已經移到別處就不搶。
export function refocus(root, key) {
  const active = document.activeElement;
  if (active && active !== document.body && document.contains(active)) return;
  const next = root.querySelector('[data-focus="' + key + '"]');
  if (next && !next.disabled) next.focus({ preventScroll: true });
}

// 重畫後保留明細的展開狀態。同一頁裡 key 不能重複。
export function foldMemory() {
  const open = new Set();
  return (key, props, ...kids) => h('details', { ...props, open: open.has(key),
    ontoggle: e => { if (e.target.open) open.add(key); else open.delete(key); } }, kids);
}

// 各模式共用同一份卡片、快照和換卡入口，自行管理鎖定與計分。
// focusKey：同一個容器裡有多支隊伍時，用不同的前綴，重畫後焦點才會回到同一支隊伍（ui-util 的 keepFocus）。
export function memberSlot(idx, d, { onCard, onSnap, lockCards, lockSnaps, toggleCard, toggleSnap,
  tags, manualLocks = false, onLead, focusKey = 'team' } = {}) {
  const focus = part => focusKey + '-' + part + '-' + d.slot;
  const lc = lockCards?.has(d.cardId), ls = lockSnaps?.has(d.snapId);
  const sn = d.snap;
  const [cardTag, snapTag] = tags?.(d.slot) ?? [];
  const cardName = d.empty ? '空位' : d.character + '［' + d.cardTitle + '］';
  const cardAction = onCard && !(manualLocks && lc);
  const snapAction = onSnap && !(manualLocks && ls);
  const arena = d.arenaSkill;
  const level = arena?.level ?? d.liveSkillLevel;
  const assumed = arena?.assumed ?? d.liveSkillAssumed;
  const skillLabel = (arena ? '激奏' : '演出') + '技能 Lv.' + level + (assumed ? '（推估）' : '');
  const face = cardArt(idx, d.cardId);
  if (arena) face?.removeAttribute('title');
  const cardHint = arena ? skillTip(cardName + ' · ' + skillLabel, d.skillText) : { title: cardName };
  const snapLevel = sn?.skillLevels.length ? '技能 Lv' + sn.skillLevels.join('／') : arena ? '無激奏技能' : '無技能';
  const snapHint = arena && sn ? skillTip(sn.title + ' · ' + (sn.skillLevels.length ? '激奏' : '') + snapLevel, sn.skillText)
    : { title: sn ? sn.title + '（' + sn.name + '）\n' + sn.effects.join('\n') : '未裝快照' };
  return h('div', { class: 'slot' + (d.isLeader ? ' leader' : ''), style: d.empty ? null : '--tc:' + TYPE_VAR(d.type) },
    h('div', { class: 'hd' },
      d.isLeader ? h('span', { class: 'badge leader' + (onLead ? ' lead-handle' : ''), title: onLead && '拖曳可和其他格交換' }, icon('crown', 14), '隊長') :
        onLead ? h('button', { class:'slot-no move-member', 'data-focus': focus('lead'), 'aria-label': '設' + d.character + '為隊長',
          title:'拖曳換位，或點一下設為隊長', onclick: () => onLead(d.slot) }, '0' + (d.slot + 1), icon('crown', 13)) :
          h('span', { class: 'slot-no' }, '0' + (d.slot + 1)),
      !d.empty && toggleCard && lockBtn(lc, '卡片', arena ? '保留角色卡，換位時跟著移動' : manualLocks ? '固定這格角色卡' : '重新編隊時保留這張卡', focus('lock-card'), () => toggleCard(d.cardId))),
    d.empty ? (onCard && h('button', { 'data-focus': focus('card'), onclick: () => onCard(d.slot) }, '選擇卡片')) : [
      h(cardAction ? 'button' : 'div', { class:'cardbtn', 'data-focus': cardAction && focus('card'), 'aria-label': (cardAction ? '更換卡片：' : '') + cardName,
        ...cardHint, onclick: cardAction ? () => { hideTip(); onCard(d.slot); } : null },
        face, h('span', { class:'ch' }, d.character, cardAction && icon('swap',14)), fittedTitle('span','ti',d.cardTitle)),
      h('div', { class: 'meta', title: `${d.typeName}・${d.bandName}・${d.rarity}・Lv.${d.level}・特訓 ${d.awake}・覺醒 ${d.rank}・${skillLabel}` },
        typeIcon(idx, d.type), `${d.typeName}・Lv${d.level}・${arena?.name ?? '技能'} Lv${level}${assumed ? '?' : ''}${d.owned ? '' : '・未持有'}`),
      cardTag,
      h('div', { class: 'skill' }, d.skillText || '（無技能資料）'),
      d.leaderText && h('div', { class: 'skill leader-skill' }, '隊長：' + d.leaderText),
      h('div', { class: 'snapbox' },
        h('div', { class: 'hd' },
          h(snapAction ? 'button' : 'div', { class:'snapbtn', 'data-focus': snapAction && focus('snap'),
            'aria-label': snapAction ? '更換快照：' + d.character + '／' + (sn?.title ?? '未裝快照') : null,
            ...snapHint, onclick: snapAction ? () => { hideTip(); onSnap(d.slot); } : null },
            h('span', { class:'snap-label' }, snapAction && icon('swap',13), snapAction ? (sn ? '換快照' : '選快照') : '快照'),
            sn ? [art('snap',d.snapId,arena ? null : sn.title), typeIcon(idx,sn.type), fittedTitle('b','snap-title',sn.title)] : '未裝快照'),
          sn && toggleSnap && lockBtn(ls, '快照', arena ? '保留快照，換位時跟著移動' : manualLocks ? '固定這格快照' : lc ? '和這張卡綁在一起保留' : '重新編隊時一定裝上（可能換到別格）', focus('lock-snap'), () => toggleSnap(d.snapId))),
        sn && h('div', { class: 'snap-meta' }, `${sn.typeName} · Lv${sn.level} · 突破 ${sn.rank} · ${snapLevel}`),
        snapTag,
        sn && h('div', { class:'fx' }, h('div', {}, `+${sn.percents.join('／')}%${sn.typeLink ? ' · 屬性連結' : ''}`),
          sn.effects.map(text => h('div', {}, text))))
    ]);
}
