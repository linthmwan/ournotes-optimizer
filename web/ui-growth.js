// 養成建議（試算、未實測）：單步升級後重新編隊，最佳分數增加多少。這首歌／全曲目平均。只報分數增益，不報素材成本。
import { h, fmt, toast } from './ui-util.js';
import * as G from './growth-model.js?v=20261230-3';
import * as E from '../src/engine/index.js?v=20261230-3';

export function buildGrowth({ idx, A, loadChart }) {
  const S = { song: null, all: null, running: null, ctl: null, progress: null, scope: 'relevant' };
  const el = h('section', { class: 'panel', 'aria-label': '養成建議' });
  const fp = () => E.stateFingerprint(A.state) + '|' + A.opts.perfectRate + '|' + A.opts.life;

  async function runSong() {
    if (S.running || !A.pc) return;
    S.running = 'song';
    S.ctl = new AbortController();
    const key = `${A.songId}:${A.diff}|${fp()}`;
    render();
    try {
      const r = await G.growthForSong(idx, A.state, A.song(), A.pc, A.evalOpts(), { signal: S.ctl.signal, onProgress: (d, t) => { S.progress = { d, t }; renderProgress(); } });
      S.song = { key, title: A.song().title, diff: A.diff, ...r };
    } catch (e) { if (e.name !== 'AbortError') toast('試算失敗：' + e.message); else toast('已取消試算'); }
    S.running = null; S.progress = null;
    render();
  }
  async function runAll() {
    if (S.running) return;
    S.running = 'all';
    S.ctl = new AbortController();
    render();
    try {
      const songs = idx.game.songs.filter((s) => s.charts?.expert);
      const list = [];
      for (let i = 0; i < songs.length; i++) {
        if (S.ctl.signal.aborted) throw Object.assign(new Error('已取消'), { name: 'AbortError' });
        list.push({ song: idx.songs.get(songs[i].id), pc: await loadChart(idx.songs.get(songs[i].id), 'expert') });
      }
      const all = G.upgradeCandidates(idx, A.state);
      const cands = S.scope === 'relevant' ? G.relevantCandidates(idx, all, A.table) : all;
      const t0 = performance.now();
      const rows = await G.growthAllSongs(idx, A.state, list, A.evalOpts(), { cands, signal: S.ctl.signal, onProgress: (d, t) => { S.progress = { d, t, t0 }; renderProgress(); } });
      S.all = { key: fp(), rows, n: cands.length, of: all.length, songs: list.length, scope: S.scope, secs: (performance.now() - t0) / 1000 };
    } catch (e) { if (e.name !== 'AbortError') toast('試算失敗：' + e.message); else toast('已取消試算'); }
    S.running = null; S.progress = null;
    render();
  }
  const progEl = h('div');
  function renderProgress() {
    const p = S.progress;
    if (!p) { progEl.replaceChildren(); return; }
    const eta = p.t0 && p.d > 10 ? ((performance.now() - p.t0) / p.d) * (p.t - p.d) / 1000 : null;
    progEl.replaceChildren(h('div', { class: 'note' }, `試算中… ${p.d} / ${p.t}${eta != null ? `（約剩 ${Math.ceil(eta / 60)} 分鐘）` : ''}`), h('div', { class: 'progress' }, h('div', { style: `width:${Math.round((p.d / p.t) * 100)}%` })));
  }
  const table = (rows, cols) => h('table', {}, h('thead', {}, h('tr', {}, cols.map(([t, l]) => h('th', { class: l ? 'l' : '' }, t)))), h('tbody', {}, rows));
  function render() {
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
    const scopeSel = h('select', { 'aria-label': '全曲目試算範圍', disabled: !!S.running, onchange: (e) => { S.scope = e.target.value; } },
      h('option', { value: 'relevant' }, `前 3 名隊伍（${nRel} 項，約 ${Math.max(1, Math.round((nRel * 100 * 0.045) / 60))} 分鐘）`),
      h('option', { value: 'all' }, `全部單步升級（${nAll} 項，約 ${Math.round((nAll * 100 * 0.045) / 60)} 分鐘）`));
    scopeSel.value = S.scope;
    el.replaceChildren(
      h('h2', {}, '養成建議', h('span', { class: 'badge same' }, '試算、未實測')),
      h('div', { class: 'note' }, '比較每項升級能增加多少分。試算會重新編隊，不計素材成本。'),
      h('details', { class: 'note' }, h('summary', {}, '試算哪些升級？'), '卡片和快照升至等級上限，其餘項目每次升一級，包含演出技能、特訓、覺醒、快照突破、樂團道具和角色等級。'),
      ...(S.running ? [h('button', { onclick: () => S.ctl?.abort() }, '取消試算')] : []),
      progEl,
      h('div', { class: 'growth-grid' },
        h('div', {}, h('h3', {}, A.song().title + ' · ' + A.diff.toUpperCase()),
          h('div', { class: 'note' }, '約需 10～40 秒'),
          h('button', { class: 'primary', disabled: !!S.running || !A.pc, onclick: runSong }, `試算這首歌（${nAll} 項）`),
          h('div', { class: 'scroll' }, songBox)),
        h('div', {}, h('h3', {}, '全曲目平均 · EXPERT'), scopeSel,
          h('button', { disabled: !!S.running, onclick: runAll }, '試算全曲目平均'),
          h('div', { class: 'scroll' }, allBox))));
    renderProgress();
  }
  return { el, render };
}
