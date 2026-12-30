// 試煉樂曲的高分隊：對目前活動的每一首試煉樂曲，找「分數」最高的隊伍（試煉樂曲的報酬看三首最高分的總和）。
// 用法：node tools/trial-teams.mjs [--perfect 1] [--difficulty expert] [--event 活動ID] [--pool 28] [--current "卡:快照,卡:快照,…|隊長第幾格"]
// 帳號資料：有本機個人卡庫（import/local-presets/my-account.json）就用它，沒有才用公開範例（web/presets/my-account.json）。
//
// 算法：
//   - 綜合力：和挑戰演出同一套（一般算法＋每一格的活動能力值加成；歌曲屬性用試煉樂曲自己的設定）。
//     2026-12-09 用〈影色舞〉的樂團確認畫面對過，綜合力和九項明細完全相同（validation/2026-12-09-event8-trial-power.json）。
//   - 分數：和一般演出同一套，取 120 種技能發動順序的平均。
//   - 找法：先用綜合力挑候選（每張卡、每張快照單獨的強度取前 --pool 名），再反覆「換一張卡／換一張快照／兩格快照對調／換隊長」，
//     只要平均分數變高就換，直到換不動為止；從幾個不同的起點各做一次，取最好的。**不保證是最佳解**。
//     （一支隊伍算一次不到 1 毫秒，整個過程一兩秒。）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../src/engine/index.js';
import { optimizeTrialTeam } from '../src/engine/trial-optimize.js';
import { accountPresetPath, presetLabel } from './preset-path.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const perfectRate = Number(arg('perfect', 1));
const difficulty = arg('difficulty', 'expert');
const POOL = Number(arg('pool', 28));
const game = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/game.json'), 'utf8'));
const idx = E.createIndex(game);
const presetFile = accountPresetPath(ROOT);
const preset = JSON.parse(fs.readFileSync(presetFile, 'utf8'));
const state = preset.state;
console.log(`帳號：${presetLabel(preset)}（${path.relative(ROOT, presetFile)}）`);
const eventArg = arg('event', null);
const event = eventArg ? E.eventById(idx, Number(eventArg)) : E.eventAt(idx);
if (!event) {
  console.error('資料裡沒有這個活動。');
  process.exit(1);
}
const ch = (id) => game.characters.find((c) => c.id === id)?.name.split(' / ').pop();
const n = (v) => Math.round(v).toLocaleString('en-US');
const tag = (x) => (x?.provisional ? '（新）' : '');

export { optimizeTrialTeam };

function parseTeam(text) {
  const [slots, leader] = text.split('|');
  return { leaderSlot: Number(leader) - 1, slots: slots.split(',').map((p) => ({ cardId: Number(p.split(':')[0]), snapId: Number(p.split(':')[1]) })) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const trial = event.trialMusics ?? [];
  console.log(`活動 ${event.id}〈${event.name}〉的試煉樂曲（${difficulty.toUpperCase()}、PERFECT 率 ${perfectRate * 100}%；分數是 120 種技能順序的平均）`);
  if (event.provisional) console.log('※ 這一期用的是暫定資料（從遊戲畫面抄的）。新卡、新快照各自的加成 % 還沒在畫面上對過。');
  if (!trial.length) console.log('這個活動沒有試煉樂曲。');
  const current = arg('current', null) ? parseTeam(arg('current')) : null;
  let total = 0;
  for (const m of trial) {
    if (!m.songId) {
      console.log(`\n■〈${m.title}〉：${m.note ?? '沒有資料'}，跳過。`);
      continue;
    }
    const song = idx.songs.get(m.songId);
    const file = path.join(ROOT, `web/data/charts/${m.songId}/${difficulty}.json`);
    if (!fs.existsSync(file)) {
      console.log(`\n■〈${song.title}〉沒有 ${difficulty} 譜面資料，跳過。`);
      continue;
    }
    const pc = E.prepareChart(idx, JSON.parse(fs.readFileSync(file, 'utf8')));
    const t0 = Date.now();
    // 兩輪：先在強度前 POOL 名裡找，再把找到的隊當起點、用全部的卡和快照繼續換（第二輪不會比第一輪差）
    const r1 = optimizeTrialTeam(idx, state, event, m.songId, pc, { perfectRate, pool: POOL, seedTeams: current ? [current] : [] });
    const r = optimizeTrialTeam(idx, state, event, m.songId, pc, { perfectRate, pool: 9999, seedTeams: [r1.team] });
    r.evals += r1.evals;
    total += r.mean;
    const stat = E.teamStatBonus(idx, state, r.team, event).slots;
    console.log(`\n■〈${song.title}〉 平均 ${n(r.mean)}（${n(r.min)}～${n(r.max)}），綜合力 ${n(r.power)}　［試了 ${r.evals} 支隊伍，${((Date.now() - t0) / 1000).toFixed(1)} 秒；不保證最佳］`);
    r.team.slots.forEach((s, i) => {
      const c = idx.cards.get(s.cardId);
      const sn = idx.snaps.get(s.snapId);
      console.log(`  ${i === r.team.leaderSlot ? '★' : ' '} ${c.rarity.padEnd(3)} ${ch(c.characterId)}［${c.title}］${tag(c)} 能力值 +${stat[i].card / 100}%　／　${sn ? `${sn.rarity}［${sn.title}］${tag(sn)} 能力值 +${stat[i].snap / 100}%` : '（沒裝快照）'}`);
    });
    if (current) {
      const c = r.score(current);
      console.log(`  對照（--current 那一隊）：平均 ${n(c.mean)}（${n(c.min)}～${n(c.max)}），綜合力 ${n(c.power)}`);
    }
  }
  console.log(`\n有譜面的幾首合計（平均）：${n(total)}`);
}
