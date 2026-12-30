import * as E from '../src/engine/index.js?v=20261230-7';
import { h, debounce, switcher } from './ui-util.js?v=20261230-7';

// 持有資料編輯（帳號資料抽屜裡）。state 直接改在 A.state 上，改完呼叫 onChange。
export function buildHoldings({ idx, game, A, onChange, onBulk, holdWrap }) {
  let built = false;
  let q = '';
  let current = 0;
  const cardRows = new Map(); // id -> {tr, inputs}
  const snapRows = new Map();
  const accInputs = [];

  const setCard = (id, k, v) => { (A.state.cards[id] ??= {})[k] = v; };
  const setSnapF = (id, k, v) => { (A.state.snaps[id] ??= {})[k] = v; };

  function num(val, min, max, onSet, label) {
    const inp = h('input', { type: 'number', inputmode: 'numeric', 'aria-label': label, min, max, step: 1, value: val });
    inp.addEventListener('change', () => {
      let v = Math.round(Number(inp.value));
      if (!Number.isFinite(v)) v = min;
      v = Math.max(min, Math.min(Number(inp.max), v));
      inp.value = v;
      onSet(v);
    });
    return inp;
  }

  function refreshCardRow(id) {
    const r = cardRows.get(id); if (!r) return;
    const rc = E.resolveCard(idx, A.state, id);
    r.own.checked = rc.owned;
    r.lv.max = E.levelLimit(idx, rc.card, rc.awake); r.lv.value = rc.level;
    r.aw.value = rc.awake; r.rk.value = rc.rank; r.sk.value = rc.liveSkillLevel;
    r.gk.value = A.state.cards[id] && A.state.cards[id].gekisouSkillLevel == null ? '' : rc.gekisouSkillLevel;
  }
  function refreshSnapRow(id) {
    const r = snapRows.get(id); if (!r) return;
    const rs = E.resolveSnap(idx, A.state, id);
    r.own.checked = rs.owned;
    r.lv.max = E.snapLevelLimit(idx, rs.snap, rs.rank); r.lv.value = rs.level;
    r.rk.value = rs.rank;
  }

  function cardRow(c) {
    const rc = E.resolveCard(idx, A.state, c.id);
    const name = E.cardLabel(idx, c);
    const own = h('input', { type: 'checkbox', 'aria-label': '持有 ' + name, checked: rc.owned, onchange: (e) => { setCard(c.id, 'owned', e.target.checked); onChange(); } });
    const lv = num(rc.level, 1, E.levelLimit(idx, c, rc.awake), (v) => { setCard(c.id, 'level', v); onChange(); }, name + ' 等級');
    const aw = num(rc.awake, 1, E.maxAwake(), (v) => { setCard(c.id, 'awake', v); refreshCardRow(c.id); onChange(); }, name + ' 特訓');
    const rk = num(rc.rank, 1, E.maxRank(idx, c), (v) => { setCard(c.id, 'rank', v); onChange(); }, name + ' 覺醒');
    const sk = num(rc.liveSkillLevel, 1, 5, (v) => { setCard(c.id, 'liveSkillLevel', v); onChange(); }, name + ' Live 技能等級');
    const gk = num(rc.gekisouSkillLevel, 1, 5, (v) => { setCard(c.id, 'gekisouSkillLevel', v); onChange(); }, name + ' 激奏技能等級');
    gk.placeholder = '預設 5';
    if (A.state.cards[c.id] && A.state.cards[c.id].gekisouSkillLevel == null) gk.value = '';
    const tr = h('tr', {}, h('td', {}, own), h('td', { class: 'l' }, h('span', { class: 'rar ' + c.rarity }, c.rarity), ' ', E.cardLabel(idx, c)),
      h('td', {}, lv), h('td', {}, aw), h('td', {}, rk), h('td', {}, sk), h('td', {}, gk));
    tr.dataset.s = (E.cardLabel(idx, c) + c.rarity).toLowerCase();
    cardRows.set(c.id, { tr, own, lv, aw, rk, sk, gk });
    return tr;
  }
  function snapRow(s) {
    const rs = E.resolveSnap(idx, A.state, s.id);
    const name = E.snapLabel(idx, s);
    const own = h('input', { type: 'checkbox', 'aria-label': '持有 ' + name, checked: rs.owned, onchange: (e) => { setSnapF(s.id, 'owned', e.target.checked); onChange(); } });
    const lv = num(rs.level, 1, E.snapLevelLimit(idx, s, rs.rank), (v) => { setSnapF(s.id, 'level', v); onChange(); }, name + ' 等級');
    const rk = num(rs.rank, 1, E.maxSnapRank(idx, s), (v) => { setSnapF(s.id, 'rank', v); refreshSnapRow(s.id); onChange(); }, name + ' 突破');
    const tr = h('tr', {}, h('td', {}, own), h('td', { class: 'l' }, h('span', { class: 'rar ' + s.rarity }, s.rarity), ' ', E.snapLabel(idx, s)), h('td', {}, lv), h('td', {}, rk));
    tr.dataset.s = (E.snapLabel(idx, s) + s.rarity).toLowerCase();
    snapRows.set(s.id, { tr, own, lv, rk });
    return tr;
  }

  const BULK = { owned: '持有', none: '未持有', max: '滿等' };
  const bulkBtns = [];
  const shown = (rows) => [...rows].filter(([, r]) => r.tr.style.display !== 'none').map(([id]) => id);
  // 有搜尋字時只改列出來的項目，沒有搜尋才改全部。改之前先留一份可復原的帳號。
  function bulk(kind, mode) {
    const card = kind === 'card', rows = card ? cardRows : snapRows, items = card ? A.state.cards : A.state.snaps;
    const ids = q ? shown(rows) : null;
    if (ids && !ids.length) return;
    onBulk((card ? '團員卡' : '快照') + (ids ? ' ' + ids.length + ' 張' : '全部') + BULK[mode]);
    if (mode === 'max') {
      for (const id of ids ?? Object.keys(items)) {
        const o = items[id];
        if (o) { delete o.level; delete o.awake; delete o.rank; }
      }
    } else if (ids) for (const id of ids) (card ? setCard : setSnapF)(id, 'owned', mode === 'owned');
    else {
      A.state.defaults[card ? 'cardsOwned' : 'snapsOwned'] = mode === 'owned';
      for (const o of Object.values(items)) delete o.owned;
    }
    for (const id of rows.keys()) (card ? refreshCardRow : refreshSnapRow)(id);
    onChange();
  }
  const btns = (kind) => h('div', { class: 'actions', style: 'margin:4px 0' }, Object.keys(BULK).map((mode) => {
    const b = h('button', { onclick: () => bulk(kind, mode) });
    bulkBtns.push({ b, kind, mode });
    return b;
  }));
  function labelBulk() {
    for (const { b, kind, mode } of bulkBtns) {
      const n = q ? shown(kind === 'card' ? cardRows : snapRows).length : 0;
      b.textContent = q ? n + ' 張設為' + BULK[mode] : '全部' + BULK[mode];
      b.disabled = !!q && !n;
    }
  }

  function filterRows() {
    for (const m of [cardRows, snapRows]) for (const r of m.values()) r.tr.style.display = !q || r.tr.dataset.s.includes(q) ? '' : 'none';
    labelBulk();
  }

  function accountSection() {
    const acc = A.state.account;
    const kids = [h('h2', {}, '帳號加成'), h('div', { class: 'note' }, '預設：樂團道具 0 級、角色等級 1、T.G.W CARD 0（無加成）。')];
    for (const b of game.bands) {
      kids.push(h('h3', {}, b.name));
      const g = h('div', { class: 'grid2' });
      for (const it of game.account.bandItems.filter((x) => x.bandId === b.id)) {
        const inp = num(acc.bandItemLevels[it.id] ?? 0, 0, it.maxLevel, (v) => { acc.bandItemLevels[it.id] = v; onChange(); });
        accInputs.push({ inp, get: () => acc.bandItemLevels[it.id] ?? 0 });
        g.append(h('label', {}, h('span', {}, `${it.name}（0–${it.maxLevel}）`), inp));
      }
      kids.push(g);
    }
    kids.push(h('h3', {}, `角色等級（1–${game.account.characterRankMax}）`));
    const g = h('div', { class: 'grid2' });
    for (const ch of game.characters) {
      const inp = num(acc.characterRanks[ch.id] ?? 1, 1, game.account.characterRankMax, (v) => { acc.characterRanks[ch.id] = v; onChange(); });
      accInputs.push({ inp, get: () => acc.characterRanks[ch.id] ?? 1 });
      g.append(h('label', {}, h('span', {}, ch.name), inp));
    }
    kids.push(g);
    const tg = num(acc.tgwCardRank ?? 0, 0, game.account.tgwCardRankMax, (v) => { acc.tgwCardRank = v; onChange(); }, 'T.G.W CARD 等級');
    accInputs.push({ inp: tg, get: () => acc.tgwCardRank ?? 0 });
    kids.push(h('h3', {}, `T.G.W CARD 等級（0–${game.account.tgwCardRankMax}）`), tg);
    return h('div', { class: 'panel' }, kids);
  }

  function build() {
    cardRows.clear(); snapRows.clear(); accInputs.length = bulkBtns.length = 0;
    const th = (...t) => h('thead', {}, h('tr', {}, t.map((x, i) => h('th', { class: i === 1 ? 'l' : '' }, x))));
    const searchIn = h('input', { type: 'search', placeholder: '搜尋團員卡或快照', 'aria-label': '搜尋團員卡或快照', value: q, oninput: debounce((e) => {
      q = e.target.value.trim().toLowerCase(); filterRows();
    }, 150) });
    const filter = h('div', { class: 'filters', hidden: current === 2 }, searchIn,
      h('span', { class: 'note' }, '只有勾選「持有」的卡片和快照會加入編隊。'));
    const cards = h('div', { class: 'panel' }, btns('card'),
      h('details', { class: 'note' }, h('summary', {}, '特訓和覺醒怎麼填？'), '特訓會改變等級上限。覺醒階等於隊長技能等級，紫星為 5，金星請依隊長技能等級填 2 到 4。'),
      h('div', { class: 'tbl' }, h('table', {}, th('持有', '卡片', '等級', '特訓', '覺醒（星）', 'Live 技能 Lv', '激奏技能 Lv'), h('tbody', {}, game.cards.map(cardRow)))));
    const snaps = h('div', { class: 'panel' }, btns('snap'),
      h('div', { class: 'tbl' }, h('table', {}, th('持有', '快照', '等級', '突破'), h('tbody', {}, game.snaps.map(snapRow)))));
    const account = accountSection();
    const tabs = switcher('帳號設定', [[`團員卡 (${game.cards.length})`, cards], [`快照 (${game.snaps.length})`, snaps], ['帳號加成', account]],
      current, i => { current = i; filter.hidden = i === 2; });
    holdWrap.replaceChildren(h('div', { class: 'hold' }, tabs.nav, filter, cards, snaps, account));
    built = true;
    filterRows();
  }

  return {
    render() {
      if (!built) build();
      else { for (const id of cardRows.keys()) refreshCardRow(id); for (const id of snapRows.keys()) refreshSnapRow(id); for (const a of accInputs) a.inp.value = a.get(); }
    },
    invalidate() { built = false; if (A.drawerOpen) build(); },
  };
}
