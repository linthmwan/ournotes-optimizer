import titles from './data/song-titles.js';
// 「全曲目總表」的資料與查詢邏輯（不碰 DOM）。畫面（ui-songtable.js 或之後重新設計的介面）只呼叫這裡的函式，
// 方便換皮；Node 測試也直接用這份（tests/songtable-model.test.mjs）。
// 資料來源：presets/song-table.json，由 tools/build-song-table.mjs 依 presets/my-account.json 產生。
import { stateFingerprint } from '../src/engine/fingerprint.js?v=20261230-7';
import { buildSongTableData } from '../src/engine/songtable.js?v=20261230-7';

export const SONG_TABLE_URL = 'presets/song-table.json';
// 個人卡庫的總表在 import/local-presets/，由 refresh 重算；build-song-table 只重建 web/presets/ 的公開範例。
export const REBUILD_COMMAND = 'node tools/refresh.mjs --skip-account --skip-data';

export const SORTS = [
  { id: 'mean-desc', label: '預估分數 高 → 低', cmp: (a, b) => b.mean - a.mean },
  { id: 'mean-asc', label: '預估分數 低 → 高', cmp: (a, b) => a.mean - b.mean },
  { id: 'level-desc', label: '等級 高 → 低', cmp: (a, b) => b.level - a.level || b.mean - a.mean },
  { id: 'title', label: '歌名', cmp: (a, b) => a.title.localeCompare(b.title, 'zh-Hant') },
];

/** 讀總表。fetchFn 預設用瀏覽器的 fetch；失敗時丟出可直接顯示的錯誤訊息。 */
export async function fetchSongTable(fetchFn = globalThis.fetch, url = SONG_TABLE_URL) {
  const res = await fetchFn(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`找不到 ${url}（請先執行 node tools/build-song-table.mjs）`);
  const t = await res.json();
  if (!Array.isArray(t?.songs) || !t.teams || !t.saved?.strict?.length) throw new Error('總表格式不對，請重新產生');
  return t;
}

/** 總表的基本資訊。 */
export function tableMeta(table) {
  return {
    generatedAt: table.generatedAt,
    songs: table.songs.length,
    proven: table.stats?.proven ?? null,
    noisePct: table.noisePct,
    recommendedK: table.saved.recommendedK,
    minimalK: table.saved.minimalK,
    rule: table.saved.rule,
    rebuildCommand: REBUILD_COMMAND,
  };
}

/** 目前的持有資料是否與產生總表時不同（升級、新卡、沒載入帳號……）。 */
export function isStale(table, state) {
  return stateFingerprint(state) !== table.accountFingerprint;
}

/** 隊伍的成員說明（給畫面顯示）。 */
export function describeTeam(idx, team) {
  return team.slots.map((s, i) => {
    const c = idx.cards.get(s.cardId);
    const sn = s.snapId ? idx.snaps.get(s.snapId) : null;
    return {
      slot: i,
      isLeader: i === team.leaderSlot,
      cardId: s.cardId,
      snapId: s.snapId ?? null,
      character: (idx.characters.get(c?.characterId)?.name ?? '').replace(/^.*\/\s*/, ''),
      cardTitle: c?.title ?? '?',
      snapTitle: sn?.title ?? null,
    };
  });
}

export const bandText = (idx, bandIds) => bandIds.map((b) => idx.bands.get(b)?.name).filter(Boolean).join('／');

/** 「只存 k 隊」的選項。 */
export function kOptions(table) {
  const sv = table.saved;
  return sv.strict.map((x, i) => ({
    k: x.k,
    isRecommended: x.k === sv.recommendedK,
    isMinimal: x.k === sv.minimalK,
    meanLossPct: x.meanLossPct,
    maxLossPct: x.maxLossPct,
    cardSetMeanLossPct: sv.cardSet?.[i]?.meanLossPct ?? null,
    cardSetMaxLossPct: sv.cardSet?.[i]?.maxLossPct ?? null,
  }));
}

/** 只存 k 隊時要存的隊伍（依用到的首數排序）。 */
export function savedSelection(table, k) {
  const sel = table.saved.strict[k - 1];
  if (!sel) throw new Error(`沒有 k=${k} 的資料`);
  return {
    k,
    meanLossPct: sel.meanLossPct,
    maxLossPct: sel.maxLossPct,
    teams: sel.teams.map((key, i) => ({ n: i + 1, key, team: table.teams[key], songs: sel.songsPerTeam[i] })),
  };
}

