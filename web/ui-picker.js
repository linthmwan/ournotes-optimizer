import { h, fmt, debounce, trapFocus } from './ui-util.js?v=20261230-7';
import { cardArt, art, typeIcon } from './ui-music.js?v=20261230-7';
import * as E from '../src/engine/index.js?v=20261230-7';
import { applyCard, applySnap } from './workbench-model.js?v=20261230-7';
import { arenaSnapInfo } from './arena-swap.js?v=20261230-7';

export function openPicker({ idx, title, kinds, compute, label, onPick, ownedOnly = false, showBand = true, hint, extra, guardFilter = false }) {
  const game = idx.game;
  const F = { q: '', type: '', band: '', ownedOnly: true };
  const listEl = h('div', { class: 'list', role: 'group' });
  const status = h('span', { class: 'note' });
  let release = () => {};
  const close = () => { bg.remove(); release(); };
  const fill = () => {
    status.textContent = '計算中…';
    setTimeout(() => {
      if (!bg.isConnected) return;
      const items = compute(F);
      status.textContent = `${items.length} 項 · ${hint ?? '分數差＝換上後與目前隊伍相比'}`;
      listEl.replaceChildren(...items.map((it) => {
        const d = it.delta;
        const dEl = h('span', { class: 'd ' + (d == null ? '' : d > 0 ? 'pos' : d < 0 ? 'neg' : '') }, d == null ? '—' : d === 0 ? '±0' : (d > 0 ? '+' : '−') + fmt(Math.abs(d)));
        return h('button', { class: 'pick' + (it.current ? ' cur' : ''), disabled: !!it.conflict, onclick: () => { close(); onPick(it); } },
          h('span', { class:'pick-info' }, it.cardId ? cardArt(idx,it.cardId) : art('snap',it.snapId), label(it)),
          extra ? extra(it) : [h('span', { class: 'num' }, it.total != null ? fmt(it.total) : it.conflict), dEl]);
      }));
    }, 10);
  };
  const typeSel = h('select', { 'aria-label': '屬性', onchange: (e) => { F.type = e.target.value; fill(); } }, h('option', { value: '' }, '全部屬性'), game.types.map((t) => h('option', { value: t.id }, t.name)));
  const bandSel = showBand && kinds.includes('band') ? h('select', { 'aria-label': '樂團', onchange: (e) => { F.band = e.target.value; fill(); } }, h('option', { value: '' }, '全部樂團'), game.bands.map((b) => h('option', { value: b.id }, b.name))) : null;
  const q = h('input', { type: 'search', placeholder: kinds.includes('band') ? '搜尋團員或卡名' : '搜尋快照', oninput: debounce((e) => { F.q = e.target.value; fill(); }, 150) });
  const bg = h('div', { class: 'modal-bg', onclick: (e) => { if (e.target === bg) close(); } },
    h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('h2', {}, title, h('button', { onclick: close }, '關閉')),
      h('div', { class: 'filters' }, q, typeSel, bandSel,
        guardFilter && h('label', { class: 'note' }, h('input', { type:'checkbox', onchange:e => { F.guard = e.target.checked; fill(); } }), ' 防斷 COMBO'),
        !ownedOnly && h('label', { class: 'note' }, h('input', { type: 'checkbox', checked: true, onchange: (e) => { F.ownedOnly = e.target.checked; fill(); } }), ' 只看持有')),
      status, listEl));
  document.body.append(bg);
  release = trapFocus(bg.firstChild, { onEscape: close });
  q.focus();
  fill();
}

