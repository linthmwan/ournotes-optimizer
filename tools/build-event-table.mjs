// 活動模式的全曲目總表：用 web/presets/my-account.json 產生 web/presets/event-table.json。
// 計算本體在 src/engine/event-table.js。公開範例或活動一變就重跑：
//   node tools/build-preset.mjs --example && node tools/build-event-table.mjs [活動ID] [--jobs N] [--out 路徑]
// 個人卡庫的總表由 tools/refresh.mjs（設 OURNOTES_PRESET_DIR）產生到 import/local-presets/，不走這裡的預設路徑。
// 活動 ID 省略時用「現在」的活動（eventAt）。也一起評估使用者 11-30 的活動隊（validation/2026-11-30-event.json），
// 方便看「目前的隊 vs 推薦隊」。
// --jobs N：用 N 個 worker_threads 同時算不同的歌（預設「核心數−1」；--jobs 1＝單執行緒，約 16 分鐘）。
//   每首歌的搜尋與節點預算都不變，所以結果與單執行緒完全相同（只有 ms、generatedAt 不同）。
// --out 路徑：寫到別處（預設 web/presets/event-table.json）。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import * as E from '../src/engine/index.js';
import { buildEventTableData, buildEventTableRow, assembleEventTable, buildEventChallenge, buildEventTrial } from '../src/engine/event-table.js';
import { findCard, findSnap } from './validation-lib.mjs';
import { assertExamplePreset, inExampleDir } from './preset-path.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const chartPath = (id) => path.join(ROOT, `web/data/charts/${id}/expert.json`);

if (isMainThread) await main();
else runWorker();

/** worker：收到 { i, id } 就算那一首，回傳 { i, row } */
function runWorker() {
  const { state, eventId, currentTeam } = workerData;
  const idx = E.createIndex(readJson('web/data/game.json'));
  const event = E.eventById(idx, eventId);
  const pairCache = { a: new Map() }; // 「卡×快照」綜合力的備忘表，不影響結果
  parentPort.on('message', ({ i, id }) => {
    const pc = E.prepareChart(idx, JSON.parse(fs.readFileSync(chartPath(id), 'utf8')));
    parentPort.postMessage({ i, row: buildEventTableRow(idx, state, idx.songs.get(id), pc, event, { currentTeam, pairCache }) });
  });
}

function parseArgs(argv) {
  const a = { eventId: null, jobs: Math.max(1, os.availableParallelism() - 1), out: 'web/presets/event-table.json' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--jobs') a.jobs = Number(argv[++i]);
    else if (argv[i] === '--out') a.out = argv[++i];
    else a.eventId = Number(argv[i]);
  }
  if (!Number.isInteger(a.jobs) || a.jobs < 1) throw new Error('--jobs 要是正整數');
  return a;
}