export function songTitle(song) {
  return titles[song.id]?.[0] || song.title;
}

export function matchesTitle(song, q) {
  return !q || [song.title,...(titles[song.id] || [])].some(t=>t?.toLowerCase().includes(q.toLowerCase()));
}

/**
 * 查詢歌曲列（搜尋歌名、依樂團篩選、排序），回傳畫面要的欄位。
 * @param opts { q?: string, band?: number|string, sort?: SORTS[].id, k?: number, savedN?: number（只看用存隊第 n 隊的歌） }
 */
export function querySongs(table, opts = {}) {
  const q = String(opts.q ?? '').trim().toLowerCase();
  const band = opts.band ? Number(opts.band) : null;
  const k = opts.k ?? table.saved.recommendedK;
  const sel = table.saved.strict[k - 1];
  const sort = SORTS.find((s) => s.id === (opts.sort ?? 'mean-desc')) ?? SORTS[0];
  const noise = table.noisePct;
  return table.songs
    .map((r, j) => {
      const alt = r.alts?.[0];
      const altDiffPct = alt ? ((alt.mean - r.mean) / r.mean) * 100 : null;
      const ps = sel?.perSong?.[j];
      return {
        id: r.id,
        title: songTitle(r),
        bandIds: r.bandIds,
        level: r.level,
        notes: r.notes,
        power: r.power,
        mean: r.mean,
        min: r.min,
        max: r.max,
        teamKey: r.team,
        team: table.teams[r.team],
        proven: r.proven,
        second: alt ? { mean: alt.mean, diffPct: altDiffPct, same: Math.abs(altDiffPct) < noise } : null,
        saved: ps ? { n: ps[0], lossPct: ps[1], isBest: ps[1] === 0, same: ps[1] > 0 && ps[1] < noise } : null,
      };
    })
    .filter((r) => matchesTitle(r, q) && (!band || r.bandIds.includes(band)) && (!opts.savedN || r.saved?.n === opts.savedN))
    .sort(sort.cmp);
}

/** 有兩份總表時選哪份：瀏覽器內重算過、而且和目前持有資料相符的優先，否則用專案裡的檔案。 */
export function pickTable(fileTable, cachedTable, state) {
  const fp = stateFingerprint(state);
  if (cachedTable?.accountFingerprint === fp) return { table: cachedTable, source: 'browser' };
  if (fileTable?.accountFingerprint === fp) return { table: fileTable, source: 'file' };
  const newest = [fileTable, cachedTable].filter(Boolean).sort((a, b) => String(b.generatedAt).localeCompare(String(a.generatedAt)))[0] ?? null;
  return { table: newest, source: newest === cachedTable ? 'browser' : 'file' };
}

/** 存隊數：沿用使用者選的 k；還沒選過（null）或總表沒有這個 k 時，用建議值。 */
export function validK(table, k) {
  return k && table.saved.strict[k - 1] ? k : table.saved.recommendedK;
}

/**
 * 在瀏覽器裡用目前的持有資料重算總表（全部 EXPERT 譜面）。分批執行，可回報進度、可取消。
 * @param loadChart async (song) => prepareChart 的結果
 * @param opts { onProgress?(done, total, phase), signal? }
 */
export async function rebuildSongTable(idx, state, loadChart, opts = {}) {
  const songs = idx.game.songs.filter((s) => s.charts?.expert?.available !== false && s.charts?.expert);
  const list = [];
  // 將網路等待重疊，仍沿用曲目順序與原本的計分流程。
  const batchSize = 4;
  for (let i = 0; i < songs.length; i += batchSize) {
    if (opts.signal?.aborted) throw Object.assign(new Error('已取消'), { name: 'AbortError' });
    const batch = await Promise.all(songs.slice(i, i + batchSize).map(async song =>
      ({ song: idx.songs.get(song.id), pc: await loadChart(song) })));
    list.push(...batch);
    opts.onProgress?.(list.length, songs.length, '讀取譜面');
  }
  return buildSongTableData(idx, state, list, { ...opts, yieldEvery: 1, source: '由瀏覽器依當時的持有資料重算。' });
}
