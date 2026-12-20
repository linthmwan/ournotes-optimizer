// 組隊工作台：左欄選歌 → 主區直接給推薦隊伍＋分數；可鎖卡／鎖快照、手動換、看分數分布、存隊建議；帳號資料在抽屜裡。
// 資料邏輯在 workbench-model.js／songtable-model.js（不碰 DOM、有測試），這裡只負責狀態與串接畫面模組。
import { buildWebImport, local, convertGrowth } from './otonote-link.js';
import * as E from '../src/engine/index.js';
import { h, fmt, store, debounce, toast, nextFrame } from './ui-util.js';
import * as W from './workbench-model.js';
import * as M from './songtable-model.js';
import { buildSongList } from './ui-songlist.js';
import { buildTeam } from './ui-team.js';
import { buildScore } from './ui-score.js';
import { buildSaved } from './ui-saved.js';
import { buildDrawer } from './ui-drawer.js';
import { buildAnalysis } from './ui-analysis.js';
import { buildTimeline } from './ui-timeline.js';
import { buildWhy } from './ui-why.js';
import { buildGrowth } from './ui-growth.js';
import * as X from './analysis-model.js';
import { buildEvent } from './ui-event.js';
import * as EM from './event-model.js';

const PREFIX = 'ournotes-optimizer:';
const DIFF_LABEL = { easy: 'EASY', normal: 'NORMAL', hard: 'HARD', expert: 'EXPERT' };
const LIFE_OPTS = [[1000, '≥ 900（預設）'], [800, '700–899'], [600, '< 700']];
const root = document.getElementById('app');