// 同團舞台以拖曳換位，點卡只替換該角色的版本。活動仍可交換不同角色。
// song：快照的樂曲條件要知道是哪首歌，才標得出目前生效的那一項。
export function teamPickerChoices({ idx, state, team, slot, kind, bandId, event, locked, song }, filter = {}) {
  const card = kind === 'card';
  const character = bandId && card ? idx.cards.get(team.slots[slot].cardId)?.characterId : null;
  const q = filter.q?.trim().toLowerCase();
  const items = [];
  for (const entry of card ? idx.game.cards : idx.game.snaps) {
    const { id, type } = entry;
    if (locked?.has(id)) continue;
    if (character != null && entry.characterId !== character) continue;
    if (filter.type && type !== Number(filter.type)) continue;
    if (card && (bandId || filter.band) && entry.bandId !== Number(bandId || filter.band)) continue;
    const resolved = card ? E.resolveCard(idx, state, id) : E.resolveSnap(idx, state, id);
    if (!resolved.owned) continue;
    const name = card ? E.cardLabel(idx, entry) : E.snapLabel(idx, entry);
    const info = bandId && !card ? arenaSnapInfo(idx, state, idx.cards.get(team.slots[slot].cardId), id, song) : null;
    if (filter.guard && !info?.guard) continue;
    if (q && ![name, info?.text, ...(info?.details ?? [])].join(' ').toLowerCase().includes(q)) continue;
    const next = card ? applyCard(idx, team, slot, id) : applySnap(team, slot, id);
    if (!next) continue;
    const key = card ? 'cardId' : 'snapId';
    const from = team.slots.findIndex(s => s[key] === id);
    const bonus = event ? (card ? E.cardEventBonus : E.snapEventBonus)(idx, state, event, id).value / 100 : 0;
    items.push({ [key]: id, name, entry, next, current: from === slot, swapWith: from !== slot && from >= 0 ? from : null,
      bonus, info, level: resolved.level, rank: resolved.rank });
  }
  return items.sort((a, b) => Number(b.current) - Number(a.current) || b.bonus - a.bonus || b.level - a.level);
}

export function openTeamPicker({ idx, state, team, slot, kind, bandId, onPick, locked, song, event = bandId ? null : E.eventAt(idx) }) {
  const card = kind === 'card';
  const character = bandId && card ? idx.characters.get(idx.cards.get(team.slots[slot].cardId).characterId)?.name : null;
  const title = (character?.replace(/^.*\/\s*/, '') ?? '第 ' + (slot + 1) + ' 格') + (slot === team.leaderSlot ? '（隊長）' : '') + (card ? '換卡' : '換快照');
  openPicker({
    idx, title, kinds: card ? ['band'] : [], ownedOnly: true, showBand: !bandId, guardFilter: !!bandId && !card,
    hint: (bandId && card ? '只列此角色的持有卡片' : '只列持有項目') + '，選取後重算這支隊伍',
    compute: filter => teamPickerChoices({ idx, state, team, slot, kind, bandId, event, locked, song }, filter),
    label: it => h('span', {}, typeIcon(idx, it.entry.type), h('b', {}, it.name), h('br'),
      h('small', {}, it.entry.rarity + ' · Lv' + it.level + (card ? ' · 覺醒 ' : ' · 突破 ') + it.rank,
        it.current && ' · 目前', it.swapWith != null && ' · 與第 ' + (it.swapWith + 1) + ' 格交換'),
      it.info?.details.map(line => [h('br'), h('span', { class: it.info.guard ? 'warn-inline' : 'note' }, line)]),
      it.info && it.entry.type === idx.cards.get(team.slots[slot].cardId).type && h('small', {}, ' · 屬性連結')),
    extra: it => {
      if (event) return h('span', { class: card ? 'ev-pt' : 'ev-it' }, (card ? '活動 pt +' : '獎章 +') + it.bonus + '%');
      const skills = card ? [idx.skills.gekisou[it.entry.gekisouSkillId]] :
        (it.entry.gekisouSkillIds ?? []).map(id => idx.skills.gekisouSnap[id]);
      return h('span', { class: 'note' }, [...new Set(skills.map(s => E.MISSION_NAMES[s?.missionType]).filter(Boolean))].join('／'));
    },
    onPick: it => { if (!it.current) onPick(it.next); },
  });
}
