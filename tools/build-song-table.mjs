// 全曲目最佳隊伍總表（一般演出、EXPERT）：用 web/presets/my-account.json 的持有資料產生 web/presets/song-table.json。
// 計算本體在 src/engine/songtable.js（介面的「重新計算總表」也用同一份）。公開範例（validation 抄錄 → 預設檔）一變就重跑：
//   node tools/build-preset.mjs --example && node tools/build-song-table.mjs
// 個人卡庫的總表由本機登入／離線匯入流程（tools/refresh.mjs，設 OURNOTES_PRESET_DIR）產生到 import/local-presets/，不走這裡的預設路徑。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../src/engine/index.js';
import { buildSongTableData } from '../src/engine/songtable.js';
import { assertExamplePreset, inExampleDir } from './preset-path.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const game = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/game.json'), 'utf8'));
const idx = E.createIndex(game);
const dir = process.env.OURNOTES_PRESET_DIR || path.join(ROOT, 'web/presets');
const preset = JSON.parse(fs.readFileSync(path.join(dir, 'my-account.json'), 'utf8'));
// 讀寫的資料夾在 web/presets/（公開倉庫）裡時，只接受公開範例
if (inExampleDir(ROOT, dir)) {
  try { assertExamplePreset(preset, 'build-song-table'); } catch (e) { console.error(e.message); process.exit(1); }
}

const songs = game.songs
  .filter((s) => s.charts?.expert && fs.existsSync(path.join(ROOT, `web/data/charts/${s.id}/expert.json`)))
  .map((s) => ({ song: idx.songs.get(s.id), pc: E.prepareChart(idx, JSON.parse(fs.readFileSync(path.join(ROOT, `web/data/charts/${s.id}/expert.json`), 'utf8'))) }));
const out = await buildSongTableData(idx, preset.state, songs, { source: '由 tools/build-song-table.mjs 依 web/presets/my-account.json 產生。' });
fs.writeFileSync(path.join(dir, 'song-table.json'), JSON.stringify(out));
const n = out.songs.length;
console.log(`wrote web/presets/song-table.json：${n} 首（已證明最佳 ${out.stats.proven}）、候選隊伍 ${out.stats.candidates}、卡組 ${out.stats.cardSets}，耗時 ${out.stats.ms} ms`);
console.log('只存 k 隊（嚴格：卡＋隊長＋快照都固定）');
for (const x of out.saved.strict) console.log(`  k=${x.k}  平均損失 ${x.meanLossPct}%  最大 ${x.maxLossPct}%  2%以內 ${x.songsWithin2pct}/${n}  各隊首數 ${x.songsPerTeam.join('/')}`);
console.log('只存 k 組卡（隊長與快照每首可換）');
for (const x of out.saved.cardSet) console.log(`  k=${x.k}  平均損失 ${x.meanLossPct}%  最大 ${x.maxLossPct}%  2%以內 ${x.songsWithin2pct}/${n}  各組首數 ${x.songsPerTeam.join('/')}`);
console.log(`建議 k = ${out.saved.recommendedK}，最少 k = ${out.saved.minimalK}`);
