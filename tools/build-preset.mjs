// 由遊戲畫面抄錄（validation/*.json）產生介面的「載入我的帳號」預設檔。
// 用法：node tools/build-preset.mjs [validation 檔] → web/presets/my-account.json
// 格式與介面的「匯出 JSON」相同：{ state, team, options }，另加 _about 說明。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validationToState } from './validation-lib.mjs';
import { buildAccountState } from './account-state.mjs';
import { makePreset } from './otonote.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = process.argv[2] || path.join(ROOT, 'validation', '2026-11-28-mygo-team.json');
const game = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/game.json'), 'utf8'));
const v = JSON.parse(fs.readFileSync(src, 'utf8'));
const { team, problems } = validationToState(game, v, { otherCardsOwned: false });
// 持有資料：帳號全部持有卡與快照（account-cards-raw.tsv / account-snaps-raw.tsv）＋角色等級、樂團道具、T.G.W RANK 15
const acct = buildAccountState(game, ROOT, { tgwCardRank: 15 });
const { state } = acct;
for (const r of [...acct.cards, ...acct.snaps, ...acct.deltaCards, ...acct.deltaSnaps]) if (!r.card && !r.snap) problems.push(`對應不到：${r.character ?? r.name}［${r.title}］`);
// 變動檔的數值檢查（稀有度、三項加總、開放上限）也要過；屬性看圖示抄，不符時以資料為準（同 11-28 那份）
for (const r of [...acct.deltaCards, ...acct.deltaSnaps]) for (const p of r.problems) if (!p.startsWith('屬性不符')) problems.push(`${r.date} 變動檔：${r.character ?? r.name}［${r.title}］${p}`);
if (problems.length) {
  console.error('對應不到的項目：\n' + problems.join('\n'));
  process.exit(1);
}
// 預設檔不帶 detailOverride：介面一律由主資料計算，使用者改等級時數字才會跟著變
team.slots = team.slots.map((s) => ({ cardId: s.cardId, snapId: s.snapId }));
const out = acct.exportedAt ? makePreset(acct, { team }) : {
  _about:
    `由 ${path.basename(src)} 產生（${new Date().toISOString().slice(0, 10)}）。` +
    `包含：25 位角色等級、25 個樂團道具等級、T.G.W CARD RANK ${state.account.tgwCardRank}（套用到 ${acct.asOf} 為止的帳號變動檔）、` +
    `帳號全部持有的成員卡（${Object.keys(state.cards).length} 張）與快照（${Object.keys(state.snaps).length} 張）的養成狀態（validation/2026-11-28-account-*-raw.tsv，套用到 ${acct.asOf} 為止的變動檔），以及 Mygo 綜合力隊伍。沒列到的卡片與快照為「未持有」。`,
  state,
  team,
  options: {},
};
const dir = path.join(ROOT, 'web', 'presets');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'my-account.json'), JSON.stringify(out, null, 2));
console.log(`wrote web/presets/my-account.json：${Object.keys(state.cards).length} 張卡、${Object.keys(state.snaps).length} 張快照、${Object.keys(state.account.characterRanks).length} 位角色、${Object.keys(state.account.bandItemLevels).length} 個道具`);