/** 平行算：每個 worker 一次拿一首，做完再拿下一首；結果依原本的歌曲順序放回 */
function computeParallel(state, event, currentTeam, ids, jobs, order) {
  return new Promise((resolve, reject) => {
    const rows = new Array(ids.length);
    const queue = order.slice();
    const workers = [];
    let done = 0;
    let failed = false;
    const finish = (err) => {
      failed = true;
      for (const w of workers) w.terminate();
      if (err) reject(err);
      else resolve(rows);
    };
    const feed = (w) => {
      if (!queue.length) return;
      const i = queue.shift();
      w.postMessage({ i, id: ids[i] });
    };
    for (let k = 0; k < Math.min(jobs, ids.length); k++) {
      const w = new Worker(new URL(import.meta.url), { workerData: { state, eventId: event.id, currentTeam } });
      workers.push(w);
      w.on('message', ({ i, row }) => {
        rows[i] = row;
        done++;
        process.stdout.write(`\r${done}/${ids.length}`);
        if (done === ids.length) finish(null);
        else feed(w);
      });
      w.on('error', (e) => !failed && finish(e));
      w.on('exit', (code) => !failed && code !== 0 && finish(new Error(`worker 結束碼 ${code}`)));
      feed(w);
    }
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const game = readJson('web/data/game.json');
  const idx = E.createIndex(game);
  const dir = process.env.OURNOTES_PRESET_DIR || path.join(ROOT, 'web/presets');
  const preset = JSON.parse(fs.readFileSync(path.join(dir, 'my-account.json'), 'utf8'));
  const event = args.eventId ? E.eventById(idx, args.eventId) : E.eventAt(idx);
  if (!event) throw new Error('找不到活動');

  const v = readJson('validation/2026-11-30-event.json');
  const t = v.teams['活動隊（play-1～3）'];
  const currentTeam = { leaderSlot: t.leaderSlot - 1, slots: t.slots.map((s) => ({ cardId: findCard(game, s.card.character, s.card.title).id, snapId: findSnap(game, s.snap.title).id })) };
  const opts = {
    version: game.meta?.builtAt,
    currentTeam,
    source: `由 tools/build-event-table.mjs 依 web/presets/my-account.json 產生（活動 ${event.id}〈${event.name}〉）。current＝使用者 2026-11-30 的活動隊。`,
  };

  const ids = game.songs.filter((s) => s.charts?.expert && fs.existsSync(chartPath(s.id))).map((s) => s.id);
  const outPath = process.env.OURNOTES_PRESET_DIR && !process.argv.includes('--out')
    ? path.join(dir, 'event-table.json') : path.resolve(ROOT, args.out);
  // 讀取的資料夾或輸出檔在 web/presets/（公開倉庫）裡時，只接受公開範例（--out 指回 web/presets 也算）
  if (inExampleDir(ROOT, dir) || inExampleDir(ROOT, outPath)) {
    try { assertExamplePreset(preset, 'build-event-table'); } catch (e) { console.error(e.message); process.exit(1); }
  }
  let out;
  if (args.jobs === 1) {
    const songs = ids.map((id) => ({ song: idx.songs.get(id), pc: E.prepareChart(idx, JSON.parse(fs.readFileSync(chartPath(id), 'utf8'))) }));
    out = await buildEventTableData(idx, preset.state, songs, event, { ...opts, onProgress: (d, n) => process.stdout.write(`\r${d}/${n}`) });
  } else {
    // 派工順序：上一次總表裡耗時長的歌先算（只影響派工、不影響結果），避免最後只剩一個 worker 在跑長的歌
    let prevMs = new Map();
    for (const p of [outPath, path.join(ROOT, 'web/presets/event-table.json')]) {
      try {
        prevMs = new Map(JSON.parse(fs.readFileSync(p, 'utf8')).songs.map((r) => [r.id, r.ms]));
        break;
      } catch {}
    }
    const order = ids.map((_, i) => i).sort((a, b) => (prevMs.get(ids[b]) ?? Infinity) - (prevMs.get(ids[a]) ?? Infinity) || a - b);
    const t0 = Date.now();
    const rows = await computeParallel(preset.state, event, currentTeam, ids, args.jobs, order);
    const loadChart = (id) => (fs.existsSync(chartPath(id)) ? E.prepareChart(idx, JSON.parse(fs.readFileSync(chartPath(id), 'utf8'))) : null);
    const trial = buildEventTrial(idx, preset.state, event, loadChart);
    const challenge = buildEventChallenge(idx, preset.state, event, loadChart);
    out = assembleEventTable(rows, preset.state, event, { ...opts, trial, challenge }, Date.now() - t0);
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(out));
  process.stdout.write('\n');
  console.log(`wrote ${path.relative(ROOT, outPath)}：${out.songs.length} 首（pt 證明最佳 ${out.stats.provenPoint}、獎章證明最佳 ${out.stats.provenItem}），${args.jobs} 個執行緒，耗時 ${out.stats.ms} ms`);
  if (out.trial) console.log(`試煉樂曲：${out.trial.songs.map((s) => `〈${s.title}〉${Math.round(s.mean).toLocaleString('en-US')}`).join('、')}；合計 ${Math.round(out.trial.total).toLocaleString('en-US')}`);
  if (out.challenge) console.log(`挑戰演出（消耗 200 時每場）：${out.challenge.songs.map((s) => `〈${s.title}〉pt ${Math.round(s.point).toLocaleString('en-US')}、獎章 ${Math.round(s.item).toLocaleString('en-US')}`).join('；')}`);
  const top = (key, n = 8) => out.songs.filter((r) => r[key]).sort((a, b) => b[key].value - a[key].value).slice(0, n);
  for (const key of ['point', 'item']) {
    console.log(key === 'point' ? '每場期望活動 pt（不含加速）前幾名：' : '每場期望活動獎章（不含加速）前幾名：');
    for (const r of top(key)) console.log(`  ${r.title}（Lv${r.level}）${r[key].value.toFixed(1)}${r[key].proven ? '' : '（未證明）'}  加成 ${r[key].bonus.point / 100}%/${r[key].bonus.item / 100}%  目前的隊 ${(key === 'point' ? r.current?.valuePoint : r.current?.valueItem)?.toFixed(1)}`);
  }
}
