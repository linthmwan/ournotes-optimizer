import * as E from '../src/engine/index.js?v=20261230-7';
import { h, fmt, hideTip, toast, trapFocus, store, keepFocus } from './ui-util.js?v=20261230-7';
import { cover, typeIcon } from './ui-music.js?v=20261230-7';
import { memberSlot, refocus as focusAgain, foldMemory } from './ui-member.js?v=20261230-7';
import { openTeamPicker } from './ui-picker.js?v=20261230-7';
import { arenaSlotDetails, rescoreArenaTeam, sameLineup, swapArenaMembers } from './arena-swap.js?v=20261230-7';
import * as R from './play-record-model.js?v=20261230-7';

// 由各排獨立處理指標，避免把角色拖進另一支隊伍。輕點仍開啟換卡清單。
// 手機的卡片幾乎佔滿整列，手指按在卡上要能捲動頁面，所以觸控只能拖編號或隊長標籤。
// hold(true/false)：按住期間不能重畫，否則拖到一半的卡會消失。
function enableMemberDrag(grid, swap, hold) {
  const slots = Array.from(grid.children);
  let drag, moved = false;
  grid.classList.add('reorderable');
  grid.addEventListener('dragstart', e => e.preventDefault());
  grid.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0) return;
    moved = false;
    const handle = e.target.closest(e.pointerType === 'mouse' ? '.cardbtn, .move-member, .lead-handle' : '.move-member, .lead-handle');
    if (!handle) return;
    hold(true);
    const source = handle.closest('.slot');
    drag = { id:e.pointerId, source, x:e.clientX, y:e.clientY, from:slots.indexOf(source) };
    handle.setPointerCapture(e.pointerId);
  });
  function target(e) {
    return slots.find(slot => {
      if (slot === drag.source) return false;
      const rect = slot.getBoundingClientRect();
      return e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
    });
  }
  grid.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!moved && Math.hypot(dx, dy) < 7) return;
    moved = true;
    hideTip();
    const to = target(e);
    for (const slot of slots) slot.classList.toggle('drop-member', slot === to);
    drag.source.classList.add('moving-member');
    drag.source.style.translate = dx + 'px ' + dy + 'px';
  });
  function finish(e) {
    if (drag?.id !== e.pointerId) return;
    const { source, from } = drag;
    const to = moved && e.type === 'pointerup' ? target(e) : null;
    drag = null;
    source.classList.remove('moving-member');
    source.style.translate = '';
    for (const slot of slots) slot.classList.remove('drop-member');
    hold(false);
    if (to) swap(from, slots.indexOf(to));
  }
  for (const name of ['pointerup','pointercancel','lostpointercapture']) grid.addEventListener(name, finish);
  grid.addEventListener('click', e => {
    if (moved && e.detail) { e.preventDefault(); e.stopPropagation(); }
  }, true);
}

