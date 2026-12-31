// 組隊工作台：左欄選歌 → 主區直接給推薦隊伍＋分數；可鎖卡／鎖快照、手動換、看分數分布、存隊建議；帳號資料在抽屜裡。
// 資料邏輯在 workbench-model.js／songtable-model.js（不碰 DOM、有測試），這裡只負責狀態與串接畫面模組。
import { buildWebImport, buildWelcome, hasAccount, local, convertGrowth } from './otonote-link.js?v=20261230-7';
import * as E from '../src/engine/index.js?v=20261230-7';
import { h, fmt, store, debounce, toast, nextFrame, switcher, keepFocus } from './ui-util.js?v=20261230-7';
import { chartData } from './chart-data.js?v=20261230-7';
import { loadCatalog, updateControl, showUpdateResult } from './catalog.js?v=20261230-7';
import { icon, cover, catalogArt } from './ui-music.js?v=20261230-7';
import * as W from './workbench-model.js?v=20261230-7';
import * as M from './songtable-model.js?v=20261230-7';
import { buildSongList } from './ui-songlist.js?v=20261230-7';
import { buildTeam } from './ui-team.js?v=20261230-7';
import { buildScore } from './ui-score.js?v=20261230-7';
import { buildSaved } from './ui-saved.js?v=20261230-7';
import { buildDrawer } from './ui-drawer.js?v=20261230-7';
import { buildAnalysis } from './ui-analysis.js?v=20261230-7';
import { buildTimeline } from './ui-timeline.js?v=20261230-7';
import { buildWhy } from './ui-why.js?v=20261230-7';
import { buildGrowth } from './ui-growth.js?v=20261230-7';
import * as X from './analysis-model.js?v=20261230-7';
import { buildEvent } from './ui-event.js?v=20261230-7';
import { buildGekisou } from './ui-gekisou.js?v=20261230-7';
import * as EM from './event-model.js?v=20261230-7';
import { buildCustomEvent, eventPolicy, customEventChoice } from '../src/engine/event-frontier.js?v=20261230-7';
import { EVENT_SEARCH_VERSION } from '../src/engine/event-table.js?v=20261230-7';

const PREFIX = 'ournotes-optimizer:';
const BUNDLE = PREFIX + 'bundle', HISTORY = PREFIX + 'account-backups';
const DIFF_LABEL = { easy: 'EASY', normal: 'NORMAL', hard: 'HARD', expert: 'EXPERT' };
const LIFE_OPTS = [[1000, '≥ 900'], [800, '700–899'], [600, '< 700']];
const root = document.getElementById('app');

export async function boot() {
  const [game, login] = await Promise.all([
    loadCatalog(),
    local ? import('./ui-otonote.js?v=20261230-7') : null,
  ]);
  Object.assign(catalogArt, game.catalogArt);
  showUpdateResult();
  let initial;
  try { initial = JSON.parse(store.get(BUNDLE)); } catch {}
  if (!local && !hasAccount(initial, game)) {
    root.replaceChildren(buildWelcome(async file => {
      const data = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
      const growth = ['ournotes-growth-snapshot', 'otonote-personal-growth'].includes(data?.format);
      const bundle = growth ? { state: await convertGrowth(data, game) } : data;
      if (!hasAccount(bundle, game)) throw Error('找不到可用的卡庫，請確認備份檔與遊戲版本。');
      start(game, null, bundle);
    }, icon('wave', 32), updateControl(game)));
    return;
  }
  start(game, login?.buildOtoNote, initial);
}

function normState(s) {
  const base = E.emptyState();
  if (!s || typeof s !== 'object') return base;
  return {
    version: 1,
    cards: s.cards && typeof s.cards === 'object' ? s.cards : {},
    snaps: s.snaps && typeof s.snaps === 'object' ? s.snaps : {},
    account: { bandItemLevels: { ...(s.account?.bandItemLevels || {}) }, characterRanks: { ...(s.account?.characterRanks || {}) }, tgwCardRank: Number(s.account?.tgwCardRank) || 0 },
    defaults: { cardsOwned: s.defaults?.cardsOwned ?? true, snapsOwned: s.defaults?.snapsOwned ?? true },
  };
}

