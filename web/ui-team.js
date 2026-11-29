// 隊伍區：五格（隊長在中間），每格可鎖卡、鎖快照；點卡或快照開選擇器手動換（列出換上後的分數差）。
import { h, fmt, debounce, TYPE_VAR, trapFocus } from './ui-util.js';
import * as W from './workbench-model.js';

export function buildTeam({ idx, game, A, act }) {
  const slotsEl = h('div', { class: 'slots' });
  const reBtn = h('button', { class: 'primary', onclick: () => act.reoptimize() }, '重新編隊');
  const backBtn = h('button', { onclick: () => act.backToRecommended() }, '回到推薦');
  const clearBtn = h('button', { onclick: () => act.clearLocks() }, '清除鎖定');
  const undoBtn = h('button', { onclick: () => act.undoTeam(), title: '回到上一個隊伍（單步）' }, '上一個隊伍');
  const info = h('span', { class: 'note' });
  const el = h('section', { class: 'panel', 'aria-label': '隊伍' },
    h('h2', {}, '隊伍', h('span', { class: 'note', style: 'font-weight:400;letter-spacing:0' }, '遊戲編成順序（左→右），隊長在第 3 格；技能發動順序隨機，站位不影響分數。點卡或快照可以換。')),
    slotsEl,
    h('div', { class: 'actions' }, reBtn, backBtn, undoBtn, clearBtn, info));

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
  const lockBtn = (on, what, title, onclick) => h('button', { class: 'lock', 'aria-pressed': String(on), 'aria-label': `${on ? '解除鎖定' : '鎖定'}${what}`, title: `${on ? '已鎖定（點一下解除）' : '點一下鎖定'}：${title}`, onclick }, lockIcon(on));
  // 文字預設截成 n 行；點一下展開／收合，滑過看全文
  const clamp = (cls, text, lines) => {
    const d = h('div', { class: `${cls} clamp`, style: `--lines:${lines}`, title: text, tabindex: '0', role: 'button', 'aria-expanded': 'false' }, text);
    const toggle = () => { const open = d.classList.toggle('open'); d.setAttribute('aria-expanded', String(open)); };
    d.addEventListener('click', toggle);
    d.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    return d;
  };

  function slotEl(d) {
    if (d.empty) {
      return h('div', { class: 'slot' }, h('div', { class: 'hd' }, h('span', {}, `第 ${d.slot + 1} 格`), d.isLeader ? h('span', { class: 'badge leader' }, '隊長') : null),
        h('button', { onclick: () => openCardPicker(d.slot) }, '選擇卡片'));
    }
    const lc = A.lockCards.has(d.cardId);
    const ls = d.snapId != null && A.lockSnaps.has(d.snapId);
    const sn = d.snap;
    return h('div', { class: 'slot' + (d.isLeader ? ' leader' : ''), style: `--tc:${TYPE_VAR(d.type)}` },
      h('div', { class: 'hd' }, h('span', {}, `${d.slot + 1}`, d.isLeader ? h('span', { class: 'badge leader', style: 'margin-left:6px' }, '隊長') : null),
        lockBtn(lc, '卡片', '重新編隊時保留這張卡', () => act.toggleLockCard(d.cardId))),
      h('button', { class: 'cardbtn', title: `${d.character}［${d.cardTitle}］：點一下換卡`, onclick: () => openCardPicker(d.slot) },
        h('span', { class: 'ch' }, d.character), h('span', { class: 'ti' }, d.cardTitle)),
      h('div', { class: 'meta', title: `${d.typeName}・${d.bandName}・${d.rarity}・Lv.${d.level}・特訓 ${d.awake}・覺醒 ${d.rank}・演出技能 Lv.${d.liveSkillLevel}` },
        h('span', { class: 'typedot', style: `--tc:${TYPE_VAR(d.type)}` }), `${d.typeName}・Lv${d.level}・技能 Lv${d.liveSkillLevel}${d.liveSkillAssumed ? '?' : ''}${d.owned ? '' : '・未持有'}`),
      clamp('skill', d.skillText || '（無技能資料）', 2),
      d.leaderText ? clamp('skill leader-skill', '隊長：' + d.leaderText, 1) : null,
      h('div', { class: 'snapbox' },
        h('div', { class: 'hd' },
          h('button', { class: 'snapbtn', title: sn ? `${sn.title}（${sn.name}）Lv.${sn.level}・突破 ${sn.rank}・+${sn.percents.join('／')}%${sn.typeLink ? '・屬性連結' : ''}\n${sn.effects.join('\n')}\n點一下換快照` : '點一下選快照', onclick: () => openSnapPicker(d.slot) },
            sn ? [h('span', { class: 'typedot', style: `--tc:${TYPE_VAR(sn.type)}` }), h('b', {}, sn.title)] : h('span', { class: 'dim' }, '（未裝快照）')),
          d.snapId != null ? lockBtn(ls, '快照', lc ? '和這張卡綁在一起保留' : '重新編隊時一定裝上（可能換到別格）', () => act.toggleLockSnap(d.snapId)) : null),
        sn ? h('div', { class: 'fx', title: sn.effects.join('\n') }, [`+${sn.percents.join('／')}%${sn.typeLink ? '・連結' : ''}`, ...sn.short].join('・')) : null));
  }

  function render() {
    const details = W.slotDetails(idx, A.state, A.team);
    slotsEl.replaceChildren(...details.map(slotEl));
    const nLock = A.lockCards.size + A.lockSnaps.size;
    clearBtn.disabled = nLock === 0;
    backBtn.disabled = !A.rec;
    undoBtn.disabled = !A.prevTeam;
    info.textContent = nLock ? `鎖定 ${A.lockCards.size} 張卡、${A.lockSnaps.size} 張快照；「重新編隊」會保留它們。` : '';
  }

  // ---- 選擇器 ----
  function openPicker({ title, kinds, compute, label, onPick }) {
    const F = { q: '', type: '', band: '', ownedOnly: true };
    const listEl = h('div', { class: 'list', role: 'listbox' });
    const status = h('span', { class: 'note' });
    let release = () => {};
    const close = () => { bg.remove(); release(); };
    const fill = () => {
      status.textContent = '計算中…';
      setTimeout(() => {
        const items = compute(F);
        status.textContent = `${items.length} 項（分數差＝換上後與目前隊伍相比）`;
        listEl.replaceChildren(...items.map((it) => {
          const d = it.delta;
          const dEl = h('span', { class: 'd ' + (d == null ? '' : d > 0 ? 'pos' : d < 0 ? 'neg' : '') }, d == null ? '—' : d === 0 ? '±0' : (d > 0 ? '+' : '−') + fmt(Math.abs(d)));
          return h('button', { class: 'pick' + (it.current ? ' cur' : ''), disabled: !!it.conflict, onclick: () => { close(); onPick(it); } },
            label(it), h('span', { class: 'num' }, it.total != null ? fmt(it.total) : it.conflict), dEl);
        }));
      }, 10);
    };
    const typeSel = h('select', { 'aria-label': '屬性', onchange: (e) => { F.type = e.target.value; fill(); } }, h('option', { value: '' }, '全部屬性'), game.types.map((t) => h('option', { value: t.id }, t.name)));
    const bandSel = kinds.includes('band') ? h('select', { 'aria-label': '樂團', onchange: (e) => { F.band = e.target.value; fill(); } }, h('option', { value: '' }, '全部樂團'), game.bands.map((b) => h('option', { value: b.id }, b.name))) : null;
    const q = h('input', { type: 'search', placeholder: '搜尋', oninput: debounce((e) => { F.q = e.target.value; fill(); }, 150) });
    const bg = h('div', { class: 'modal-bg', onclick: (e) => { if (e.target === bg) close(); } },
      h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('h2', {}, title),
        h('div', { class: 'filters' }, q, typeSel, bandSel,
          h('label', { class: 'note' }, h('input', { type: 'checkbox', checked: true, onchange: (e) => { F.ownedOnly = e.target.checked; fill(); } }), ' 只看持有'),
          h('span', { class: 'spacer' }), h('button', { onclick: close }, '關閉')),
        status, listEl));
    document.body.append(bg);
    release = trapFocus(bg.firstChild, { onEscape: close });
    q.focus();
    fill();
  }
  function openCardPicker(slot) {
    if (!A.pc) return;
    openPicker({
      title: `第 ${slot + 1} 格：換卡${slot === A.team.leaderSlot ? '（隊長）' : ''}`,
      kinds: ['band'],
      compute: (F) => W.cardChoices(idx, A.state, A.team, slot, A.song(), A.pc, A.evalOpts(), F),
      label: (it) => {
        const c = idx.cards.get(it.cardId);
        return h('span', {}, h('span', { class: 'typedot', style: `--tc:${TYPE_VAR(c.type)}` }), h('b', {}, `${(idx.characters.get(c.characterId)?.name ?? '').replace(/^.*\/\s*/, '')}［${c.title}］`), ' ',
          h('small', {}, `${c.rarity}・${idx.bands.get(c.bandId)?.name ?? ''}${it.swapWith != null ? `・與第 ${it.swapWith + 1} 格交換` : ''}${it.current ? '・目前' : ''}`));
      },
      onPick: (it) => act.setTeam(W.applyCard(idx, A.team, slot, it.cardId), '已換卡'),
    });
  }
  function openSnapPicker(slot) {
    if (!A.pc) return;
    openPicker({
      title: `第 ${slot + 1} 格：換快照`,
      kinds: [],
      compute: (F) => W.snapChoices(idx, A.state, A.team, slot, A.song(), A.pc, A.evalOpts(), F),
      label: (it) => {
        if (it.snapId == null) return h('span', {}, h('b', {}, '不裝快照'));
        const s = idx.snaps.get(it.snapId);
        return h('span', {}, h('span', { class: 'typedot', style: `--tc:${TYPE_VAR(s.type)}` }), h('b', {}, s.title), ' ',
          h('small', {}, `${s.rarity}・${s.name}${it.swapWith != null ? `・與第 ${it.swapWith + 1} 格交換` : ''}${it.current ? '・目前' : ''}`));
      },
      onPick: (it) => act.setTeam(W.applySnap(A.team, slot, it.snapId), '已換快照'),
    });
  }
  return { el, render, setBusy(b) { el.classList.toggle('busy', b); reBtn.textContent = b ? '計算中…' : '重新編隊'; } };
}