// 瀏覽器停用儲存空間時，光是讀 localStorage 就會丟錯，所以留到模型的 try 裡才碰。
const browserStorage = { getItem: k => localStorage.getItem(k), setItem: (k, v) => localStorage.setItem(k, v) };
function downloadJson(name, text) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// 記錄這場：隊伍與預估已經在 draft 裡，這裡只收結算畫面的數字。欄位、檢查與比較都在 play-record-model.js。
// 點背景不關閉，避免手機上誤觸就丟掉填到一半的數字。
export function openRecordDialog(idx, draft, { storage = browserStorage, download = downloadJson, notify = toast, onClose } = {}) {
  const facts = R.recordFacts(idx, draft), inputs = new Map();
  const compare = h('div', { class: 'record-compare' }), problems = h('div', { class: 'record-problems', role: 'status' });
  const save = h('button', { class: 'primary', onclick: submit }, '下載 JSON');
  let release = () => {};
  function close() {
    bg.remove();
    release();
    onClose?.();
  }
  function update() {
    const record = R.applyInputs(draft, Object.fromEntries([...inputs].map(([id, input]) => [id, input.value])));
    // 數字欄裡瀏覽器看不懂的內容（例如打到一半的 1e）讀出來是空字串，不能當成沒填。
    const garbled = groups.flatMap(g => g.fields.filter(f => !f.type && inputs.get(f.id).validity?.badInput)
      .map(f => ({ level: 'error', text: g.legend + '的「' + f.label + '」不是有效的數字' })));
    const issues = [...garbled, ...R.validateActual(record)];
    compare.replaceChildren(...R.comparisonLines(R.compareRecord(record)).map(l => h('p', { class: l.level }, h('b', {}, l.label), '　' + l.text)));
    // 內容沒變就不重建，螢幕閱讀器才不會每打一個字就重念一次。
    if (problems.textContent !== issues.map(p => p.text).join('')) {
      problems.replaceChildren(...issues.map(p => h('p', { class: p.level === 'error' ? 'err' : 'warn-inline' }, p.text)));
    }
    save.disabled = issues.some(p => p.level === 'error');
    return record;
  }
  function submit() {
    const record = update();
    if (save.disabled) return;
    const { record: saved, stored } = R.saveRecord(storage, record);
    download(R.recordFileName(saved), R.serializeRecord(saved));
    close();
    notify(stored ? '已下載，並加入已記錄清單' : '已下載。瀏覽器儲存空間無法寫入，清單裡不會有這一場');
  }
  function field(f) {
    const id = 'play-record-' + f.id, number = !f.type;
    const input = h('input', { id, type: f.type ?? 'number', inputmode: number && 'numeric', min: number && (f.min ?? 0), max: f.max,
      step: number && 1, maxlength: f.maxlength, value: f.value, required: f.required, autocomplete: 'off', oninput: update });
    inputs.set(f.id, input);
    return h('div', { class: 'record-field' + (f.type === 'text' ? ' wide' : '') }, h('label', { for: id }, f.label), input);
  }
  const groups = R.actualFields(idx, draft);
  const fieldsets = groups.map(g => g.optional ?
    h('details', {}, h('summary', {}, g.legend + '（選填）'), h('fieldset', { 'aria-label': g.legend }, g.fields.map(field))) :
    h('fieldset', {}, h('legend', {}, g.legend), g.fields.map(field)));
  const bg = h('div', { class: 'modal-bg' },
    h('div', { class: 'modal record', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'play-record-title' },
      h('h2', { id: 'play-record-title' }, '記錄這場 ・ ' + facts.title),
      h('div', { class: 'record-body' },
        h('div', { class: 'note record-facts' }, [facts.stage, ...facts.members, ...facts.predicted].map(line => h('p', {}, line))),
        fieldsets,
        h('h3', {}, '實際 ÷ 模型'), compare, problems),
      h('div', { class: 'actions' }, save, h('button', { onclick: close }, '取消'))));
  document.body.append(bg);
  release = trapFocus(bg.firstChild, { onEscape: close });
  update();
  inputs.get('totalScore').focus();
  return { el: bg, inputs, save, close };
}

// 「已記錄 N 場」：這個瀏覽器存過的紀錄，可重新下載或刪除。刪除要在幾秒內按兩次，避免誤觸。
export function buildRecordList({ storage = browserStorage, download = downloadJson } = {}) {
  const el = h('details', { class: 'note record-list' });
  function refresh() {
    const rows = R.listRecords(storage);
    el.replaceChildren(h('summary', {}, '已記錄 ' + rows.length + ' 場'),
      h('p', {}, '按隊伍上的「記錄這場」填入結算畫面的數字。清單只存在這個瀏覽器，最多 ' + R.RECORDS_CAP + ' 場，下載的 JSON 才是正本。'),
      ...rows.map(r => {
        const remove = h('button', { onclick() {
          if (remove.textContent !== '確定刪除') {
            remove.textContent = '確定刪除';
            setTimeout(() => { remove.textContent = '刪除'; }, 4000);
            return;
          }
          R.removeRecord(storage, r);
          refresh();
          el.firstChild.focus();
        } }, '刪除');
        return h('div', { class: 'arena-row' }, h('span', {}, R.recordLabel(r)), h('span', { class: 'spacer' }),
          h('button', { onclick: () => download(R.recordFileName(r), R.serializeRecord(r)) }, '下載'), remove);
      }));
  }
  return { el, refresh };
}