async function boot() {
  let game;
  try {
    game = await (await fetch('data/game.json')).json();
  } catch (e) {
    root.replaceChildren(h('div', { class: 'err', style: 'margin:14px' }, '無法載入遊戲資料，請重新整理網頁。'));
    return;
  }
  const localLogin = local ? (await import('./ui-otonote.js')).buildOtoNote : null;
  start(game, localLogin);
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

function start(game, localLogin) {
  const idx = E.createIndex(game);
  const firstSong = game.songs.find((s) => s.charts?.expert) ?? game.songs[0];
  const A = {
    state: E.emptyState(), team: E.emptyTeam(), songId: firstSong.id, diff: 'expert',
    opts: { perfectRate: 1, life: 1000 }, lockCards: new Set(), lockSnaps: new Set(),
    pcCache: new Map(), pc: null, loadErr: '', rec: null, freeBest: null, cur: null, prevTeam: null,
    table: null, tableSource: 'file', fileTable: null, k: null, savedN: null,
    list: { q: '', band: '', sort: 'mean-desc' }, drawerOpen: false, target: null,
    // 活動模式：result＝目前這首（同條件）的活動編隊結果；cache 依條件存；curEval＝目前隊伍的活動報酬
    event: { on: false, objective: 'mix', mixWeight: 0.5, boost: 0, busy: false, result: null, err: '', table: null, curEval: null, status: EM.eventStatus(idx), cache: new Map(), pick: {}, more: {}, adv: false, challengeCost: 1600 },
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
  function applyBundle(b, strict) {
    if (!b || typeof b !== 'object') throw new Error('不是有效的 JSON 物件');
    if (b.state !== undefined && (typeof b.state !== 'object' || b.state === null)) throw new Error('state 欄位格式錯誤');
    if (strict && !b.state && !b.team) throw new Error('找不到 state 或 team 欄位');
    if (b.state) A.state = normState(b.state);
    if (b.team) A.team = validTeam(b.team);
    if (idx.songs.has(b.song)) A.songId = b.song;
    if (E.DIFFICULTIES.includes(b.difficulty)) A.diff = b.difficulty;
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
      if (EM.BOOSTS.includes(o.eventBoost)) A.event.boost = o.eventBoost;
    }
  }
  const bundle = () => ({ state: A.state, team: A.team, song: A.songId, difficulty: A.diff, options: { perfectRate: A.opts.perfectRate, life: A.opts.life, lockCards: [...A.lockCards], lockSnaps: [...A.lockSnaps], k: A.k, eventMode: A.event.on, eventObjective: A.event.objective, eventBoost: A.event.boost } });
  let saveT = 0;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => store.set(PREFIX + 'bundle', JSON.stringify(bundle())), 150); };
  let hadTeam = false;
  try {
    const raw = store.get(PREFIX + 'bundle');
    if (raw) { applyBundle(JSON.parse(raw), false); hadTeam = A.team.slots.every((s) => s.cardId); }
  } catch (e) { /* 壞掉的存檔就忽略 */ }
  if (!idx.songs.get(A.songId)?.charts?.[A.diff]) A.diff = 'expert';

  // ---- 動作 ----
  const act = {
    reoptimize: () => recommendNow('重新編隊'),
    backToRecommended() { if (A.rec?.team) setTeam(W.stabilizeOrder(A.rec.team, A.team), '已回到推薦隊伍'); },
    undoTeam() { if (A.prevTeam) { const p = A.prevTeam; setTeam(p, '已回到上一個隊伍'); } },
    setTeam: (t, msg) => setTeam(t, msg),
    applyTeam: (t, msg) => setTeam(validTeam(t), msg),
    toggleLockCard(id) { A.lockCards.has(id) ? A.lockCards.delete(id) : A.lockCards.add(id); team.render(); save(); },
    toggleLockSnap(id) { A.lockSnaps.has(id) ? A.lockSnaps.delete(id) : A.lockSnaps.add(id); team.render(); save(); },
    clearLocks() { A.lockCards.clear(); A.lockSnaps.clear(); team.render(); save(); toast('已清除鎖定'); },
    setK(k) { A.k = k; A.savedN = null; saved.render(); songs.render(); save(); },
    filterSaved(n) { A.savedN = n; saved.render(); songs.render(); },
    stateChanged: debounce(() => { save(); afterStateEdit(); }, 250),
    loadMyAccount, loadFullPool, exportJson, importFile,
    selectSong: (id) => selectSong(id),
    toggleEvent() { A.event.on = !A.event.on; renderTopbar(); if (A.event.on) { refreshEventCur(); if (A.event.adv && !showCachedEvent()) runEvent(); } eventPanel.render(); save(); },
    // 依目的顯示的那幾塊：pick＝每一塊現在看的是哪首歌（沒選就是第一名）；adv＝「進階」有沒有展開（展開才當場編隊）
    setEventPick(goal, id) { A.event.pick[goal] = id; eventPanel.render(); },
    setChallengeCost(n) { A.event.challengeCost = n; eventPanel.render(); },
    setEventMore(goal, on) { A.event.more[goal] = on; eventPanel.render(); },
    setEventAdv(open) { A.event.adv = open; if (open && !showCachedEvent()) runEvent(); eventPanel.render(); },
    async applyEventPick(songId, t, msg) { if (songId !== A.songId) await selectSong(songId, { keepTeam: true }); setTeam(validTeam(t), msg); },
    setEventObjective(o) { A.event.objective = o; if (!showCachedEvent()) A.event.result = null; eventPanel.render(); save(); if (!A.event.result) runEvent(); },
    setEventBoost(n) { A.event.boost = n; eventPanel.render(); save(); },
    runEvent: () => runEvent(),
  };
  const clone = (t) => JSON.parse(JSON.stringify(t));

  // ---- 畫面 ----
  const songs = buildSongList({ idx, game, A, onSelect: (id) => selectSong(id), onRebuild: rebuildTable, onCancelRebuild: () => rebuildCtl?.abort(), onClearSaved: () => act.filterSaved(null) });
  const team = buildTeam({ idx, game, A, act });
  // 分數分布直方圖 ↔ 技能時間軸：點直方圖的長條 → 時間軸顯示該區間的順序；時間軸換順序 → 直方圖標出目前順序
  let timeline = null;
  const score = buildScore({
    idx, A,
    onJudgements: (j) => { A.opts.judgements = j; renderTopbar(); renderSongHead(); if (A.pc) A.freeBest = computeFreeBest(null, ['force']); evaluateNow(); toast(j ? '已改用判定數計算' : '已回到 PERFECT 率'); },
    onBin: (lo, hi, last) => timeline?.showBin(lo, hi, last),
    onOrder: (order, i, n) => timeline?.showOrder(order, `逐一檢視：由低到高第 ${i + 1}／${n} 種`),
    currentOrderTotal: () => timeline?.currentTotal() ?? null,
    currentOrderKey: () => timeline?.currentKey() ?? null,
    getSorted: () => A.timeline?.orders.sorted ?? null,
    orderText: (order) => order.map((slot) => (A.timeline?.lanes[slot]?.name ?? '（空）').replace(/［.*$/, '')).join(' → '),
  });
  const saved = buildSaved({ idx, A, act });
  const analysis = buildAnalysis({ idx, A });
  const drawer = buildDrawer({ idx, game, A, act });
  timeline = buildTimeline({ A, onOrderChange: () => score.renderHist() });
  const why = buildWhy({ idx, A, act });
  const growth = buildGrowth({ idx, A, loadChart: (song, diff) => loadChart(song, diff) });
  const eventPanel = buildEvent({ idx, A, act });
  const eventBtn = h('button', { onclick: () => act.toggleEvent(), title: '活動 pt／活動獎章的編隊（本期活動依日期自動選）' }, '活動模式');

  const diffsEl = h('div', { class: 'diffs', role: 'group', 'aria-label': '難度' });
  const prLabel = h('span', { class: 'num' });
  const prSlider = h('input', { type: 'range', min: 80, max: 100, step: 1, 'aria-label': 'PERFECT 率', oninput: (e) => { A.opts.perfectRate = Number(e.target.value) / 100; prLabel.textContent = e.target.value + '%'; optsChanged(); } });
  const lifeSel = h('select', { 'aria-label': '技能發動時的 LIFE', onchange: (e) => { A.opts.life = Number(e.target.value); optsChanged(); } }, LIFE_OPTS.map(([v, t]) => h('option', { value: v }, t)));
  const sync = localLogin ? localLogin(applyGrowth) : buildWebImport(importFile);
  const ownedSummary = h('small', { class: 'owned-summary' });
  function renderOwned() {
    const cards = game.cards.filter(c => E.resolveCard(idx, A.state, c.id).owned).length;
    const snaps = game.snaps.filter(c => E.resolveSnap(idx, A.state, c.id).owned).length;
    ownedSummary.textContent = cards + ' 張團員卡 · ' + snaps + ' 張快照 · T.G.W Rank ' + A.state.account.tgwCardRank;
  }
  const topbar = h('header', { class: 'topbar' },
    h('div', { class: 'brand' }, h('b', {}, 'Our Notes 組隊工作台'), ownedSummary, h('small', {}, '非官方粉絲工具，與 Bushiroad 及官方無關')),
    h('div', { class: 'ctl' }, h('span', {}, '難度'), diffsEl),
    h('div', { class: 'ctl' }, h('span', {}, 'PERFECT 率'), prSlider, prLabel),
    h('div', { class: 'ctl' }, h('span', {}, '技能發動時 LIFE'), lifeSel),
    h('span', { class: 'spacer' }),
    eventBtn, sync.button,
    h('button', { onclick: () => drawer.open(), title: '持有的卡片、快照、帳號加成；匯入／匯出' }, '帳號資料'));
  const songHead = h('div', { class: 'song-h' });
  const main = h('main', { class: 'main' }, songHead, eventPanel.el, score.card, team.el, h('div', { class: 'top-grid' }, score.hist, why.el), timeline.el, growth.el, saved.el, analysis.el);
  root.replaceChildren(topbar, sync.banner, h('div', { class: 'wb' }, songs.el, main));

  document.addEventListener('keydown', (e) => {
    const tag = (e.target?.tagName || '').toLowerCase();
    if (e.key === '/' && !['input', 'textarea', 'select'].includes(tag) && !A.drawerOpen && !document.querySelector('.modal-bg')) { e.preventDefault(); songs.focusSearch(); }
  });

  function renderTopbar() {
    renderOwned();
    const s = A.song();
    diffsEl.replaceChildren(...E.DIFFICULTIES.map((d) => {
      const c = s.charts[d];
      return h('button', { class: d === A.diff ? 'on' : '', 'aria-pressed': String(d === A.diff), disabled: !c || c.available === false, onclick: () => setDiff(d) }, DIFF_LABEL[d], h('small', {}, c ? `Lv.${c.displayLevel}` : '—'));
    }));
    prSlider.value = Math.round(A.opts.perfectRate * 100);
    prSlider.disabled = !!A.opts.judgements;
    prLabel.textContent = A.opts.judgements ? '依判定數' : Math.round(A.opts.perfectRate * 100) + '%';
    lifeSel.value = String(A.opts.life);
    eventBtn.className = A.event.on ? 'on' : '';
    eventBtn.setAttribute('aria-pressed', String(A.event.on));
  }
  function renderSongHead(extra) {
    const s = A.song();
    const c = s.charts[A.diff];
    if (extra !== undefined) A.headExtra = extra;
    songHead.replaceChildren(h('span', { class: 'title' }, s.title), h('span', { class: 'note' }, `${M.bandText(idx, s.bandIds)}・${DIFF_LABEL[A.diff]} Lv.${c?.displayLevel ?? '?'}・${fmt(c?.notes)} 音符・${A.opts.judgements ? `依判定數（${W.judgementText(A.opts.judgements)}）` : `假設 PERFECT ${Math.round(A.opts.perfectRate * 100)}%`}、技能發動時 LIFE ${A.opts.life >= 900 ? '≥ 900' : A.opts.life >= 700 ? '700–899' : '< 700'}`), ...(A.headExtra ? [h('span', { class: 'note' }, A.headExtra)] : []));
  }

  // ---- 計算 ----
  async function loadChart(song = A.song(), diff = A.diff) {
    const key = song.id + ':' + diff;
    if (A.pcCache.has(key)) return A.pcCache.get(key);
    const res = await fetch('data/' + song.charts[diff].file);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const pc = E.prepareChart(idx, await res.json());
    A.pcCache.set(key, pc);
    return pc;
  }
  function evaluateNow() {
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
  function computeFreeBest(rec, locks) {
    if (!locks.length && rec?.team) return W.evaluate(idx, A.state, rec.team, A.song(), A.pc, A.evalOpts()).score.total;
    const free = W.recommend(idx, A.state, A.song(), A.pc, A.evalOpts());
    return free.team ? W.evaluate(idx, A.state, free.team, A.song(), A.pc, A.evalOpts()).score.total : null;
  }
  async function recommendNow(label, keepTeam = false) {
    if (!A.pc) return;
    team.setBusy(true);
    await nextFrame();
    try {
      const locks = W.enginelocks(A.team, A.lockCards, A.lockSnaps);
      const t0 = performance.now();
      const rec = W.recommend(idx, A.state, A.song(), A.pc, A.evalOpts(), locks);
      if (!rec.team) { toast('鎖定的條件無法同時滿足，請減少鎖定'); return; }
      A.rec = rec;
      if (!keepTeam) {
        const next = W.stabilizeOrder(rec.team, A.team);
        if (A.team.slots.some((x) => x.cardId) && JSON.stringify(next) !== JSON.stringify(A.team)) A.prevTeam = clone(A.team);
        A.team = next;
      }
      A.freeBest = computeFreeBest(rec, locks);
      const ms = performance.now() - t0;
      renderSongHead(`${rec.proven ? '推薦隊伍在模型內已證明最佳' : '推薦隊伍未能證明最佳'}${locks.length ? `（含 ${locks.length} 項鎖定）` : ''}${ms > 1000 ? `・計算 ${(ms / 1000).toFixed(1)} 秒` : ''}`);
      if (label && !keepTeam) toast(`${label}完成`);
    } catch (e) {
      console.error(e);
      toast('編隊失敗：' + e.message);
    } finally {
      team.setBusy(false);
      team.render();
      evaluateNow();
      save();
    }
  }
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
  async function loadAndRecommend(keepTeam) {
    A.loadErr = '';
    A.pc = null;
    A.cur = null;
    A.freeBest = null;
    score.resetTarget();
    renderTopbar();
    renderSongHead('');
    songs.render();
    score.render();
    try {
      A.pc = await loadChart();
    } catch (e) {
      A.loadErr = '譜面載入失敗：' + e.message;
      score.render();
      return;
    }
    await recommendNow(null, keepTeam);
    if (A.event.on && A.event.adv && !showCachedEvent()) runEvent();
    eventPanel.render();
    save();
  }
  const optsChanged = debounce(() => {
    save();
    if (!A.pc) return;
    A.freeBest = computeFreeBest(null, ['force']);
    renderSongHead();
    evaluateNow();
    toast('條件已改變：分數已重算；要換隊請按「重新編隊」');
  }, 200);
  function afterStateEdit() {
    renderOwned();
    if (A.pc) {
      A.freeBest = computeFreeBest(null, ['force']);
      evaluateNow();
    }
    team.render();
    chooseTable();
    songs.render();
    saved.render();
  }

  // ---- 活動模式 ----
  function refreshEventCur() {
    A.event.status = EM.eventStatus(idx);
    A.event.curEval = null;
    const ev = A.event.status.event;
    if (!A.event.on || !ev || !A.pc || !A.team.slots.every((s) => s.cardId)) return;
    try { A.event.curEval = E.evaluateEventTeam(idx, A.state, A.team, A.song(), A.pc, ev, A.evalOpts()); } catch (e) { console.error(e); A.event.err = '活動報酬計算錯誤：' + e.message; }
  }
  const eventKey = () => EM.cacheKey({ songId: A.songId, diff: A.diff, objective: A.event.objective, mixWeight: A.event.mixWeight, perfectRate: A.evalOpts().perfectRate, life: A.opts.life, locks: W.enginelocks(A.team, A.lockCards, A.lockSnaps), fingerprint: E.stateFingerprint(A.state), eventId: A.event.status.event?.id });
  function showCachedEvent() {
    const hit = A.event.cache.get(eventKey());
    A.event.result = hit ?? null;
    return !!hit;
  }
  let eventWorker = null;
  let eventJob = 0;
  async function runEvent() {
    const ev = A.event.status.event;
    if (!A.event.on || !ev || !A.pc) return;
    if (showCachedEvent()) { eventPanel.render(); return; }
    const job = ++eventJob;
    const key = eventKey();
    const song = A.song();
    const pc = A.pc;
    const opts = { objective: A.event.objective, mixWeight: A.event.mixWeight, perfectRate: A.evalOpts().perfectRate, lifeAtActivation: A.opts.life, locks: W.enginelocks(A.team, A.lockCards, A.lockSnaps), currentTeam: A.team.slots.every((s) => s.cardId) ? clone(A.team) : null, maxNodes: EM.WORKER_MAX_NODES };
    A.event.busy = true;
    A.event.err = '';
    eventPanel.render();
    const finish = (r) => {
      if (job !== eventJob) return;
      A.event.busy = false;
      if (!r.team) { A.event.err = '找不到符合條件的隊伍（請減少鎖定）。'; eventPanel.render(); return; }
      const evalOf = (t) => (t ? E.evaluateEventTeam(idx, A.state, t, song, pc, ev, A.evalOpts()) : null);
      r.evals = { best: evalOf(r.team), scoreBest: evalOf(r.compare.scoreBest?.team), bonusBest: evalOf(r.compare.bonusBest?.team) };
      A.event.cache.set(key, r);
      if (key === eventKey()) A.event.result = r;
      eventPanel.render();
    };
    const fail = (msg) => { if (job !== eventJob) return; A.event.busy = false; A.event.err = '活動編隊失敗：' + msg; eventPanel.render(); };
    // 背景執行緒（module worker）；不支援時退回主執行緒
    try {
      eventWorker?.terminate();
      eventWorker = new Worker(new URL('./event-worker.js', import.meta.url), { type: 'module' });
      eventWorker.onmessage = (m) => (m.data.error ? fail(m.data.error) : finish(m.data.result));
      eventWorker.onerror = (e) => { e.preventDefault?.(); fail(e.message || 'Worker 錯誤'); };
      eventWorker.postMessage({ id: job, songId: song.id, diff: A.diff, eventId: ev.id, state: A.state, opts });
    } catch (e) {
      await nextFrame();
      try { finish(E.optimizeEventTeam(idx, A.state, song, pc, ev, opts)); } catch (err) { fail(err.message); }
    }
  }

  // ---- 總表 ----
  function chooseTable() {
    let cached = null;
    try { cached = JSON.parse(store.get(PREFIX + 'songtable') || 'null'); } catch (e) { cached = null; }
    const p = M.pickTable(A.fileTable, cached, A.state);
    A.table = !local && p.table?.accountFingerprint !== E.stateFingerprint(A.state) ? null : p.table;
    A.tableSource = p.source;
    if (A.table && (!A.k || !A.table.saved.strict[A.k - 1])) A.k = A.table.saved.recommendedK;
  }
  let rebuildCtl = null;
  async function rebuildTable() {
    if (rebuildCtl) return;
    const source = A.state;
    rebuildCtl = new AbortController();
    let last = 0;
    try {
      const t = await M.rebuildSongTable(idx, A.state, (song) => loadChart(song, 'expert'), {
        signal: rebuildCtl.signal,
        onProgress: (done, total, phase) => { const now = performance.now(); if (now - last > 80 || done === total) { last = now; songs.renderFoot({ done, total, phase }); } },
      });
      if (A.state !== source) return;
      try { store.set(PREFIX + 'songtable', JSON.stringify(t)); } catch (e) { /* 存不下就只用這次 */ }
      A.table = t;
      A.tableSource = 'browser';
      if (!A.table.saved.strict[(A.k ?? 1) - 1]) A.k = A.table.saved.recommendedK;
      toast(`總表已重算：${t.songs.length} 首，${(t.stats.ms / 1000).toFixed(1)} 秒`);
    } catch (e) {
      toast(e.name === 'AbortError' ? '已取消重算' : '重算失敗：' + e.message);
    } finally {
      rebuildCtl = null;
      songs.renderFoot(null);
      songs.render();
      saved.render();
    }
  }

  // ---- 帳號資料 ----
  async function replaceState(newBundle, msg) {
    applyBundle(newBundle, true);
    drawer.invalidate();
    chooseTable();
    renderTopbar();
    songs.render();
    saved.render();
    await recommendNow(null);
    save();
    toast(msg);
  }
  async function loadMyAccount() {
    try {
      const res = await fetch('presets/my-account.json', { cache: 'no-store' });
      if (!res.ok) throw new Error('找不到 presets/my-account.json');
      const b = await res.json();
      await replaceState({ state: b.state }, `已載入我的帳號：${Object.keys(b.state?.cards ?? {}).length} 張卡、${Object.keys(b.state?.snaps ?? {}).length} 張快照`);
    } catch (e) { toast('載入失敗：' + e.message); }
  }
  async function loadFullPool() { await replaceState({ state: E.emptyState() }, '已改成全卡池、全部滿等，帳號加成歸零'); }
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
    const fp = E.stateFingerprint(state);
    if ((songTable || events) && [songTable, events].some(t => t?.accountFingerprint !== fp || !t.songs?.length))
      throw Error('總表與帳號不一致，未更新。');
    if (rebuildCtl) {
      rebuildCtl.abort();
      while (rebuildCtl) await new Promise(resolve => setTimeout(resolve, 40));
    }
    eventJob++;
    eventWorker?.terminate();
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
      Object.keys(state.snaps).length + ' 張快照，T.G.W Rank ' + state.account.tgwCardRank);
    if (!songTable) await rebuildTable();
  }
  function importFile(f) {
    const fr = new FileReader();
    fr.onerror = () => toast('讀取檔案失敗');
    fr.onload = async () => {
      try {
        const data = JSON.parse(String(fr.result).replace(/^\uFEFF/, ''));
        if (['ournotes-growth-snapshot', 'otonote-personal-growth'].includes(data?.format)) await applyGrowth({ state: await convertGrowth(data, game) });
        else await replaceState(data, '匯入成功');
      } catch (err) { toast('匯入失敗：' + err.message); }
    };
    fr.readAsText(f);
  }

  // ---- 啟動 ----
  (async () => {
    // ?load=my-account：開啟時直接載入專案裡的帳號資料（新瀏覽器、截圖用）
    if (local && new URLSearchParams(location.search).get('load') === 'my-account') {
      try { const b = await (await fetch('presets/my-account.json', { cache: 'no-store' })).json(); applyBundle({ state: b.state }, true); hadTeam = false; } catch (e) { /* 載不到就用原本的 */ }
    }
    renderTopbar();
    if (local) {
      try { A.fileTable = await M.fetchSongTable(); } catch (e) { A.fileTable = null; }
      A.event.table = await EM.fetchEventTable();
    }
    try {
      const cached = JSON.parse(store.get(PREFIX + 'otonote-events'));
      if (cached && !EM.eventTableStale(cached, A.state, A.event.status.event)) A.event.table = cached;
    } catch {}
    chooseTable();
    songs.render();
    saved.render();
    await selectSong(A.songId, { keepTeam: hadTeam });
    sync.resume?.();
  })();
}

boot();
