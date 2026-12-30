// 挑戰演出的推薦隊：對目前活動的每一首挑戰樂曲，活動 pt 和獎章優先，同收益取最高平均分。
// 用法：node tools/challenge-teams.mjs [--perfect 0.98] [--cost 1600] [--difficulty expert] [--event 活動ID]
// 活動省略時用「現在」的活動（期間內的；沒有就用最近一個已開始的）。
// 帳號資料：有本機個人卡庫（import/local-presets/my-account.json）就用它，沒有才用公開範例（web/presets/my-account.json）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../src/engine/index.js';
import { optimizeChallengeTeam, describeChallengeTeam, evaluateChallengeTeam } from '../src/engine/challenge-optimize.js';
import { accountPresetPath, presetLabel } from './preset-path.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const perfectRate = Number(arg('perfect', 1));
const cost = Number(arg('cost', 200));
const difficulty = arg('difficulty', 'expert');
const game = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/game.json'), 'utf8'));
const idx = E.createIndex(game);
const presetFile = accountPresetPath(ROOT);
const preset = JSON.parse(fs.readFileSync(presetFile, 'utf8'));
const state = preset.state;
console.log(`帳號：${presetLabel(preset)}（${path.relative(ROOT, presetFile)}）`);
const eventArg = arg('event', null);
const event = eventArg ? E.eventById(idx, Number(eventArg)) : E.eventAt(idx);
if (!event) {
  console.error(eventArg ? `沒有活動 ${eventArg}。資料裡有的：${game.events.map((e) => e.id).join('、')}` : '資料裡沒有任何已開始的活動。');
  process.exit(1);
}
const ch = (id) => game.characters.find((c) => c.id === id)?.name.split(' / ').pop();
const n = (v) => Math.round(v).toLocaleString('en-US');
const pctOf = (v) => `${(v / 100).toFixed(0)}%`;

console.log(`活動 ${event.id}〈${event.name}〉的挑戰演出（${difficulty.toUpperCase()}、PERFECT 率 ${perfectRate * 100}%、消耗 ${cost} 挑戰 pt）`);
if (!eventArg && Date.now() > E.gameTimeMs(event.endAt)) console.log(`※ 這個活動已經在 ${event.endAt} 結束，下一期的資料還沒有。先跑 node tools/update-data.mjs。`);
console.log('');
for (const cm of event.challengeMusics ?? []) {
  const song = idx.songs.get(cm.songId);
  const file = path.join(ROOT, `web/data/charts/${cm.songId}/${difficulty}.json`);
  if (!fs.existsSync(file)) {
    console.log(`〈${song.title}〉沒有 ${difficulty} 譜面資料，跳過。\n`);
    continue;
  }
  const pc = E.prepareChart(idx, JSON.parse(fs.readFileSync(file, 'utf8')));
  const r = optimizeChallengeTeam(idx, state, event, cm.songId, pc, { perfectRate, cost });
  if (!r.team) { console.log(song.title, r.notes.join(' ')); continue; }
  const e = r.eval;
  console.log(`■〈${song.title}〉 ${r.scoreProven ? '✔ 收益與平均分均已證明最佳' : r.proven ? '收益已達上限，平均分尚未證明最佳' : '△ 不保證最佳'}（${r.stats.ms} ms）`);
  for (const m of describeChallengeTeam(idx, state, r.team, event)) {
    console.log(`  ${m.isLeader ? '★' : ' '} ${m.card.rarity.padEnd(3)} ${ch(m.card.characterId)}［${m.card.title}］ pt +${pctOf(m.point)}　／　${m.snap ? `${m.snap.rarity}［${m.snap.title}］ 獎章 +${pctOf(m.item)}` : '（沒裝快照）'}`);
  }
  console.log(`  加成：pt +${pctOf(e.bonus.point)}、獎章 +${pctOf(e.bonus.item)}（帳號能拿到的最高：+${pctOf(r.maxBonus.point)}、+${pctOf(r.maxBonus.item)}）`);
  console.log(`  綜合力 ${n(e.power.total)}，平均分 ${n(e.average)}，120 種技能順序的分數 ${n(e.minScore)}～${n(e.maxScore)}`);
  console.log(`  最高評價門檻 ${n(e.topNeed)}：最低分數高出 ${(e.margin * 100).toFixed(1)}%；評價機率 ${e.rankProbs.map((p) => `${p.name} ${(p.p * 100).toFixed(0)}%`).join('、')}`);
  console.log(`  每場期望：活動 pt ${n(e.expected.point)}、獎章 ${n(e.expected.item)}`);
  for (const note of r.notes) console.log(`  ※ ${note}`);
  console.log('');
}