const JUST_KEY = 'ournotes-optimizer:just-rate';
const JUST_RATES = [0, 5, 8, 10, 13, 16, 20, 25, 30, 40, 50, 60, 70, 80, 90, 100];
const PROGRESS_MS = 1000; // 全團比較途中多久更新一次進度和排行

export function buildGekisou({ idx, A, renderTopbar, loadChart }) {
  const el = h('main', { class: 'arena', hidden: true });
  const button = h('button', { 'aria-pressed': 'false', onclick: () => { if (el.hidden) toggle(true); } }, '激奏舞台');
  let bandId, songId, mission = 0, musicType = 0, rule, worker, lastKey, timer, stable;
  const savedJust = store.get(JUST_KEY);
  let just = JUST_RATES.find(n => String(n) === savedJust) ?? Math.round(E.DEFAULT_JUST_RATE * 100), pending = [], error = '', lastRanks;
  const ranks = [1, 1, 1], challengeRanks = [1, 1, 1];
  let useSongRules = false;
  const results = new Map();
  // 手動調整依歌曲、推薦目標分開保存，不送進全團比較的候選池。
  const edits = new Map();
  const locks = new Map();
  let expanded = false;
  // 畫面上這批結果的試算條件。記錄時照這份寫，不重讀上方的控制項。
  let shown;
  const fold = foldMemory();
  // 重畫時沿用同一個節點，展開狀態才不會被背景計算的進度更新收起來。
  const saved = buildRecordList();
  // 整頁重畫後原本的按鈕已經不在，把焦點交給同一排的新按鈕。正在重算、沒有隊伍卡時交給「已記錄」那一行。
  const refocus = (title, opener) =>
    (document.contains(opener) ? opener : el.querySelector('[data-record="' + title + '"]') ?? saved.el.firstChild).focus();
  function record(title, row, opener) {
    // 換難度後譜面載入失敗、或帳號剛改還在等候時，畫面仍是舊條件的結果。這時記下去會把新條件和舊預估寫在一起。
    if (conditionKey() !== lastKey) {
      refresh();
      toast('條件已變更，重新計算後再記錄');
      return refocus(title, opener);
    }
    const o = shown;
    const source = o.useSongRules ? 'song' :
      rule && o.musicType === rule.musicType && rule.missions.every(m => m === o.mission) ? 'schedule' : 'manual';
    openRecordDialog(idx, R.buildRecord(idx, A.state, { songId, difficulty: A.diff, bandId: o.bandId,
      musicType: o.useSongRules ? idx.songs.get(songId).musicType : o.musicType, source, row,
      settings: { perfectRate: o.perfectRate, lifeAtActivation: o.lifeAtActivation, justRate: o.justRate } }), {
      onClose() {
        saved.refresh();
        refocus(title, opener);
      },
    });
  }
  const songs = () => idx.game.songs.filter(s => s.bandIds.includes(bandId) && s.charts[A.diff]?.available &&
    (!s.releasedAt || E.gameTimeMs(s.releasedAt) <= Date.now()));
  function toggle(on) {
    hideTip();
    el.hidden = !on;
    window.scrollTo(0, 0);
    renderTopbar();
    button.className = on ? 'on' : '';
    button.setAttribute('aria-pressed', String(on));
    if (on) {
      saved.refresh();
      useSongRules = false;
      selectBand(A.song().bandIds[0] ?? 1, A.songId);
      timer = setInterval(() => {
        if (E.arenaRuleAt(idx, bandId)?.startAt !== rule?.startAt) selectBand(bandId, songId);
      }, 15000);
    } else {
      clearInterval(timer);
      holding = false;
      waiting = null;
      cancel();
    }
  }
  function selectBand(id, preferred) {
    bandId = id;
    const previous = rule;
    rule = E.arenaRuleAt(idx, id);
    // 沒有排程時保留手動選的屬性和挑戰，換團比較不用重選。排程剛出現或剛過期才重設。
    if (rule || previous) {
      mission = rule?.missions[0] ?? 0;
      musicType = rule?.musicType ?? 0;
    }
    songId = preferred;
    refresh();
  }
  function cancel() {
    worker?.terminate();
    worker = null;
    pending = [];
  }
  function conditions() {
    // 全團比較時由引擎逐曲讀取屬性與判定，不把目前這首的規則傳給所有歌曲。
    const rules = useSongRules ? { useSongRules } : { mission, musicType };
    return { bandId, ...rules, justRate: just / 100, perfectRate: A.opts.perfectRate, lifeAtActivation: A.opts.life };
  }
  const conditionKey = () => JSON.stringify([conditions(), A.diff, E.stateFingerprint(A.state)]);
  function refresh() {
    if (el.hidden) return;
    const list = songs();
    if (!list.some(s => s.id === songId)) songId = list[0]?.id;
    const opts = { ...conditions(), ranks: [...ranks], challengeRanks: [...challengeRanks] };
    const key = conditionKey();
    const rankKey = JSON.stringify([ranks, challengeRanks]);
    if (lastKey !== key || lastRanks !== rankKey) {
      cancel();
      results.clear();
      if (lastKey !== key) { edits.clear(); locks.clear(); }
      lastRanks = rankKey;
      stable = null;
      error = '';
      lastKey = key;
    }
    if ((useSongRules || (mission && musicType)) && songId && !results.has(songId) && !pending.includes(songId)) run([songId], opts);
    else render(opts);
  }
  function run(ids, opts) {
    cancel();
    error = '';
    pending = ids;
    const job = new Worker(new URL('./gekisou-worker.js?v=20261230-7', import.meta.url), { type: 'module' });
    worker = job;
    function fail(msg) {
      if (worker !== job) return;
      cancel();
      error = msg;
      render(opts);
    }
    job.onerror = e => fail(e.message || '背景編隊失敗');
    job.onmessage = ({ data }) => {
      if (worker !== job) return;
      if (data.error) return fail(data.error);
      if (data.stable || data.done) {
        stable = data.stable;
        for (const [id, best] of data.best ?? []) results.get(id).best = best;
        cancel();
      } else {
        results.set(data.id, data.result);
        pending = pending.filter(id => id !== data.id);
        // 比較途中只更新進度和排行，其餘控制項不重畫。目前這首算好或全部算完才整頁更新。
        if (pending.length && data.id !== songId) {
          progressTimer ||= setTimeout(() => { progressTimer = 0; if (worker === job && !holding) paintProgress(opts); }, PROGRESS_MS);
          return;
        }
      }
      render(opts);
    };
    const previous = ids.length + results.size === songs().length ? results : new Map();
    job.postMessage({ game: idx.game, state: A.state, diff: A.diff, ids, opts, previous });
    render(opts);
  }
  function choose(label, items, value, change, key, cls = '') {
    const input = h('select', { 'aria-label': label, 'data-focus': key, onchange: e => { change(Number(e.target.value)); refresh(); } },
      items.map(([id, text]) => h('option', { value: id }, text)));
    input.value = value;
    return h('label', { class: 'ctl' + cls }, label, input);
  }
  const chip = (name, active, key, onclick) => h('button', { class: 'chip' + (active ? ' on' : ''), 'data-focus': key, 'aria-pressed': String(active), onclick }, name);
  function rankControls(title, values, goal) {
    return h('div', { class: 'arena-row rank-controls', role:'group', 'aria-label':title + '假設名次' },
      h('b', {}, title), values.map((rank, i) => {
        const label = '第 ' + (i + 1) + ' 區';
        const field = choose(label, [1,2,3,4,5].map(v => [v, v + ' 名']), rank, v => { values[i] = v; }, 'rank-' + goal + '-' + i);
        field.querySelector('select').setAttribute('aria-label', title + ' ' + label);
        return field;
      }));
  }
  function editableCard(title, goal, text, opts) {
    const id = songId, result = results.get(id), key = id + '/' + goal;
    const recommended = result[goal];
    const edit = edits.get(key);
    if (edit?.row && edit.pc && recommended.score.ranks.some((n, i) => n !== edit.row.score.ranks[i])) {
      edit.row = rescoreArenaTeam(idx, A.state, idx.songs.get(id), edit.pc, opts, recommended, edit.row.team);
    }
    const row = edit?.row ?? recommended;
    if (!locks.has(key)) locks.set(key, { lockCards: new Set(), lockSnaps: new Set() });
    const { lockCards, lockSnaps } = locks.get(key);
    // 名次變動或全團比較後，推薦隊可能換人。只保留目前仍在隊上的鎖。
    for (const card of lockCards) if (!row.team.slots.some(s => s.cardId === card)) lockCards.delete(card);
    for (const snap of lockSnaps) if (!row.team.slots.some(s => s.snapId === snap)) lockSnaps.delete(snap);
    function flip(set, value) {
      if (!set.delete(value)) set.add(value);
      render(opts);
    }
    const restore = () => {
      edits.delete(key);
      locks.delete(key);
      refresh();
      focusAgain(el, 'expand');
    };
    // from：換完要把焦點交回哪一顆按鈕。拖曳沒有。
    async function updateTeam(team, from) {
      if (el.hidden || id !== songId || results.get(id) !== result || edits.get(key) !== edit) return;
      if (sameLineup(team, row.team)) return;
      if (sameLineup(team, result[goal].team)) { edits.delete(key); return refresh(); }
      const draft = { row: edit?.row, pc: edit?.pc, pending: true };
      edits.set(key, draft);
      try {
        const source = idx.songs.get(id);
        if (!draft.pc) {
          render(opts);
          draft.pc = await loadChart(source, A.diff);
        }
        if (edits.get(key) !== draft) return;
        draft.row = rescoreArenaTeam(idx, A.state, source, draft.pc, opts, result[goal], team);
      } catch (e) {
        draft.error = e.message || '無法重算這支隊伍';
      }
      draft.pending = false;
      if (edits.get(key) === draft && songId === id) {
        refresh();
        if (from) focusAgain(el, goal + '-' + from);
      }
    }
    function pick(kind, slot) {
      openTeamPicker({ idx, state: A.state, team: row.team, slot, kind, bandId, song: idx.songs.get(id),
        locked: kind === 'card' ? lockCards : lockSnaps, onPick: team => updateTeam(team, kind + '-' + slot) });
    }
    const swap = (from, to, focus) => updateTeam(swapArenaMembers(row.team, from, to), focus);
    const actions = edit?.pending ? {} : { focusKey: goal, onCard: i => pick('card', i), onSnap: i => pick('snap', i),
      swap, onLead: i => swap(i, row.team.leaderSlot, 'lead-' + i),
      manualLocks: true, lockCards, lockSnaps, toggleCard: v => flip(lockCards, v), toggleSnap: v => flip(lockSnaps, v) };
    const adjusted = edit?.row && !sameLineup(row.team, recommended.team);
    const description = adjusted ? h('div', { class: 'arena-row', role: 'status' },
      '手動調整 · 與推薦隊相比，總分 ' + difference(row.score.total, recommended.score.total),
      h('button', { 'data-focus': goal + '-restore', onclick: restore, 'aria-label': title + '回到推薦' }, '回到推薦')) : text;
    return teamCard(title, row, [
      description, edit?.pending && h('span', { role: 'status' }, ' 正在重算…'),
      !!(lockCards.size || lockSnaps.size) && h('button', { 'data-focus': goal + '-unlock', 'aria-label': title + '清除鎖定',
        onclick() { locks.delete(key); render(opts); focusAgain(el, 'expand'); } }, '清除鎖定'),
      edit?.error && h('div', { class: 'err', role: 'alert' }, edit.error),
    ], actions, adjusted ? recommended.score : null, edit?.pending);
  }
  function difference(value, base) {
    const d = Math.round(value) - Math.round(base);
    return d === 0 ? '±0' : (d > 0 ? '+' : '−') + fmt(Math.abs(d));
  }
  function teamCard(title, row, text, actions, reference, busy) {
    const { team, score } = row;
    const members = arenaSlotDetails(idx, A.state, team, A.opts.life, idx.songs.get(songId));
    const grid = h('div', { class: 'slots' + (expanded ? ' expanded' : '') }, members.map(d => memberSlot(idx, d, actions)));
    if (actions?.swap) enableMemberDrag(grid, actions.swap, hold);
    const guards = members.filter(d => d.snap?.guard);
    const metric = (label, value, cls = 'sub') => h('div', { class: 'ev-num ' + cls }, h('small', {}, label), h('b', {}, fmt(value)));
    return h('article', { class: 'ev-goal' },
      h('div', {class:'arena-summary'}, h('h3', {}, title), h('div', { class: 'note' }, text),
      h('div', { class: 'ev-nums' }, metric('預估總分（含 BONUS）', score.total, 'main'), metric('演出分', score.play), metric('名次 BONUS', score.bonus), metric('綜合力', row.power),
        // 重算中畫面還是上一支隊伍的分數，等算完才能記。
        h('button', { class: 'record-open', 'data-focus': 'record-' + title, 'data-record': title, 'aria-label': title + '：記錄這場', disabled: busy,
          onclick: e => record(title, row, e.currentTarget) }, '記錄這場')),
      h('div', {class:'arena-stats'}, score.points.map((v,i)=>h('div',{},
        h('small',{},'第 '+(i+1)+' 區 · 假設第 '+score.ranks[i]+' 名'),
        h('b',{},fmt(v)+' '+(score.missions[i]===2?'LUCK pt':E.MISSION_NAMES[score.missions[i]])),
        reference && h('small',{},'比推薦 '+difference(v, reference.points[i]), h('br')),
        h('small',{},'BONUS +'+fmt(score.sectionBonuses[i])))))),
      grid,
      score.missions.includes(1) && guards.length > 0 &&
        h('div', { class:'note' }, guards.map(d => d.snap.activeText).join('／'), '。分數假設全連，未估算失誤時保住連擊的收益。'),
      fold('detail-' + title, {}, h('summary',{},'技能與計分明細'),
        h('p',{},'演出 '+fmt(score.play)+' ＋ 激奏 BONUS '+fmt(score.bonus)+' ＝ '+fmt(score.total)),
        score.sectionScores.map((v,i)=>h('p',{class:'note'},'第 '+(i+1)+' 區　'+fmt(v)+' × '+score.rankPercents[i]+'%　+'+fmt(score.sectionBonuses[i]))),
        members.map(d=>{
          const c=idx.cards.get(d.cardId),sk=idx.skills.gekisou[c.gekisouSkillId];
          const skills=[score.missions.includes(sk?.missionType) && sk.name+' Lv.'+d.arenaSkill.level,
            ...(d.snap?.effects ?? [])].filter(Boolean);
          return h('p',{class:'note'},E.cardLabel(idx,c),' · ',d.snap?.title || '無快照',h('br'), skills.join(' · '));
        })),
      [...score.warnings, ...score.unsupported].map(w => h('div', { class: 'warn-inline' }, w)));
  }
  // 按住卡片時先不重畫，放開後再補上最後一次。
  let holding = false, waiting = null, progressTimer = 0;
  function hold(on) {
    holding = on;
    if (on) return;
    // 放開後瀏覽器才送出 click，等它處理完再重畫。
    setTimeout(() => { if (waiting && !holding) render(waiting); });
  }
  function render(opts) {
    if (holding) { waiting = opts; return; }
    waiting = null;
    clearTimeout(progressTimer);
    progressTimer = 0;
    const active = document.activeElement;
    keepFocus(el, () => draw(opts));
    // 已記錄清單沿用原節點，抽離再放回會丟掉焦點。
    if (active && active !== document.activeElement && saved.el.contains(active)) active.focus({ preventScroll: true });
  }
  const runBox = h('span'), ranking = h('div', { class: 'arena-row arena-ranking' });
  function paintProgress(opts) {
    keepFocus(el, () => {
      const list = songs(), remaining = list.filter(s => !results.has(s.id)).map(s => s.id);
      const ready = !!songId && (useSongRules || !!(mission && musicType));
      runBox.replaceChildren(worker
        ? h('button', { 'data-focus': 'run', onclick: () => { cancel(); render(opts); } }, pending.length ? '計算中，停止（剩 ' + pending.length + ' 首）' : '正在比較通用隊，停止')
        : h('button', { class: 'primary', 'data-focus': 'run', disabled: !ready || !!stable, onclick: () => run(remaining, opts) }, '比較全團樂曲（' + results.size + ' / ' + list.length + '）'));
      const sorted = [...results].sort((a, b) => b[1].best.score.total - a[1].best.score.total);
      ranking.replaceChildren(...(sorted.length > 1 ? sorted : []).map(([id, x]) =>
        chip(idx.songs.get(id).title + ' ' + fmt(x.best.score.total), songId === id, 'ranking-' + id, () => { songId = id; refresh(); })));
    });
  }
  function draw(opts) {
    hideTip();
    shown = opts;
    const list = songs();
    const song = idx.songs.get(songId);
    const missions = useSongRules ? song?.gekisouMissions ?? [] : Array(3).fill(mission);
    const sequence = useSongRules ? missions.map(m => E.MISSION_NAMES[m]).join(' → ') : E.MISSION_NAMES[mission] + ' × 3';
    const ready = !!song && (useSongRules || !!(mission && musicType));
    const r = results.get(songId);
    const missing = [!musicType && '舞台屬性', !mission && '挑戰（COMBO、JUST 或 LUCK）'].filter(Boolean);
    const touch = !!globalThis.matchMedia?.('(pointer: coarse)').matches;
    paintProgress(opts);
    const status = useSongRules ? '依歌曲屬性和三區判定試算' : rule ? '賽季 ' + rule.seasonId + '　' + (idx.types.get(rule.musicType)?.name ?? '無屬性') + ' ・ ' +
      E.MISSION_NAMES[rule.missions[0]] + ' × 3　至 ' + rule.endAt + '（台灣）' : '排程未涵蓋目前時間，請依遊戲畫面指定屬性和挑戰。';
    el.replaceChildren(...[
      h('section', { class: 'panel' },
        h('h2', {}, '激奏舞台 ‧ 同團編隊', h('span', { class: 'note' }, status), h('span', { class: 'spacer' }),
          h('button', { 'data-focus': 'close', onclick: () => toggle(false) }, '回工作台')),
        h('div', { class: 'arena-row' }, idx.game.bands.map(b => chip(b.name, b.id === bandId, 'band-' + b.id, () => selectBand(b.id)))),
        h('div', { class: 'arena-row' },
          choose('樂曲', list.map(s => [s.id, s.title + ' ・ Lv.' + s.charts[A.diff].displayLevel]), songId, id => { songId = id; }, 'song', ' arena-song'),
          useSongRules ? h('span', { class: 'ctl' }, '歌曲屬性 ', typeIcon(idx, song?.musicType), idx.types.get(song?.musicType)?.name ?? '—')
            : choose('舞台屬性', [[0, '請選擇'], ...idx.game.types.map(t => [t.id, t.name]), [99, '無屬性']], musicType, v => { musicType = v; }, 'type'),
          [1, 3, 2].map(m => chip(E.MISSION_NAMES[m], !useSongRules && mission === m, 'mission-' + m, () => { useSongRules = false; mission = m; refresh(); })),
          chip('這首歌的判定', useSongRules, 'song-rules', () => { useSongRules = !useSongRules; refresh(); }),
          useSongRules && h('span', { class:'note' }, sequence)),
        h('div', { class:'arena-ranks' }, rankControls('總分優先', ranks, 'best'), rankControls('挑戰優先', challengeRanks, 'challenge')),
        h('div', { class: 'arena-row' },
          missions.includes(3) && choose('未擴窗 JUST 率', JUST_RATES.map(n => [n, n + '%']), just, v => { just = v; store.set(JUST_KEY, String(v)); }, 'just'),
          h('span', { class: 'spacer' }), runBox),
        fold('conditions', { class: 'note' }, h('summary', {}, '編隊條件 · 假設全連'), '限同團五人，快照不限團。依上方難度、PERFECT 率和 LIFE 重新編隊。舞台獨立計算，不沿用自由演出的鎖定與斷連紀錄。'),
        saved.el, ranking),
      error && h('div', { class: 'err' }, error),
      !songId && h('div', { class: 'note' }, '這個樂團目前沒有可用的譜面。'),
      song && !ready && h('section', { class: 'panel arena-empty', role: 'status' }, '還沒選' + missing.join('和') + '。選好後會列出推薦隊伍。'),
      ready && h('section', { class: 'panel' },
        h('h2', {}, cover(idx.songs.get(songId)), idx.songs.get(songId).title + ' ・ ' + A.diff.toUpperCase() + ' Lv.' + idx.songs.get(songId).charts[A.diff].displayLevel +
          ' ・ ' + sequence, h('span', { class: 'warn-inline' }, '試算，未證明最佳')),
        fold('scoring', { class: 'note' }, h('summary', {}, '沒有對手資料，名次僅供試算。查看計分方式'),
          h('p', {}, '總分優先依上方假設名次，比較演出分與三區 BONUS 的合計。各區 BONUS 是該區演出分乘上名次倍率。'),
          h('p', {}, '挑戰優先把各區挑戰成績各加 1 後相乘，乘積較高者優先，平手才比總分。兩隊分別依各自的假設名次計算 BONUS。挑戰成績用來爭名次，不直接加進總分。'),
          [...new Set(missions)].map(m => h('p', {}, ({
          1: '先比區間最大激奏 COMBO。技能發動順序會讓三區合計上下浮動約一成，單一區間可到兩成。',
          2: '先比 LUCK pt。以 256 次抽樣估計 RUSH 和分數，尚無實打驗證。',
          3: '先比累計 JUST。未擴窗 JUST 率指沒有擴窗快照時，每顆音符打進 ±2ms 的機率。預設 13% 取自兩場實打（擴窗 +300% 後命中 41%），擴窗越大命中越高，但不會等比例增加。長押中間點不會打出 JUST。分數快照依本區預期 JUST 判定數逐顆累加，打出 JUST 的那顆自己也算一層。角色額外增加的挑戰次數不算快照層數。13% 就是從這兩場換算的，兩場總分與預估差 0.3% 和 4.1%，還沒有其他場次可以驗證。',
        })[m]))),
        r && h('div', { class: 'actions' },
          h('span', { class: 'note' }, touch
            ? '點卡換版本。按住編號或「隊長」標籤拖曳，角色連同快照換位。點王冠可設為隊長。鎖定只限制手動換卡。'
            : '滑過看技能，點卡換版本。拖曳角色連同快照換位，移到第 3 格或點王冠即可當隊長。鎖定只限制手動換卡。'),
          h('button', { 'data-focus': 'expand', 'aria-expanded': String(expanded), onclick() { expanded = !expanded; render(opts); } }, expanded ? '收合技能' : '技能詳情')),
        r ? h('div', { class: 'ev-goals' },
          editableCard('總分優先', 'best', '比同團一般計分隊打舞台多 ' + fmt(r.best.score.total - r.normal.score.total) + ' 分', opts),
          editableCard('挑戰優先', 'challenge', '優先提高三區的挑戰成績，平手才比總分。', opts),
          stable && teamCard('配對通用隊', stable.bySong.get(songId), '全團 ' + results.size + ' 首等權平均 ' + fmt(stable.sum / results.size) + ' 分，下方為本曲成績')) :
          h('div', { class: 'loading', role: 'status' }, pending.length ? '正在比較持有團員、隊長和快照…' : '尚未取得推薦隊伍。')),
    ].filter(Boolean));
  }
  return { button, el, refresh, close: () => toggle(false) };
}
