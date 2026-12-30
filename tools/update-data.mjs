// 抓新的社群主資料與譜面、轉檔，然後說清楚變了什麼（新活動、新卡、新快照、新歌），
// 並檢查「現在的活動」有沒有引擎沒見過的東西。
//
// 用法：
//   node tools/update-data.mjs            有新版就下載、轉檔、回報
//   node tools/update-data.mjs --check    只看有沒有新版，不下載
//   node tools/update-data.mjs --report   不連網，只對目前的資料做活動檢查
//
// 來源只有兩個公開的社群資料（D8、D23，不自己解密）：
//   主資料：haneoka.org 的公開 API（tools/haneoka.mjs；原本的 bandori-sirius/master-db-tc 在 2026-12 不見了）
//   譜面：  github.com/ryougishiiki/our-notes-chartdb 的 Releases
// 下載回來的東西只當資料：只取檔名正常的 .json，寫進 data/raw/<版本>/，不執行任何東西。
//
// 結束碼：0 沒問題；3 資料更新了，但現在的活動有引擎沒見過的東西（結果可能不對，把訊息貼給 Claude）；
//         1 連不上、下載壞了、或轉檔失敗（web/data 會維持原狀）。
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { eventAt, gameTimeMs } from '../src/engine/event.js';
import { checkKeptTables, fetchHaneoka, overlayTables, toMasterRows } from './haneoka.mjs';
import { checkEvent, compareVersions, diffGame, safeRelPath, songsWithoutChart, untar } from './update-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, 'data', 'raw');
const WEB_DATA = path.join(ROOT, 'web', 'data');
const CHART_REPO = 'ryougishiiki/our-notes-chartdb';
const args = process.argv.slice(2);
const flag = (f) => args.includes(f);

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, ''));
const fail = (msg) => {
  console.error(`\n無法更新：${msg}`);
  process.exit(1);
};
const p2 = (n) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
};

