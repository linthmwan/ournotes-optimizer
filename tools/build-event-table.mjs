// 活動模式的全曲目總表：用 web/presets/my-account.json 產生 web/presets/event-table.json。
// 計算本體在 src/engine/event-table.js。帳號資料或活動一變就重跑：
//   node tools/build-preset.mjs && node tools/build-event-table.mjs [活動ID]（約 20 分鐘）
// 活動 ID 省略時用「現在」的活動（eventAt）。也一起評估使用者 11-30 的活動隊（validation/2026-11-30-event.json），
// 方便看「目前的隊 vs 推薦隊」。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../src/engine/index.js';
import { buildEventTableData } from '../src/engine/event-table.js';
import { findCard, findSnap } from './validation-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const game = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/game.json'), 'utf8'));
const idx = E.createIndex(game);
const preset = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/presets/my-account.json'), 'utf8'));
const event = process.argv[2] ? E.eventById(idx, Number(process.argv[2])) : E.eventAt(idx);
if (!event) throw new Error('找不到活動');

const v = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation/2026-11-30-event.json'), 'utf8'));
const t = v.teams['活動隊（play-1～3）'];
const currentTeam = { leaderSlot: t.leaderSlot - 1, slots: t.slots.map((s) => ({ cardId: findCard(game, s.card.character, s.card.title).id, snapId: findSnap(game, s.snap.title).id })) };

const songs = game.songs
  .filter((s) => s.charts?.expert && fs.existsSync(path.join(ROOT, `web/data/charts/${s.id}/expert.json`)))
  .map((s) => ({ song: idx.songs.get(s.id), pc: E.prepareChart(idx, JSON.parse(fs.readFileSync(path.join(ROOT, `web/data/charts/${s.id}/expert.json`), 'utf8'))) }));
const out = await buildEventTableData(idx, preset.state, songs, event, {
  currentTeam,
  source: `由 tools/build-event-table.mjs 依 web/presets/my-account.json 產生（活動 ${event.id}〈${event.name}〉）。current＝使用者 2026-11-30 的活動隊。`,
  onProgress: (d, n) => process.stdout.write(`\r${d}/${n}`),
});
fs.writeFileSync(path.join(ROOT, 'web/presets/event-table.json'), JSON.stringify(out));
process.stdout.write('\n');
console.log(`wrote web/presets/event-table.json：${out.songs.length} 首（pt 證明最佳 ${out.stats.provenPoint}、獎章證明最佳 ${out.stats.provenItem}），耗時 ${out.stats.ms} ms`);
const top = (key, n = 8) => out.songs.filter((r) => r[key]).sort((a, b) => b[key].value - a[key].value).slice(0, n);
for (const key of ['point', 'item']) {
  console.log(key === 'point' ? '每場期望活動 pt（不含加速）前幾名：' : '每場期望活動獎章（不含加速）前幾名：');
  for (const r of top(key)) console.log(`  ${r.title}（Lv${r.level}）${r[key].value.toFixed(1)}${r[key].proven ? '' : '（未證明）'}  加成 ${r[key].bonus.point / 100}%/${r[key].bonus.item / 100}%  目前的隊 ${(key === 'point' ? r.current?.valuePoint : r.current?.valueItem)?.toFixed(1)}`);
}