function start(game, localLogin, initial) {
  for (const song of game.songs) song.title = M.songTitle(song);
  const idx = E.createIndex(game);
  const firstSong = game.songs.find((s) => s.charts?.expert) ?? game.songs[0];
  const A = {
    state: E.emptyState(), team: E.emptyTeam(), songId: firstSong.id, diff: 'expert',
    opts: { perfectRate: 1, life: 1000 }, lockCards: new Set(), lockSnaps: new Set(),
    pcCache: new Map(), pairs: { key: '', a: new Map() }, pc: null, loadErr: '', teamErr: '', rec: null, freeBest: null, cur: null, prevTeam: null,
    table: null, tableSource: 'file', fileTable: null, k: null, savedN: null,
    list: { q: '', band: '', sort: 'mean-desc' }, drawerOpen: false, target: null,
    // 活動模式：result＝目前這首（同條件）的活動編隊結果；cache 依條件存；curEval＝目前隊伍的活動報酬
    event: { on: false, objective: 'mix', pointLoss: 5, boost: 0, busy: false, result: null, err: '', table: null, curEval: null, status: EM.eventStatus(idx), cache: new Map(), pick: {}, more: {}, adv: false, challengeCost: 1600 },
  };
  A.song = () => idx.songs.get(A.songId);
  // 填了判定數時，其他區塊（分布、時間軸、推薦）用判定數換算的 PERFECT 率；分數卡另外用斷連擊模型（A.cur.jscore）
  A.evalOpts = () => ({ perfectRate: A.opts.judgements && A.pc ? W.perfectRateOf(A.pc.n, A.opts.judgements) : A.opts.perfectRate, lifeAtActivation: A.opts.life });

  // ---- 持久化 ----
  const validTeam = (t) => {
    const nt = E.emptyTeam();
    if (!t || !Array.isArray(t.slots)) return nt;
    const seen = new Set();
    for (let i = 0; i < 5; i++) {
      const s = t.slots[i] || {};
      if (idx.cards.has(s.cardId) && !seen.has(s.cardId)) { nt.slots[i].cardId = s.cardId; seen.add(s.cardId); }
      if (idx.snaps.has(s.snapId)) nt.slots[i].snapId = s.snapId;
    }
    return nt;
  };
  function applyBundle(b, source) {
    if (!b || typeof b !== 'object') throw new Error('不是有效的 JSON 物件');
    if (b.state !== undefined && (typeof b.state !== 'object' || b.state === null)) throw new Error('state 欄位格式錯誤');
    if (source !== 'initial' && !b.state && !b.team) throw new Error('找不到 state 或 team 欄位');
    if (b.state) A.state = normState(b.state);
    if (b.team) A.team = validTeam(b.team);
    if (idx.songs.has(b.song)) A.songId = b.song;
    if (E.DIFFICULTIES.includes(b.difficulty)) A.diff = b.difficulty;
    // 舊版復原紀錄沒有鎖定資料，不沿用後來那份帳號的鎖定。
    if (source === 'undo') { A.lockCards.clear(); A.lockSnaps.clear(); }
    const o = b.options;
    if (o && typeof o === 'object') {
      const pr = Number(o.perfectRate);
      if (pr >= 0.8 && pr <= 1) A.opts.perfectRate = pr;
      if ([1000, 800, 600].includes(Number(o.life))) A.opts.life = Number(o.life);
      if (Array.isArray(o.lockCards)) A.lockCards = new Set(o.lockCards.filter((x) => idx.cards.has(x)));
      else if (Array.isArray(o.locked)) A.lockCards = new Set(o.locked.filter((x) => idx.cards.has(x)));
      if (Array.isArray(o.lockSnaps)) A.lockSnaps = new Set(o.lockSnaps.filter((x) => idx.snaps.has(x)));
      if (Number.isInteger(o.k)) A.k = o.k;
      if (typeof o.eventMode === 'boolean') A.event.on = o.eventMode;
      if (EM.OBJECTIVES.some((x) => x.id === o.eventObjective)) A.event.objective = o.eventObjective;
      if (o.eventPointLoss === 'auto' || (Number.isInteger(o.eventPointLoss) && o.eventPointLoss >= 0 && o.eventPointLoss <= 100))
        A.event.pointLoss = o.eventPointLoss;
      if (EM.BOOSTS.includes(o.eventBoost)) A.event.boost = o.eventBoost;
    }
    // 載入另一份卡庫時，啟動參數和抽屜都要在儲存、編隊前排除未持有的鎖定。
    // 重新整理與復原則保留玩家自己鎖定試算的卡片。
    if (b.state && source === 'replace') {
      const ownsCard = id => E.resolveCard(idx, A.state, id).owned;
      const ownsSnap = id => E.resolveSnap(idx, A.state, id).owned;
      for (const id of A.lockCards) if (!ownsCard(id)) A.lockCards.delete(id);
      for (const id of A.lockSnaps) if (!ownsSnap(id)) A.lockSnaps.delete(id);
      if (!b.team) {
        // 啟動時會先存一次，譜面尚未載入也不能存回舊帳號的隊員。
        for (const slot of A.team.slots) {
          if (slot.cardId != null && !ownsCard(slot.cardId)) slot.cardId = null;
          if (slot.snapId != null && !ownsSnap(slot.snapId)) slot.snapId = null;
        }
      }
    }
  }
  const bundle = () => ({ accountReady: true, state: A.state, team: A.team, song: A.songId, difficulty: A.diff, options: { perfectRate: A.opts.perfectRate, life: A.opts.life, lockCards: [...A.lockCards], lockSnaps: [...A.lockSnaps], k: A.k, eventMode: A.event.on, eventObjective: A.event.objective, eventPointLoss: A.event.pointLoss, eventBoost: A.event.boost } });
  // 同時開兩個分頁時，舊分頁不能把另一個分頁剛匯入的帳號蓋回去。
  // ownAccount＝這個分頁最後讀到或寫入的帳號。儲存空間裡的帳號若不是它，也不是目前這份，就停止儲存並請使用者重新載入。
  const accountIn = (text) => { try { const s = JSON.parse(text)?.state; return s ? E.stateFingerprint(normState(s)) : null; } catch { return null; } };
  let ownAccount = accountIn(store.get(BUNDLE)), saveBlocked = false, saveFailed = false, ready = false;
  const conflict = h('div', { class: 'sync-status', role: 'alert', hidden: true },
    h('span', {}, '帳號已在另一個分頁更新。這個分頁已停止儲存，避免蓋掉新資料。要保留這裡的修改，請先到「帳號資料」匯出 JSON。'),
    h('button', { class: 'primary', onclick: () => location.reload() }, '重新載入'));
  let ownHistory = store.get(HISTORY);
  function blockSaving() {
    saveBlocked = true;
    conflict.hidden = false;
  }
  function foreignAccount(text) {
    const stored = accountIn(text);
    if (stored && stored !== ownAccount && stored !== E.stateFingerprint(A.state)) blockSaving();
  }
  function canSave() {
    if (saveBlocked) return false;
    // storage 事件可能還在排隊，別的分頁也可能先寫了復原紀錄、還沒寫入帳號。
    foreignAccount(store.get(BUNDLE));
    if (store.get(HISTORY) !== ownHistory) blockSaving();
    return !saveBlocked;
  }
  let saveT = 0;
  function saveNow() {
    clearTimeout(saveT);
    if (!canSave()) return false;
    const ok = store.set(BUNDLE, JSON.stringify(bundle()));
    if (ok) ownAccount = E.stateFingerprint(A.state);
    else if (!saveFailed) toast('瀏覽器儲存空間無法寫入，關閉分頁後修改會消失。請到「帳號資料」匯出 JSON。');
    saveFailed = !ok;
    return ok;
  }
  const save = () => { clearTimeout(saveT); saveT = setTimeout(saveNow, 150); };
  addEventListener('storage', (e) => { if (e.key === BUNDLE && e.newValue) foreignAccount(e.newValue); });
  addEventListener('pagehide', () => { if (ready) saveNow(); });

  // ---- 復原帳號：大量改動或匯入前留一份，存在這個瀏覽器，重新整理後仍可復原 ----
  let backups = [];
  try { const list = JSON.parse(ownHistory); if (Array.isArray(list)) backups = list.filter((x) => x?.state && x.label); } catch {}
  const accountCopy = () => JSON.parse(JSON.stringify({
    state: A.state, team: A.team, song: A.songId, difficulty: A.diff,
    options: { lockCards: [...A.lockCards], lockSnaps: [...A.lockSnaps] },
  }));
  // 空間不夠時只少存較舊的幾份。這個分頁裡仍可復原全部。
  function saveBackups() {
    if (!canSave()) return;
    for (let start = 0; start <= backups.length; start++) {
      const text = JSON.stringify(backups.slice(start));
      if (store.set(HISTORY, text)) { ownHistory = text; return; }
    }
  }
  let undoing = false;
  function remember(label, copy = accountCopy()) {
    backups = [...backups, { label, ...copy }].slice(-5);
    saveBackups();
    drawer.renderUndo();
  }
  let hadTeam = false;
  try {
    if (initial) { applyBundle(initial, 'initial'); hadTeam = A.team.slots.every((s) => s.cardId); }
  } catch (e) { /* 壞掉的存檔就忽略 */ }
  if (new URLSearchParams(location.search).get('mode') === 'event') A.event.on = true;
  if (!idx.songs.get(A.songId)?.charts?.[A.diff]) A.diff = 'expert';

  // ---- 動作 ----
  const act = {
    reoptimize: () => A.pc ? recommendNow('重新編隊') : loadAndRecommend(false),
    retryLoad: () => loadAndRecommend(false),
    backToRecommended() { if (A.rec?.team) setTeam(W.stabilizeOrder(A.rec.team, A.team), '已回到推薦隊伍'); },
    undoTeam() { if (A.prevTeam) { const p = A.prevTeam; setTeam(p, '已回到上一個隊伍'); } },
    setTeam: (t, msg) => setTeam(t, msg),
    applyTeam(t, msg) { setTeam(validTeam(t), msg); showTeam(); },
    toggleLockCard(id) { A.lockCards.has(id) ? A.lockCards.delete(id) : A.lockCards.add(id); team.render(); save(); },
    toggleLockSnap(id) { A.lockSnaps.has(id) ? A.lockSnaps.delete(id) : A.lockSnaps.add(id); team.render(); save(); },
    clearLocks() { A.lockCards.clear(); A.lockSnaps.clear(); team.render(); save(); toast('已清除鎖定'); },
    async openPlanSong(id,t) {
      A.diff = 'expert';
      await selectSong(id,{keepTeam:true});
      if (A.songId === id && A.pc) act.applyTeam(t,'已套用存隊');
    },
    setK(k) { A.k = k; A.savedN = null; saved.render(); songs.render(); renderSongHead(); save(); },
    filterSaved(n) { A.savedN = n; saved.render(); songs.render(); if (n != null) showSongs(); },
    stateChanged: debounce(() => { save(); afterStateEdit(); }, 250),
    loadMyAccount, loadFullPool, exportJson, importFile, remember,
    lastChange: () => backups.at(-1)?.label ?? null,
    async undoAccount() {
      const prev = backups.at(-1);
      if (!prev || undoing) return;
      undoing = true;
      try {
        await replaceState({ ...prev, accountReady: true }, '已復原「' + prev.label + '」之前的帳號', { restore: true });
        backups = backups.filter((x) => x !== prev);
        saveBackups();
      } catch (e) { toast('復原失敗：' + e.message); } finally { undoing = false; }
      drawer.renderUndo();
      ensureTable();
    },
    drawerClosed: () => ensureTable(),
    selectSong: (id) => selectSong(id),
    toggleEvent() { A.event.on = !A.event.on; renderTopbar(); if (A.event.on) { refreshEventCur(); if (A.event.adv && !showCachedEvent()) runEvent(); } eventPanel.render(); save(); },
    // 依目的顯示的那幾塊：pick＝每一塊現在看的是哪首歌（沒選就是第一名）；adv＝「進階」有沒有展開（展開才當場編隊）
    setEventPick(goal, id) { A.event.pick[goal] = id; eventPanel.render(); },
    setChallengeCost(n) { A.event.challengeCost = n; eventPanel.render(); },
    setEventMore(goal, on) { A.event.more[goal] = on; eventPanel.render(); },
    setEventAdv(open) { A.event.adv = open; renderTopbar(); if (open && !showCachedEvent()) runEvent(); eventPanel.render(); },
    setEventObjective(o) { A.event.objective = o; if (!showCachedEvent()) A.event.result = null; eventPanel.render(); save(); if (!A.event.result) runEvent(); },
    setEventPointLoss(n) {
      A.event.pointLoss = n;
      delete A.event.pick.mix;
      save();
      if (A.event.adv) {
        if (!showCachedEvent()) return runEvent();
      }
      eventPanel.render();
    },
    setEventBoost(n) { A.event.boost = n; eventPanel.render(); save(); },
    runEvent: () => runEvent(true),
  };
  const clone = (t) => JSON.parse(JSON.stringify(t));

  // ---- 畫面 ----
  const songs = buildSongList({ idx, game, A, onSelect(id) {
    if (songDialog.open) songDialog.close();
    window.scrollTo(0, 0);
    selectSong(id);
  }, onRebuild: () => rebuildTable(true), onCancelRebuild: () => rebuildCtl?.abort(), onClearSaved: () => act.filterSaved(null) });
  const team = buildTeam({ idx, game, A, act });
  // 分數分布直方圖 ↔ 技能時間軸：點直方圖的長條 → 時間軸顯示該區間的順序；時間軸換順序 → 直方圖標出目前順序
  let timeline = null;
  const score = buildScore({
    idx, A, onRetry: () => act.retryLoad(),
    onJudgements: (j) => { A.opts.judgements = j; renderTopbar(); refreshEstimate(); toast(j ? '已改用判定數計算' : '已回到 PERFECT 率'); },
    onBin: (lo, hi, last) => { timelineDetails.open = true; timeline.showBin(lo, hi, last); },
    onOrder: (order, i, n) => { timelineDetails.open = true; timeline.showOrder(order, `逐一檢視：由低到高第 ${i + 1}／${n} 種`); },
    currentOrderTotal: () => timeline?.currentTotal() ?? null,
    currentOrderKey: () => timeline?.currentKey() ?? null,
    getSorted: () => A.timeline?.orders.sorted ?? null,
    orderText: (order) => order.map((slot) => (A.timeline?.lanes[slot]?.name ?? '（空）').replace(/［.*$/, '')).join(' → '),
  });
  const saved = buildSaved({ idx, A, act, onRebuild: () => rebuildTable(true), onCancelRebuild: () => rebuildCtl?.abort() });
  const analysis = buildAnalysis({ idx, A });
  const drawerSummary = h('small', { class: 'note' });
  const drawer = buildDrawer({ idx, game, A, act, drawerSummary });
  timeline = buildTimeline({ A, onOrderChange: () => score.renderHist() });
  const why = buildWhy({ idx, A, act });
  const growth = buildGrowth({ idx, A, loadChart: (song, diff) => loadChart(song, diff) });
  const update = updateControl(game, () => {
    if (!saveNow()) throw Error(saveBlocked
      ? '另一個分頁已更新帳號，已停止重新載入。請先匯出這個分頁的 JSON。'
      : '目前卡庫無法存進瀏覽器，請先匯出 JSON 再更新。');
  });
  const eventPanel = buildEvent({ idx, A, act, loadChart, update });
  const stage = buildGekisou({ idx, A, renderTopbar, loadChart });
  function hidePlanner() {
    saved.el.hidden = true;
    workbench.hidden = false;
    planBtn.setAttribute('aria-pressed','false');
  }
  function showTeam() {
    hidePlanner();
    if (!stage.el.hidden) stage.close();
    if (A.event.on) act.toggleEvent();
    renderTopbar();
    tools.select(0);
    redrawReports();
    window.scrollTo(0, 0);
  }
  const normalBtn = h('button', { onclick: showTeam }, icon('team'), '一般組隊');
  const planBtn = h('button', {'aria-pressed':'false',onclick() {
    if (!stage.el.hidden) stage.close();
    if (A.event.on) act.toggleEvent();
    workbench.hidden = true;
    saved.el.hidden = false;
    saved.render();
    planBtn.setAttribute('aria-pressed','true');
    normalBtn.setAttribute('aria-pressed','false');
    window.scrollTo(0,0);
  }}, icon('list'), '存隊規劃');
  stage.button.addEventListener('click',hidePlanner);
  const eventBtn = h('button', { onclick() {
    hidePlanner();
    if (!stage.el.hidden) stage.close();
    if (!A.event.on) act.toggleEvent();
    window.scrollTo(0, 0);
  }, title: '活動 pt／活動獎章的編隊（本期活動依日期自動選）' }, icon('event'), '活動模式');
  stage.button.prepend(icon('bolt'));

  const diffsEl = h('div', { class: 'diffs', role: 'group', 'aria-label': '難度' });
  const prLabel = h('span', { class: 'num' });
  const prSlider = h('input', { type: 'range', min: 80, max: 100, step: 1, 'aria-label': 'PERFECT 率', oninput: (e) => { A.opts.perfectRate = Number(e.target.value) / 100; prLabel.textContent = e.target.value + '%'; optsChanged(); } });
  const lifeSel = h('select', { 'aria-label': '技能發動時的 LIFE', onchange: (e) => { A.opts.life = Number(e.target.value); optsChanged(); } }, LIFE_OPTS.map(([v, t]) => h('option', { value: v }, t)));
  const sync = localLogin ? localLogin(applyGrowth) : buildWebImport(importFile);
  sync.button.addEventListener('click', () => window.scrollTo(0, 0));
  const ownedSummary = h('small', { class: 'owned-summary' });
  function renderOwned() {
    const cards = game.cards.filter(c => E.resolveCard(idx, A.state, c.id).owned).length;
    const snaps = game.snaps.filter(c => E.resolveSnap(idx, A.state, c.id).owned).length;
    ownedSummary.textContent = cards + ' 張團員卡 · ' + snaps + ' 張快照 · T.G.W Rank ' + A.state.account.tgwCardRank;
    drawerSummary.textContent = ownedSummary.textContent;
  }
  const topbar = h('header', { class: 'topbar' },
    h('div', { class: 'brand', title: 'Our Notes 組隊工作台（非官方）' }, icon('wave', 30), h('b', {}, 'Our Notes')),
    h('nav', { class: 'modes', 'aria-label': '組隊模式' }, normalBtn, eventBtn, stage.button, planBtn),
    h('div', { class: 'account-actions' }, ownedSummary, sync.button,
      h('button', { onclick: () => drawer.open(), title: '持有的卡片、快照、帳號加成；匯入／匯出' }, icon('user', 16), '帳號資料')));
  const more = h('button', { class: 'edit-conditions', 'aria-expanded': 'false', 'aria-controls': 'conditions', onclick() {
    more.setAttribute('aria-expanded', String(more.getAttribute('aria-expanded') !== 'true'));
  } }, '演出設定');
  const conditions = h('div', { id: 'conditions', class: 'conditions' },
    h('div', { class: 'ctl' }, h('span', {}, 'PERFECT 率'), prSlider, prLabel),
    h('div', { class: 'ctl', title: '技能發動時的 LIFE' }, h('span', {}, 'LIFE'), lifeSel));
  const settings = h('div', { class: 'settings' }, diffsEl, more, conditions);
  const stageSettings = h('div', { class: 'stage-settings' });
  const songHead = h('div', { class: 'song-h' });
  const songDialog = h('dialog', { class: 'song-dialog', 'aria-label': '選歌' },
    h('button', { class: 'close-songs', 'aria-label': '關閉歌單', onclick: () => songDialog.close() }, icon('close')));
  const narrow = matchMedia('(max-width: 900px)');
  function showSongs() {
    if (narrow.matches && !songDialog.open && stage.el.hidden) {
      songDialog.append(songs.el);
      songDialog.showModal();
      songs.showSelected();
    }
  }
  const changeSong = h('button', { class: 'change-song', onclick: showSongs }, icon('list'), '選歌');
  const songBar = h('div', { class: 'song-bar' }, songHead, changeSong, settings);
  const disclosure = (label, content, redraw) => h('details', { class: 'report',
    ontoggle(e) { if (e.target.open) redraw?.(); } }, h('summary', {}, label), content);
  const timelineDetails = disclosure('技能時間軸', timeline.el, timeline.render);
  const reports = h('div', { class: 'reports' },
    disclosure('分數分布與達標機率', score.hist, score.renderHist), timelineDetails,
    disclosure('計算明細', analysis.el));
  const pages = [
    ['編隊結果', team.el, score.card, reports],
    ['隊伍比較', why.el],
    ['養成建議', growth.el],
  ].map(([label, ...nodes], i) => [label, h('div', { class: 'tool-panel', id: 'tool-' + i }, nodes)]);
  const tools = switcher('一般組隊功能', pages, 0, (i) => {
    if (i === 0) redrawReports();
  });
  function redrawReports() {
    if (timelineDetails.open) timeline.render();
    if (score.hist.closest('details').open) score.renderHist();
  }
  const general = h('div', { class: 'general' }, tools.nav, pages.map(([, panel]) => panel));
  const main = h('main', { class: 'main' }, songBar, eventPanel.el, general,
    h('footer', { class: 'note' }, 'Our Notes 組隊工作台 · 非官方粉絲工具，與 Bushiroad 及官方無關'));
  const workbench = h('div', { class: 'wb' }, songs.el, eventPanel.library, main);
  root.replaceChildren(topbar, conflict, sync.banner, saved.el, stageSettings, stage.el, workbench, songDialog);
  songDialog.addEventListener('close', () => workbench.prepend(songs.el));
  narrow.addEventListener('change', () => { if (songDialog.open) songDialog.close(); });

  document.addEventListener('keydown', (e) => {
    const tag = (e.target?.tagName || '').toLowerCase();
    if (e.key === '/' && saved.el.hidden && stage.el.hidden && !workbench.classList.contains('event-overview') && !['input', 'textarea', 'select'].includes(tag) && !A.drawerOpen && !document.querySelector('.modal-bg')) {
      e.preventDefault();
      showSongs();
      songs.focusSearch();
    }
  });

  function renderTopbar() {
    renderOwned();
    const host = stage.el.hidden ? songBar : stageSettings;
    if (settings.parentElement !== host) {
      host.append(settings);
      if (stage.el.hidden) requestAnimationFrame(redrawReports);
    }
    normalBtn.setAttribute('aria-pressed', String(saved.el.hidden && stage.el.hidden && !A.event.on));
    general.hidden = A.event.on;
    renderSongHead();
    workbench.classList.toggle('event-overview', A.event.on && !A.event.adv);
    const s = A.song();
    keepFocus(diffsEl, () => diffsEl.replaceChildren(...E.DIFFICULTIES.map((d) => {
      const c = s.charts[d];
      return h('button', { class: d === A.diff ? 'on' : '', 'data-focus': 'diff-' + d, 'aria-pressed': String(d === A.diff), disabled: !c || c.available === false, onclick: () => setDiff(d) }, DIFF_LABEL[d], h('small', {}, c ? `Lv.${c.displayLevel}` : '—'));
    })));
    prSlider.value = Math.round(A.opts.perfectRate * 100);
    prSlider.disabled = stage.el.hidden && !!A.opts.judgements;
    prLabel.textContent = prSlider.disabled ? '依判定數' : Math.round(A.opts.perfectRate * 100) + '%';
    lifeSel.value = String(A.opts.life);
    eventBtn.className = stage.el.hidden && A.event.on ? 'on' : '';
    eventBtn.setAttribute('aria-pressed', String(stage.el.hidden && A.event.on));
  }
  function renderSongHead(extra) {
    const s = A.song();
    const c = s.charts[A.diff];
    if (extra !== undefined) A.headExtra = extra;
    const plan = A.table && !A.event.on && !M.isStale(A.table,A.state) && A.diff==='expert'
      ? M.querySongs(A.table,{k:A.k}).find(r=>r.id===s.id)?.saved : null;
    songHead.replaceChildren(cover(s), h('div', {},
      h('h1', { class: 'title' }, s.title),
      h('div', { class: 'song-info' }, M.bandText(idx, s.bandIds), icon('note', 14), `${fmt(c?.notes)} 音符`, plan && `· 存隊 ${plan.n}`)));
  }

  // ---- 計算 ----
  async function loadChart(song = A.song(), diff = A.diff) {
    const key = song.id + ':' + diff;
    if (A.pcCache.has(key)) return A.pcCache.get(key);
    const pc = E.prepareChart(idx, await chartData(song.charts[diff]));
    A.pcCache.set(key, pc);
    return pc;
  }
  function evaluateNow() {
    stage.refresh();
    A.cur = null;
    A.timeline = null;
    A.why = null;
    if (A.pc && A.team.slots.some((s) => s.cardId)) {
      try {
        A.cur = W.evaluate(idx, A.state, A.team, A.song(), A.pc, A.evalOpts());
        A.judgeErr = null;
        if (A.opts.judgements) {
          const { maxCombo, ...j } = A.opts.judgements;
          try {
            A.cur.jscore = E.estimateWithJudgements(idx, A.state, A.team, A.pc, A.cur.power, { judgements: j, maxCombo: maxCombo ?? undefined, lifeAtActivation: A.opts.life });
          } catch (e) { A.cur.jscore = null; A.judgeErr = '判定數無法計算：' + e.message; }
        }
        A.timeline = X.timelineData(idx, A.state, A.team, A.pc, A.cur.power, A.evalOpts());
        A.why = X.whyThisTeam(idx, A.state, A.team, A.pc, A.cur, A.rec?.ranked ?? [], A.evalOpts(), A.timeline);
      } catch (e) { console.error(e); A.loadErr = '計算發生錯誤：' + e.message; }
    }
    refreshEventCur();
    eventPanel.render();
    timeline.render();
    score.render();
    why.render();
    growth.render();
    analysis.render();
  }
  // 「卡×快照」綜合力只跟帳號有關，換歌可以沿用；帳號一改就換新的一份。
  function pairTable() {
    const key = E.stateFingerprint(A.state);
    if (A.pairs.key !== key) A.pairs = { key, a: new Map() };
    return A.pairs.a;
  }
  const searchOpts = (pairCache = { a: pairTable() }) => ({ ...A.evalOpts(), pairCache });
  function computeFreeBest(rec, locks, opts = searchOpts()) {
    if (!locks.length && rec?.team) return W.evaluate(idx, A.state, rec.team, A.song(), A.pc, A.evalOpts()).score.total;
    const free = W.recommend(idx, A.state, A.song(), A.pc, opts);
    return free.team ? W.evaluate(idx, A.state, free.team, A.song(), A.pc, A.evalOpts()).score.total : null;
  }
  async function recommendNow(label, keepTeam = false) {
    if (!A.pc) return;
    const request = chartRequest;
    team.setBusy(true);
    A.teamErr = '';
    try {
      const locks = W.enginelocks(A.team, A.lockCards, A.lockSnaps);
      // q、sig 只能在同一首、同條件內共用：有鎖定時，鎖定與不鎖定兩次搜尋共用一份。
      const opts = searchOpts({ a: pairTable(), q: new Map(), sig: new Map() });
      const t0 = performance.now();
      let rec = !label && !A.opts.judgements && W.tableRecommendation(idx, A.state, A.song(), A.pc, A.table, A.diff, A.evalOpts(), locks);
      if (!rec) {
        await nextFrame();
        if (request !== chartRequest) return;
        rec = W.recommend(idx, A.state, A.song(), A.pc, opts, locks);
      }
      if (!rec.team) {
        const few = ownedCharacters() < 5;
        const reason = few || !locks.length ? '持有的角色少於 5 人，無法組隊。請到「帳號資料」確認持有的卡片。' : '鎖定的條件無法同時滿足，請減少鎖定。';
        if (few) A.rec = null;
        A.teamErr = reason;
        toast(reason);
        return;
      }
      A.rec = rec;
      if (!keepTeam) {
        const next = W.stabilizeOrder(rec.team, A.team);
        if (A.team.slots.some((x) => x.cardId) && JSON.stringify(next) !== JSON.stringify(A.team)) A.prevTeam = clone(A.team);
        A.team = next;
      }
      A.freeBest = computeFreeBest(rec, locks, opts);
      const ms = performance.now() - t0;
      renderSongHead(`${rec.proven ? '推薦隊伍在模型內已證明最佳' : '推薦隊伍未能證明最佳'}${locks.length ? `（含 ${locks.length} 項鎖定）` : ''}${rec.notes?.some((n) => n.includes('未持有')) ? '・鎖定的卡未持有，依設定或滿等養成計算' : ''}${ms > 1000 ? `・計算 ${(ms / 1000).toFixed(1)} 秒` : ''}`);
      if (label && !keepTeam) toast(`${label}完成`);
    } catch (e) {
      console.error(e);
      toast('編隊失敗：' + e.message);
    } finally {
      if (request === chartRequest) {
        team.setBusy(false);
        team.render();
        evaluateNow();
        save();
      }
    }
  }
  const ownedCharacters = () => E.ownedCharacterCount(idx, A.state);
  function setTeam(t, msg) {
    if (!t) { toast('同角色的另一張卡已在隊伍中，遊戲不允許'); return; }
    A.prevTeam = clone(A.team);
    A.team = t;
    const ids = new Set(t.slots.map((s) => s.cardId));
    const sids = new Set(t.slots.map((s) => s.snapId));
    for (const id of [...A.lockCards]) if (!ids.has(id)) A.lockCards.delete(id);
    for (const id of [...A.lockSnaps]) if (!sids.has(id)) A.lockSnaps.delete(id);
    team.render();
    evaluateNow();
    save();
    if (msg) toast(msg);
  }
  async function selectSong(id, opts = {}) {
    if (!idx.songs.has(id)) return;
    if (id !== A.songId) A.opts.judgements = null; // 判定數只對那一首的譜面有意義
    A.songId = id;
    const s = A.song();
    if (!s.charts[A.diff] || s.charts[A.diff].available === false) A.diff = s.charts.expert ? 'expert' : E.DIFFICULTIES.find((d) => s.charts[d]);
    await loadAndRecommend(opts.keepTeam);
  }
  async function setDiff(d) { A.diff = d; A.opts.judgements = null; await loadAndRecommend(false); }
  let chartRequest = 0;
  async function loadAndRecommend(keepTeam) {
    const request = ++chartRequest;
    team.setBusy(true);
    A.loadErr = '';
    A.pc = null;
    A.cur = null;
    A.rec = null;
    A.freeBest = null;
    // 舊歌的活動結果不可留在新歌名下面
    if (pendingKey) cancelEvent();
    Object.assign(A.event, { result: null, curEval: null, err: '' });
    if (A.event.on) eventPanel.render();
    score.resetTarget();
    renderTopbar();
    renderSongHead('');
    songs.render();
    score.render();
    try {
      const chart = await loadChart();
      if (request !== chartRequest) return;
      A.pc = chart;
    } catch (e) {
      if (request !== chartRequest) return;
      A.loadErr = '譜面載入失敗：' + e.message;
      A.timeline = A.why = null;
      team.setBusy(false);
      team.render();
      for (const panel of [score, eventPanel, timeline, why, growth, analysis]) panel.render();
      return;
    }
    await recommendNow(null, keepTeam);
    if (request !== chartRequest) return;
    if (A.event.on && A.event.adv && !showCachedEvent()) runEvent();
    eventPanel.render();
    save();
  }
  function refreshEstimate() {
    // 設定變動只重算目前隊伍，舊的推薦結果不可標成新條件的最佳隊。
    A.rec = null;
    A.headExtra = '';
    if (A.pc) {
      A.freeBest = computeFreeBest(null, ['force']);
      evaluateNow();
    }
    team.render();
  }
  const optsChanged = debounce(() => {
    save();
    if (!A.pc) return;
    refreshEstimate();
    if (stage.el.hidden && !A.event.on) toast('已重算目前隊伍的分數。按「重新編隊」可更新推薦。');
  }, 200);
  // 帳號改變而停下的重算不必通知，抽屜關閉後會自動重新開始。
  const stopRebuild = () => rebuildCtl?.abort(Object.assign(new Error('帳號已變更'), { name: 'AbortError', quiet: true }));
  function afterStateEdit() {
    stopRebuild();
    renderOwned();
    refreshEstimate();
    chooseTable();
    songs.render();
    saved.render();
  }

  // ---- 活動模式 ----
  function refreshEventCur() {
    A.event.status = EM.eventStatus(idx);
    A.event.curEval = null;
    const ev = A.event.status.event;
    if (A.event.on && A.event.adv && A.pc) showCachedEvent();
    if (!A.event.on || !ev || !A.pc || !A.team.slots.every((s) => s.cardId)) return;
    try { A.event.curEval = E.evaluateEventTeam(idx, A.state, A.team, A.song(), A.pc, ev, A.evalOpts()); } catch (e) { console.error(e); A.event.err = '活動報酬計算錯誤：' + e.message; }
  }
  // 分頁一直開著時，活動結束或下一期開始要自己換過去。檔期沒變就不重畫，免得打斷操作。
  function checkEventPeriod() {
    if (!A.event.on || document.hidden) return;
    const now = EM.eventStatus(idx), old = A.event.status;
    if (now.event?.id === old.event?.id && now.state === old.state) return;
    refreshEventCur();
    if (A.event.adv && !showCachedEvent()) runEvent();
    eventPanel.render();
    toast('活動檔期已改變，已換成目前的活動資料');
  }
  setInterval(checkEventPeriod, 60000);
  document.addEventListener('visibilitychange', checkEventPeriod);
  const eventInput = () => ({
    songId: A.songId, diff: A.diff, perfectRate: A.evalOpts().perfectRate, life: A.opts.life,
    locks: W.enginelocks(A.team, A.lockCards, A.lockSnaps),
    fingerprint: E.stateFingerprint(A.state), eventId: A.event.status.event?.id,
  });
  let eventWorker = null, eventJob = 0, pendingKey = null;
  function cancelEvent() {
    eventJob++;
    eventWorker?.terminate();
    eventWorker = null;
    pendingKey = null;
    A.event.busy = false;
  }
  function showCachedEvent(fresh = false) {
    const key = EM.cacheKey(eventInput());
    if (pendingKey && pendingKey !== key) cancelEvent();
    const hit = A.event.cache.get(key);
    A.event.result = null;
    if (!hit || !A.pc || A.pc.musicId !== A.songId) return false;
    const { objective, pointLoss, status } = A.event;
    const choice = customEventChoice(hit.policy, objective, pointLoss);
    const bonusKey = objective === 'mix' ? (pointLoss === 'auto' ? 'auto' : 'item') : objective;
    const scoreBest = hit.compare.scoreBest, bonusBest = hit.compare[bonusKey];
    // 僅為實際顯示的幾支隊計算詳細分布，切換回同一隊沿用已驗算的資料。
    function evaluation(t) {
      if (!t) return null;
      if (!hit.evaluations.has(t))
        hit.evaluations.set(t, E.evaluateEventTeam(idx, A.state, t, A.song(), A.pc, status.event, A.evalOpts()));
      return hit.evaluations.get(t);
    }
    A.event.err = '';
    A.event.result = {
      ...choice, objective, stats: hit.stats, cached: !fresh,
      compare: { scoreBest: { team: scoreBest }, bonusBest: { team: bonusBest } },
      evals: { best: evaluation(choice.team), scoreBest: evaluation(scoreBest), bonusBest: evaluation(bonusBest) },
      notes: ['依 120 種技能發動順序計算每場期望報酬。本曲兩項收益相同時，選平均分最高的隊伍。切換目標與百分比會沿用本曲的計算結果。'],
    };
    return true;
  }
  async function runEvent(force = false) {
    const ev = A.event.status.event;
    if (!A.event.on || !ev || !A.pc || A.pc.musicId !== A.songId) return;
    const input = eventInput(), key = EM.cacheKey(input);
    if (!force && showCachedEvent()) { eventPanel.render(); return; }
    // 目標或損失比例變動不影響搜尋。收到結果時套用最新選擇。
    if (pendingKey === key) { eventPanel.render(); return; }
    if (pendingKey) cancelEvent();
    const job = ++eventJob, start = performance.now();
    pendingKey = key;
    const song = A.song(), pc = A.pc;
    const opts = { perfectRate: input.perfectRate, lifeAtActivation: input.life, locks: input.locks };
    const knownFrontier = force ? null : EM.matchingFrontier(A.event.table, game.meta?.builtAt, EVENT_SEARCH_VERSION, input);
    A.event.busy = true;
    A.event.err = '';
    eventPanel.render();
    const fail = msg => {
      if (job !== eventJob) return;
      cancelEvent();
      A.event.err = '活動編隊失敗：' + msg;
      eventPanel.render();
    };
    const finish = result => {
      if (job !== eventJob) return;
      pendingKey = null;
      A.event.busy = false;
      if (key !== EM.cacheKey(eventInput())) { eventPanel.render(); return; }
      try {
        const { frontier, compare, stats } = result;
        A.event.cache.set(key, { policy: eventPolicy(frontier), compare, evaluations: new Map(),
          stats: { ...stats, elapsed: performance.now() - start } });
        showCachedEvent(true);
        eventPanel.render();
      } catch (e) {
        A.event.cache.delete(key);
        fail(e.message);
      }
    };
    try {
      const first = !eventWorker;
      eventWorker ??= new Worker(new URL('./event-worker.js?v=20261230-7', import.meta.url), { type: 'module' });
      eventWorker.onmessage = ({ data }) => {
        if (data.id !== job) return;
        if (data.error) fail(data.error);
        else finish(data.result);
      };
      eventWorker.onerror = e => { e.preventDefault?.(); fail(e.message || 'Worker 錯誤'); };
      eventWorker.postMessage({ game: first ? game : undefined, id: job, songId: song.id, diff: A.diff, eventId: ev.id, state: A.state,
        fingerprint: input.fingerprint, opts, knownFrontier });
    } catch {
      await nextFrame();
      if (job !== eventJob || key !== EM.cacheKey(eventInput())) {
        if (job === eventJob) cancelEvent();
        return;
      }
      try { finish(buildCustomEvent(idx, A.state, song, pc, ev, opts, knownFrontier)); }
      catch (err) { fail(err.message); }
    }
  }

  // ---- 總表 ----
  function chooseTable() {
    let cached = null;
    try { cached = JSON.parse(store.get(PREFIX + 'songtable') || 'null'); } catch (e) { cached = null; }
    const current = t => t?.songs?.length === game.songs.length &&
      (t.version ? t.version === game.meta.builtAt : Date.parse(t.generatedAt) >= Date.parse(game.meta.builtAt)) ? t : null;
    const p = M.pickTable(current(A.fileTable), current(cached), A.state);
    A.table = !local && p.table?.accountFingerprint !== E.stateFingerprint(A.state) ? null : p.table;
    A.tableSource = p.source;
    if (A.table) A.k = M.validK(A.table, A.k);
  }
  function browserSongTable(state, options) {
    const serial = () => M.rebuildSongTable(idx, state, s => loadChart(s, 'expert'), options);
    if (!globalThis.Worker) return serial();
    let worker;
    try { worker = new Worker(new URL('./songtable-worker.js?v=20261230-7', import.meta.url), { type: 'module' }); }
    catch { return serial(); }
    return new Promise((resolve,reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason), {once:true});
      worker.onerror = () => reject(Error('無法啟動歌曲總表計算，請重新載入。'));
      worker.onmessage = ({data}) => {
        if (data.error) reject(Error(data.error));
        else if (data.table) resolve(data.table);
        else options.onProgress(data.done,data.total,data.phase);
      };
      worker.postMessage({game,state});
    }).finally(() => worker.terminate());
  }
  let rebuildCtl = null;
  // 總表不存在或和目前帳號不符時，在背景重算。編輯帳號期間先不動，等抽屜關閉。
  function ensureTable() {
    if (A.drawerOpen || rebuildCtl || (A.table && !M.isStale(A.table, A.state))) return;
    rebuildTable();
  }
  function tableProgress(progress) {
    songs.renderFoot(progress);
    saved.renderProgress(progress);
  }
  async function rebuildTable(asked = false) {
    if (rebuildCtl) return;
    if (ownedCharacters() < 5) {
      if (asked) toast('持有的角色少於 5 人，無法計算總表。請到「帳號資料」確認持有的卡片。');
      return;
    }
    const source = A.state;
    const ctl = rebuildCtl = new AbortController();
    let last = 0, stopped = false;
    try {
      const t = await browserSongTable(source, {
        signal: rebuildCtl.signal,
        onProgress: (done, total, phase) => { const now = performance.now(); if (now - last > 80 || done === total) { last = now; tableProgress({ done, total, phase }); } },
      });
      if (A.state !== source) { stopped = true; return; }
      store.set(PREFIX + 'songtable', JSON.stringify(t)); // 存不下就只用這次
      A.table = t;
      A.tableSource = 'browser';
      A.k = M.validK(t, A.k);
      toast(`總表已重算：${t.songs.length} 首，${(t.stats.ms / 1000).toFixed(1)} 秒`);
    } catch (e) {
      stopped = !!ctl.signal.reason?.quiet;
      if (!stopped) toast(e.name === 'AbortError' ? '已取消重算' : '重算失敗：' + e.message);
    } finally {
      rebuildCtl = null;
      tableProgress(null);
      songs.render();
      saved.render();
      if (stopped) ensureTable();
    }
  }

  // ---- 帳號資料 ----
  async function replaceState(newBundle, msg, { label, copy, restore = false } = {}) {
    if (!local && newBundle?.state && !hasAccount(newBundle,game)) throw Error('找不到可用的卡庫，請確認備份檔與遊戲版本。');
    const before = label && newBundle?.state && ready ? copy ?? accountCopy() : null;
    const song = A.songId, diff = A.diff;
    applyBundle(newBundle, restore ? 'undo' : 'replace');
    if (before) remember(label, before);
    if (newBundle.state) stopRebuild();
    drawer.invalidate();
    chooseTable();
    renderTopbar();
    songs.render();
    saved.render();
    // 備份裡有完整隊伍就保留；只有卡庫的資料一律重新推薦。
    const keepTeam = !!newBundle.team && A.team.slots.every((s) => s.cardId);
    A.rec = null;
    if (A.songId !== song || A.diff !== diff || !A.pc) {
      A.opts.judgements = null; // 判定數只對原本那張譜面有意義
      await selectSong(A.songId, { keepTeam });
    } else {
      await recommendNow(null, keepTeam);
      if (A.event.on && A.event.adv && !showCachedEvent()) runEvent();
    }
    save();
    if (!A.loadErr && !A.teamErr) toast(msg);
  }
  async function loadMyAccount() {
    try {
      const res = await fetch('presets/my-account.json', { cache: 'no-store' });
      if (!res.ok) throw new Error('找不到 presets/my-account.json');
      const b = await res.json();
      await replaceState({ state: b.state }, `已載入我的帳號：${Object.keys(b.state?.cards ?? {}).length} 張卡、${Object.keys(b.state?.snaps ?? {}).length} 張快照`, { label: '載入我的帳號' });
      ensureTable();
    } catch (e) { toast('載入失敗：' + e.message); }
  }
  async function loadFullPool() { await replaceState({ state: E.emptyState(), accountReady:true }, '已改成全卡池、全部滿等，帳號加成歸零。可在「帳號資料」復原。', { label: '改成全卡池滿等' }); ensureTable(); }
  function exportJson() {
    const blob = new Blob([JSON.stringify(bundle(), null, 2)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: 'ournotes-account.json' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('已匯出 JSON');
  }
  async function applyGrowth({ state, songs: songTable, events }) {
    if (!state?.cards || !state.snaps || !state.account ||
        Object.keys(state.cards).some(id => !idx.cards.has(Number(id))) ||
        Object.keys(state.snaps).some(id => !idx.snaps.has(Number(id)))) {
      throw Error('養成資料與目前卡表不一致，請更新後重試。');
    }
    const fp = E.stateFingerprint(state), copy = accountCopy();
    const unchanged = fp === E.stateFingerprint(A.state);
    if ((songTable || events) && [songTable, events].some(t => t?.accountFingerprint !== fp || !t.songs?.length))
      throw Error('總表與帳號不一致，未更新。');
    cancelEvent();
    A.event.cache.clear();
    Object.assign(A.event, { busy: false, result: null, err: '', table: events || null, pick: {}, more: {} });
    A.lockCards.clear();
    A.lockSnaps.clear();
    A.team = E.emptyTeam();
    A.prevTeam = A.rec = A.savedN = null;
    if (songTable) {
      A.fileTable = songTable;
      store.set(PREFIX + 'songtable', JSON.stringify(songTable));
      store.set(PREFIX + 'otonote-events', JSON.stringify(events));
    }
    drawer.close();
    await replaceState({ state }, '已更新 ' + Object.keys(state.cards).length + ' 張團員卡、' +
      Object.keys(state.snaps).length + ' 張快照，T.G.W Rank ' + state.account.tgwCardRank,
      unchanged ? undefined : { label: '匯入 OtoNote', copy });
    ensureTable();
    return { unchanged };
  }
  /** 匯入檔案。回傳 { ok, message? }，讓匯入列可以把失敗原因留在畫面上。 */
  async function importFile(f) {
    try {
      const data = JSON.parse((await f.text()).replace(/^\uFEFF/, ''));
      if (['ournotes-growth-snapshot', 'otonote-personal-growth'].includes(data?.format)) await applyGrowth({ state: await convertGrowth(data, game) });
      else {
        await replaceState(data, '匯入成功', { label: '匯入 JSON' });
        ensureTable();
      }
      return { ok: true, message: A.teamErr || A.loadErr };
    } catch (err) {
      const message = err instanceof SyntaxError ? '這個檔案不是有效的 JSON，請重新選擇。' : err.message;
      toast('匯入失敗：' + message);
      return { ok: false, message };
    }
  }

  // ---- 啟動 ----
  (async () => {
    // ?load=my-account：載入專案裡的帳號資料一次（import-otonote.bat 用）。存好後拿掉參數，重新整理才不會蓋掉之後的修改。
    // 本機第一次開啟也載入同一份，否則會在沒有提示的情況下用「全卡池滿等」編隊。
    const asked = new URLSearchParams(location.search).get('load') === 'my-account';
    if (local && (asked || !initial)) {
      try {
        const res = await fetch('presets/my-account.json', { cache: 'no-store' });
        if (!res.ok) throw Error('找不到 presets/my-account.json');
        const b = await res.json();
        const before = initial && accountCopy();
        applyBundle({ state: b.state }, 'replace');
        hadTeam = false;
        ready = true;
        if (before && E.stateFingerprint(before.state) !== E.stateFingerprint(A.state)) remember('載入我的帳號', before);
        const saved = saveNow();
        if (saved && asked) {
          const url = new URL(location.href);
          url.searchParams.delete('load');
          window.history.replaceState(null, '', url);
        }
        if (saved && !asked) toast('已載入專案裡的帳號資料。可在「帳號資料」更換。');
      } catch (e) { toast('無法載入專案裡的帳號，' + (asked ? '沿用這個瀏覽器的資料。' : '先以全卡池滿等試算。')); }
    }
    ready = true;
    if (local) {
      [A.fileTable, A.event.table] = await Promise.all([
        M.fetchSongTable().catch(() => null), EM.fetchEventTable(),
      ]);
    }
    if (A.event.table?.version !== game.meta.builtAt) A.event.table = null;
    try {
      const cached = JSON.parse(store.get(PREFIX + 'otonote-events'));
      if (cached?.version === game.meta.builtAt && !EM.eventTableStale(cached, A.state, A.event.status.event)) A.event.table = cached;
    } catch {}
    chooseTable();
    saved.render();
    await selectSong(A.songId, { keepTeam: hadTeam });
    // 沒有總表、或總表是別份帳號算的，就在背景用目前的卡庫重算，歌單才不會列出別人的分數。
    ensureTable();
    sync.resume?.();
  })();
}
