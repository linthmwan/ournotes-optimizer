// 養成建議（試算、未實測）：單步升級後重新編隊，最佳分數增加多少。這首歌／全曲目平均。只報分數增益，不報素材成本。
import { h, fmt, toast, keepFocus, nextFrame } from './ui-util.js?v=20261230-7';
import * as G from './growth-model.js?v=20261230-7';
import * as E from '../src/engine/index.js?v=20261230-7';

const LOADERS = 6; // 同時載入的譜面數

export function buildGrowth({ idx, A, loadChart }) {
  const S = { song: null, all: null, running: null, ctl: null, progress: null, scope: 'relevant' };
  const el = h('section', { class: 'panel', 'aria-label': '養成建議' });
  // 只看實際拿來計算的條件（填了判定數時，PERFECT 率由判定數換算）
  const fp = (o = A.evalOpts()) => E.stateFingerprint(A.state) + '|' + o.perfectRate + '|' + o.lifeAtActivation;
  const setProgress = (p) => { S.progress = p; renderProgress(); };

  // 試算期間可以換歌、改帳號、改條件：開始前先存下所有輸入，計算和標示都只用這一份。
  async function run(kind, work) {
    if (S.running) return;
    if (E.ownedCharacterCount(idx, A.state) < 5) { toast(E.TOO_FEW_CHARACTERS); return; }
    const opts = A.evalOpts();
    const input = { state: structuredClone(A.state), opts, key: fp(opts), song: A.song(), diff: A.diff, pc: A.pc, table: A.table, scope: S.scope };
    S.running = S.last = kind;
    S.ctl = new AbortController();
    S.progress = null;
    render();
    try {
      await nextFrame(); // 先把「取消試算」畫出來
      await work(input, S.ctl.signal);
    } catch (e) { toast(e.name === 'AbortError' ? '已取消試算' : '試算失敗：' + e.message); }
    S.running = null; S.progress = null;
    render();
  }
  const runSong = () => A.pc && run('song', async ({ state, opts, key, song, diff, pc }, signal) => {
    const r = await G.growthForSong(idx, state, song, pc, opts, { signal, onProgress: (d, t) => setProgress({ d, t }) });
    S.song = { key: `${song.id}:${diff}|${key}`, title: song.title, diff, ...r };
  });
  const runAll = () => run('all', async ({ state, opts, key, table, scope }, signal) => {
    const all = G.upgradeCandidates(idx, state);
    const cands = scope === 'relevant' ? G.relevantCandidates(idx, all, table) : all;
    const list = await loadAll(idx.game.songs.filter((s) => s.charts?.expert), signal);
    const t0 = performance.now();
    const rows = await G.growthAllSongs(idx, state, list, opts, { cands, signal, onProgress: (d, t) => setProgress({ d, t, t0 }) });
    S.all = { key, rows, n: cands.length, of: all.length, songs: list.length, secs: (performance.now() - t0) / 1000 };
  });
  // 一次載入幾份譜面；結果照原本的歌曲順序
  async function loadAll(songs, signal) {
    const list = new Array(songs.length);
    let next = 0;
    let done = 0;
    let failed = false;
    const show = () => setProgress({ d: done, t: songs.length, loading: true });
    show();
    await Promise.all(Array.from({ length: LOADERS }, async () => {
      while (next < songs.length && !failed) {
        if (signal.aborted) throw Object.assign(new Error('已取消'), { name: 'AbortError' });
        const i = next++;
        try { list[i] = { song: songs[i], pc: await loadChart(songs[i], 'expert') }; } catch (e) { failed = true; throw e; }
        done++;
        if (!failed && !signal.aborted) show();
      }
    }));
    if (signal.aborted) throw Object.assign(new Error('已取消'), { name: 'AbortError' });
    return list;
  }
  const progEl = h('div');
  function renderProgress() {
    const p = S.progress;
    if (!p) { progEl.replaceChildren(); return; }
    const eta = p.t0 && p.d > 10 ? ((performance.now() - p.t0) / p.d) * (p.t - p.d) / 1000 : null;
    progEl.replaceChildren(h('div', { class: 'note' }, p.loading ? `載入譜面… ${p.d} / ${p.t} 首` : `試算中… ${p.d} / ${p.t}${eta != null ? `（約剩 ${Math.ceil(eta / 60)} 分鐘）` : ''}`), h('div', { class: 'progress' }, h('div', { style: `width:${Math.round((p.d / p.t) * 100)}%` })));
  }
  const table = (rows, cols) => h('table', {}, h('thead', {}, h('tr', {}, cols.map(([t, l]) => h('th', { class: l ? 'l' : '' }, t)))), h('tbody', {}, rows));
  // 開始後兩個試算按鈕會停用、結束後取消按鈕會消失：原本的按鈕接不住焦點時，改放到使用者接下來會用的那一個。
  function render() {
    const from = document.activeElement;
    const ours = el.contains(from) && from.getAttribute('data-focus');
    keepFocus(el, draw);
    if (ours && !el.contains(document.activeElement)) el.querySelector(`[data-focus="${S.running ? 'growth-cancel' : `growth-${S.last}`}"]`)?.focus({ preventScroll: true });
  }
  function draw() {
    const nAll = G.upgradeCandidates(idx, A.state).length;
    const nRel = G.relevantCandidates(idx, G.upgradeCandidates(idx, A.state), A.table).length;
    const curKey = `${A.songId}:${A.diff}|${fp()}`;
    const songBox = [];
    if (S.song) {
      const stale = S.song.key !== curKey;
      const top = S.song.items.filter((x) => x.gain > 0).slice(0, 12);
      songBox.push(h('div', { class: stale ? 'warn' : 'note' }, `〈${S.song.title}〉${S.song.diff.toUpperCase()}：目前最佳 ${fmt(S.song.base)}。${S.song.items.length} 項升級中有 ${S.song.items.filter((x) => x.gain > 0).length} 項會提高分數。${stale ? '（歌曲、帳號資料或條件已改變，這是舊結果）' : ''}`),
        top.length ? table(top.map((x) => h('tr', {}, h('td', { class: 'l' }, x.cand.kind), h('td', { class: 'l' }, x.cand.label), h('td', { class: 'l sub' }, x.cand.detail), h('td', {}, '+' + fmt(x.gain)), h('td', {}, `+${x.gainPct.toFixed(2)}%`))), [['種類', 1], ['對象', 1], ['變化', 1], ['分數增益'], ['%']]) : h('div', { class: 'note' }, '沒有任何單步升級能提高這首的最佳分數。'));
    }
    const allBox = [];
    if (S.all) {
      const stale = S.all.key !== fp();
      allBox.push(h('div', { class: stale ? 'warn' : 'note' }, `${S.all.songs} 首 EXPERT 的平均增益（試算 ${S.all.n} / ${S.all.of} 項升級，${S.all.secs.toFixed(0)} 秒）。${stale ? '（帳號資料或條件已改變，這是舊結果）' : ''}`),
        table(S.all.rows.filter((x) => x.avgGainPct > 0).slice(0, 12).map((x) => h('tr', {}, h('td', { class: 'l' }, x.cand.kind), h('td', { class: 'l' }, x.cand.label), h('td', { class: 'l sub' }, x.cand.detail), h('td', {}, `+${x.avgGainPct.toFixed(3)}%`))), [['種類', 1], ['對象', 1], ['變化', 1], ['全曲目平均增益']]));
    }
    const scopeSel = h('select', { 'data-focus': 'growth-scope', 'aria-label': '全曲目試算範圍', disabled: !!S.running, onchange: (e) => { S.scope = e.target.value; } },
      h('option', { value: 'relevant' }, `前 3 名隊伍（${nRel} 項，約 ${Math.max(1, Math.round((nRel * 100 * 0.045) / 60))} 分鐘）`),
      h('option', { value: 'all' }, `全部單步升級（${nAll} 項，約 ${Math.round((nAll * 100 * 0.045) / 60)} 分鐘）`));
    scopeSel.value = S.scope;
    el.replaceChildren(
      h('h2', {}, '養成建議', h('span', { class: 'badge same' }, '試算、未實測')),
      h('div', { class: 'note' }, '比較每項升級能增加多少分。試算會重新編隊，不計素材成本。'),
      h('details', { class: 'note' }, h('summary', { 'data-focus': 'growth-help' }, '試算哪些升級？'), '卡片和快照升至等級上限，其餘項目每次升一級，包含演出技能、特訓、覺醒、快照突破、樂團道具和角色等級。'),
      ...(S.running ? [h('button', { 'data-focus': 'growth-cancel', onclick: () => S.ctl?.abort() }, '取消試算')] : []),
      progEl,
      h('div', { class: 'growth-grid' },
        h('div', {}, h('h3', {}, A.song().title + ' · ' + A.diff.toUpperCase()),
          h('div', { class: 'note' }, '約需 10～40 秒'),
          h('button', { class: 'primary', 'data-focus': 'growth-song', disabled: !!S.running || !A.pc, onclick: runSong }, `試算這首歌（${nAll} 項）`),
          h('div', { class: 'scroll' }, songBox)),
        h('div', {}, h('h3', {}, '全曲目平均 · EXPERT'), scopeSel,
          h('button', { 'data-focus': 'growth-all', disabled: !!S.running, onclick: runAll }, '試算全曲目平均'),
          h('div', { class: 'scroll' }, allBox))));
    renderProgress();
  }
  return { el, render };
}