async function get(url, what, asJson) {
  // 測試用：UPDATE_DATA_MOCK 指到一個資料夾，裡面的 index.json 把網址對到檔名，就不連網
  if (process.env.UPDATE_DATA_MOCK) {
    const dir = process.env.UPDATE_DATA_MOCK;
    const file = readJson(path.join(dir, 'index.json'))[url];
    if (!file) fail(`測試替身裡沒有 ${url}`);
    const buf = fs.readFileSync(path.join(dir, file));
    return asJson ? JSON.parse(buf.toString('utf8')) : buf;
  }
  let res;
  for (let attempt = 0; ; attempt++) {
    try {
      res = await fetch(url, { headers: { 'User-Agent': 'update-data-script', Accept: asJson ? 'application/vnd.github+json' : '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(120000) });
    } catch (e) {
      fail(`連不上 ${new URL(url).host}（${what}）：${e.cause?.code ?? e.message}。檢查網路後再跑一次；現有的資料沒有被動到。`);
    }
    // 來源請我們慢一點：照它說的秒數等，最多三次
    if (res.status !== 429 || attempt >= 3) break;
    const wait = Math.min(120, Number(res.headers.get('retry-after')) || 20);
    console.log(`  ${new URL(url).host} 請我們慢一點，等 ${wait} 秒…`);
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
  if (res.status === 403 || res.status === 429) fail(`${new URL(url).host} 暫時拒絕（${what}，HTTP ${res.status}）。${new URL(url).host === 'api.github.com' ? 'GitHub 對沒登入的查詢每小時限 60 次，等一下再跑。' : '等一下再跑；一直這樣就是來源改了開放範圍。'}`);
  if (!res.ok) fail(`${what} 失敗：HTTP ${res.status}（${url}）。來源的網址或格式可能變了。`);
  return asJson ? res.json() : Buffer.from(await res.arrayBuffer());
}

function localState() {
  const versions = !fs.existsSync(RAW) ? [] : fs.readdirSync(RAW).filter((d) => !d.endsWith('.failed') && fs.existsSync(path.join(RAW, d, 'SOURCE.json'))).sort(compareVersions);
  const version = versions.at(-1);
  // 新資料要疊在完整的舊主資料上。公開版只附 SOURCE.json，連網之前就要擋下。
  if (!version || !fs.existsSync(path.join(RAW, version, 'master', 'MasterText.json'))) fail('這份專案沒有附原始主資料。請改用工作台「活動模式」的「更新活動」。');
  const source = readJson(path.join(RAW, version, 'SOURCE.json'));
  return { version, source, chartFolder: source.chartdbFrom ?? version };
}

/** 檢查現在的活動、列出還沒開始的活動。回傳問題數。 */
function reportEvents(game, rawVersion) {
  const idx = { game };
  const now = Date.now();
  const event = eventAt(idx, now);
  const upcoming = game.events.filter((e) => gameTimeMs(e.startAt) > now);
  console.log('\n■ 活動');
  if (!event) {
    console.log('  資料裡沒有任何已開始的活動。');
    return 0;
  }
  const running = now <= gameTimeMs(event.endAt);
  console.log(`  ${running ? '進行中' : '已結束（下一期的資料還沒有）'}：活動 ${event.id}〈${event.name}〉 ${event.startAt} ～ ${event.endAt}`);
  for (const e of upcoming) console.log(`  還沒開始：活動 ${e.id}〈${e.name}〉 ${e.startAt} ～ ${e.endAt}`);
  const targets = running ? [event] : upcoming.length ? upcoming : [event];
  const songs = new Map(game.songs.map((s) => [s.id, s]));
  let count = 0;
  for (const e of [...new Set([...targets, ...upcoming])]) {
    const master = path.join(RAW, rawVersion, 'master');
    const source = name => {
      const file = path.join(master, name + '.json');
      return fs.existsSync(file) ? readJson(file)._allData : [];
    };
    const rawEvent = source('MasterEvent').find(r => r._id === e.id);
    const rawEffects = source('MasterEventEffect').filter(r => r._eventId === e.id);
    if (!rawEvent) console.log('  未附本期原始主資料，僅核對工作台內的加成、報酬和譜面。');
    const { problems, notes } = checkEvent(game, e, { rawEvent, rawEffects, chartsDir: WEB_DATA });
    const n = (res, type) => e.effects.filter((x) => x.resource === res && x.bonusType === type).length;
    console.log(`  活動 ${e.id} 的加成條件：團員卡 pt ${n(2, 0)} 列、快照道具 ${n(3, 1)} 列、挑戰演出能力值 ${n(2, 2) + n(3, 2)} 列`);
    console.log(`  挑戰樂曲：${(e.challengeMusics ?? []).map((m) => `〈${songs.get(m.songId)?.title ?? m.songId}〉`).join('、') || '（沒有）'}`);
    for (const t of notes) console.log(`  ※ ${t}`);
    if (problems.length) {
      count += problems.length;
      console.log(`  ✖ 活動 ${e.id} 有 ${problems.length} 個引擎沒見過或缺資料的地方——在弄清楚之前，這期的推薦結果不能直接信：`);
      for (const t of problems) console.log(`     - ${t}`);
    } else console.log(`  ✔ 活動 ${e.id} 的資料形式和之前驗證過的七期相同。`);
  }
  return count;
}

function reportDiff(d, game) {
  const chars = new Map(game.characters.map((c) => [c.id, c.name.split(' / ').pop()]));
  console.log(`\n■ 資料版本 ${d.versions[0] ?? '（無）'} → ${d.versions[1]}`);
  const list = (label, rows, fmt) => {
    if (!rows.length) return;
    console.log(`  ${label} ${rows.length}：`);
    for (const r of rows.slice(0, 30)) console.log(`     ${fmt(r)}`);
    if (rows.length > 30) console.log(`     …還有 ${rows.length - 30} 筆`);
  };
  list('新活動', d.added.events, (e) => `活動 ${e.id}〈${e.name}〉 ${e.startAt} ～ ${e.endAt}`);
  list('新團員卡', d.added.cards, (c) => `${c.rarity} ${chars.get(c.characterId) ?? c.characterId}［${c.title}］`);
  list('新快照', d.added.snaps, (s) => `${s.rarity}［${s.title}］`);
  list('新歌', d.added.songs, (s) => `〈${s.title}〉`);
  for (const key of ['cards', 'snaps', 'songs', 'events', 'characters']) {
    if (d.removed[key].length) console.log(`  ✖ ${key} 少了 ${d.removed[key].length} 筆（id ${d.removed[key].map((r) => r.id).join(',')}）——主資料不該刪東西，請確認。`);
  }
  const changed = [['團員卡', 'cards'], ['快照', 'snaps'], ['歌曲', 'songs'], ['活動', 'events']].filter(([, k]) => d.changed[k].length).map(([label, k]) => `${label} ${d.changed[k].length} 筆`);
  if (changed.length) console.log(`  既有資料有改動：${changed.join('、')}`);
  const tables = [['分數係數（scoring）', d.scoringChanged], ['活動倍率（eventCommon）', d.eventCommonChanged], ['帳號加成表（account）', d.accountChanged], ['成長曲線（curves）', d.curvesChanged]].filter(([, k]) => k.length);
  for (const [label, keys] of tables) console.log(`  ⚠ ${label}有改動：${keys.join('、')}。算法依賴這些表，改了之後要重新驗證。`);
  if (!d.added.events.length && !d.added.cards.length && !d.added.snaps.length && !d.added.songs.length && !changed.length && !tables.length) console.log('  卡、快照、歌、活動都沒有變（只有版本資訊不同）。');
  return tables.length + ['cards', 'snaps', 'songs', 'events', 'characters'].filter((k) => d.removed[k].length).length;
}

// ── 只做報告 ──
if (flag('--report')) {
  const game = readJson(path.join(WEB_DATA, 'game.json'));
  console.log(`目前的資料：${game.meta.rawVersion}（主資料 ${game.meta.source?.masterFetchedAt ?? game.meta.source?.masterDbTcCommitDate ?? '?'}，轉檔於 ${game.meta.builtAt}）`);
  const n = reportEvents(game, game.meta.rawVersion);
  process.exit(n ? 3 : 0);
}

// ── 1. 看有沒有新版 ──
const local = localState();
const masterOf = (s) => (s.masterDigest ? `Haneoka，${s.masterFetchedAt} 抓的` : `master-db-tc，${s.masterDbTcCommitDate}`);
console.log(`本機：主資料 ${local.version}（${masterOf(local.source)}）、譜面 ${local.source.chartdbRelease}`);
const releases = await get(`https://api.github.com/repos/${CHART_REPO}/releases?per_page=5`, '查譜面的最新版', true);
if (!Array.isArray(releases)) fail('譜面來源回傳的格式跟以前不一樣（找不到 Releases）。');
console.log('讀 Haneoka 的主資料…');
let api;
let rows;
try {
  api = await fetchHaneoka(async (url, what) => {
    const r = await get(url, what, true);
    if (!process.env.UPDATE_DATA_MOCK) await new Promise((ok) => setTimeout(ok, 400)); // 不要連續打
    return r;
  }, { onProgress: (s) => console.log(`  ${s}`) });
  rows = toMasterRows(api);
} catch (e) {
  fail(`${e.message}。來源的格式可能變了，把這段訊息貼給 Claude；現有的資料沒有被動到。`);
}
// 疊在本機最後一份完整主資料上
const localMaster = path.join(RAW, local.version, 'master');
const base = {};
for (const table of [...Object.keys(rows), 'MasterLiveMusicBoostBonus', 'MasterChallengeMusicBoostBonus']) base[table] = readJson(path.join(localMaster, `${table}.json`))._allData;
const overlay = overlayTables(base, rows);
const keptProblems = checkKeptTables(base, api);
const masterDigest = crypto.createHash('sha256').update(JSON.stringify(Object.keys(rows).sort().map((k) => [k, rows[k]]))).digest('hex').slice(0, 16);
const addedCount = Object.values(overlay.added).reduce((a, b) => a + b, 0);
const release = releases.filter((r) => !r.draft && !r.prerelease).sort((a, b) => String(b.published_at).localeCompare(String(a.published_at)))[0];
const needMaster = addedCount > 0 || overlay.changed.length > 0;
const needChart = !!release && release.tag_name !== local.source.chartdbRelease;
console.log(`來源：主資料 ${needMaster ? `新增 ${addedCount} 列、既有的改了 ${overlay.changed.length} 格 ← 有新版` : '和本機相同'}`);
console.log(`      譜面 ${release?.tag_name ?? '（沒有 Release）'}${needChart ? ' ← 有新版' : '（和本機相同）'}`);
if (flag('--check')) process.exit(0);
if (keptProblems.length) fail(`活動倍率表和來源對不上，這張表來源沒有給完整的，不能沿用舊的：\n  ${keptProblems.join('\n  ')}`);
if (!needMaster && !needChart) {
  console.log('\n已經是最新的，沒有下載任何東西。');
  const game = readJson(path.join(WEB_DATA, 'game.json'));
  const n = reportEvents(game, game.meta.rawVersion);
  if (Date.now() > gameTimeMs(eventAt({ game }, Date.now())?.endAt ?? '')) console.log('\n新活動已經開始、這裡卻還沒有它的資料：來源通常在遊戲更新後幾小時內跟上，晚一點再跑一次。');
  process.exit(n ? 3 : 0);
}

// ── 2. 下載、放進 data/raw/<版本>/ ──
let version = local.version;
const source = { ...local.source };
// 版本資料夾的名字：譜面庫標的遊戲版本；同一個遊戲版本又有新主資料時加上日期時間，不覆蓋舊的
const gameVersion = release?.tag_name?.match(/^chartdb-v([\d.]+)-([0-9a-f]{8})-/)?.slice(1).join('.') ?? local.version;
if (needMaster || compareVersions(gameVersion, local.version) > 0) {
  const now = new Date();
  version = compareVersions(gameVersion, local.version) > 0 ? gameVersion : `${local.version.split('-')[0]}-${today().replace(/-/g, '')}${p2(now.getHours())}${p2(now.getMinutes())}`;
  if (!safeRelPath(version) || version.includes('/')) fail(`版本號不正常：${JSON.stringify(version)}`);
  const dir = path.join(RAW, version, 'master');
  if (fs.existsSync(dir)) fail(`data/raw/${version} 已經存在，不覆蓋。`);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(localMaster)) if (/^[A-Za-z0-9_.-]+\.json$/.test(f)) fs.copyFileSync(path.join(localMaster, f), path.join(dir, f));
  for (const [table, list] of Object.entries(overlay.tables)) fs.writeFileSync(path.join(dir, `${table}.json`), JSON.stringify({ _allData: list }, null, 4) + '\n');
  const ver = readJson(path.join(localMaster, 'versions.json'));
  fs.writeFileSync(path.join(dir, 'versions.json'), JSON.stringify({ server: ver.server, areaId: ver.areaId, resourceVersion: gameVersion, masterVersion: `haneoka-${masterDigest}` }, null, 2) + '\n');
  console.log(`\n主資料 → data/raw/${version}/master（${Object.keys(overlay.tables).length} 張表用 Haneoka 更新，其餘沿用 ${local.version}）`);
  for (const [k, n] of Object.entries(overlay.added)) console.log(`  新增 ${k} ${n} 列`);
  const fields = {};
  for (const c of overlay.changed) (fields[`${c.table}.${c.field}`] ??= []).push(c);
  for (const [k, list] of Object.entries(fields)) console.log(`  改 ${k} ${list.length} 格（例：${list[0].key}：${JSON.stringify(list[0].before)?.slice(0, 40)} → ${JSON.stringify(list[0].after)?.slice(0, 40)}）`);
  source.masterSource = 'https://haneoka.org/api/v1/ (server=intl)';
  source.masterDigest = masterDigest;
  source.masterFetchedAt = today();
  source.masterBase = local.version; // API 沒給的表從這一版沿用
  source.chartdbFrom = local.chartFolder;
}
if (needChart) {
  const asset = release.assets?.find((a) => /\.tar\.zst$/.test(a.name));
  const manifestAsset = release.assets?.find((a) => a.name === 'manifest.json');
  if (!asset || !manifestAsset) fail(`譜面的 Release「${release.tag_name}」裡找不到 .tar.zst 或 manifest.json。來源的格式可能變了。`);
  if (!safeRelPath(asset.name) || asset.name.includes('/')) fail(`譜面壓縮檔的檔名不正常：${JSON.stringify(asset.name)}`);
  console.log(`\n下載譜面 ${release.tag_name}（${(asset.size / 1e6).toFixed(1)} MB）…`);
  const manifestBuf = await get(manifestAsset.browser_download_url, '下載譜面的 manifest');
  const pack = await get(asset.browser_download_url, '下載譜面');
  let manifest;
  try {
    manifest = JSON.parse(manifestBuf.toString('utf8'));
  } catch {
    fail('譜面的 manifest.json 不是 JSON。');
  }
  const sha = crypto.createHash('sha256').update(pack).digest('hex');
  if (manifest.pack?.sha256 && manifest.pack.sha256 !== sha) fail(`譜面壓縮檔的檢查碼跟 manifest 寫的不一樣（下載壞了或被換過）。再跑一次；還是這樣就不要用這一版。`);
  let files;
  try {
    files = untar(zlib.zstdDecompressSync(pack));
  } catch (e) {
    fail(`譜面的壓縮檔解不開（${e.message}）。`);
  }
  const keep = files.map((f) => ({ rel: safeRelPath(f.path), data: f.data })).filter((f) => f.rel && /\.json$/.test(f.rel));
  if (!keep.some((f) => f.rel === 'index.json') || keep.length < 100) fail(`譜面壓縮檔的內容跟以前不一樣（${keep.length} 個 JSON）。`);
  const dir = path.join(RAW, version, 'chartdb');
  fs.rmSync(dir, { recursive: true, force: true });
  for (const f of keep) {
    const p = path.join(dir, 'unpacked', f.rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, f.data);
  }
  fs.writeFileSync(path.join(dir, 'manifest.json'), manifestBuf);
  fs.writeFileSync(path.join(dir, asset.name), pack);
  console.log(`  ${keep.length} 個檔 → data/raw/${version}/chartdb/unpacked（譜面庫對應的遊戲版本 ${manifest.source?.catalogVersion ?? '?'}）`);
  source.chartdbRelease = release.tag_name;
  delete source.chartdbFrom;
}
source.downloadedAt = today();
fs.writeFileSync(path.join(RAW, version, 'SOURCE.json'), JSON.stringify(source, null, 2) + '\n');

// ── 3. 轉檔；失敗就用原本的版本轉回去 ──
const before = fs.existsSync(path.join(WEB_DATA, 'game.json')) ? readJson(path.join(WEB_DATA, 'game.json')) : null;
console.log('\n轉檔（tools/build-data.mjs）…');
const build = (v) => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'build-data.mjs'), v], { cwd: ROOT, encoding: 'utf8' });
const r = build(version);
if (r.status !== 0) {
  console.error((r.stdout + r.stderr).trim().split('\n').slice(-12).join('\n'));
  let restored = '';
  if (before?.meta?.rawVersion && before.meta.rawVersion !== version) {
    fs.rmSync(path.join(RAW, `${version}.failed`), { recursive: true, force: true }); // 上次失敗留下的
    fs.renameSync(path.join(RAW, version), path.join(RAW, `${version}.failed`)); // 不讓其他工具把轉不過的版本當成最新
    restored = build(before.meta.rawVersion).status === 0 ? `已經用原本的 ${before.meta.rawVersion} 轉回去，web/data 是原狀。下載的新資料留在 data/raw/${version}.failed。` : `而且用原本的版本也轉不回去——請執行 git checkout -- web/data 還原。`;
  }
  fail(`新資料轉檔失敗（上面是 build-data 的訊息）。多半是主資料的表格格式變了，或譜面庫和主資料對不上。${restored}\n把這段訊息貼給 Claude。`);
}
console.log(`  ${r.stdout.trim().split('\n').pop()}`);

// ── 4. 回報 ──
const game = readJson(path.join(WEB_DATA, 'game.json'));
let warnings = reportDiff(diffGame(before, game), game);
const missing = songsWithoutChart(game, WEB_DATA);
if (missing.length) console.log(`  ※ 還沒有 EXPERT 譜面的歌 ${missing.length} 首：${missing.map((s) => `〈${s.title}〉`).join('、')}（譜面庫還沒跟上；這幾首不會出現在排行裡）`);
warnings += reportEvents(game, version);
console.log(`\n接下來：從 OtoNote 匯出養成 JSON，雙擊 import-otonote.bat 更新帳號與推薦隊。帳號沒變時執行 node tools/refresh.mjs --skip-account --skip-data。見 docs/new-event.md。`);
process.exit(warnings ? 3 : 0);
