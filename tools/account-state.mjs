// 由帳號抄錄（持有卡、快照）＋第一份隊伍抄錄裡的帳號資料（角色等級、樂團道具）組出完整的持有狀態。
//
// 抄錄檔：
// - 2026-11-28-account-{cards,snaps}-raw.tsv：全部持有卡與快照（基準）。
// - 之後的 YYYY-MM-DD-account-{cards,snaps}-raw.tsv：只列有變動或新增的卡／快照，依日期順序覆蓋基準（舊觀察值不改）。
// asOf：只套用到這個日期（含）為止的變動檔；省略＝全部套用（現況）。用舊的觀察值驗證時傳 '2026-11-28'。
import fs from 'node:fs';
import path from 'node:path';
import { parseAccountCardsTsv, parseAccountSnapsTsv } from './parse-account-raw.mjs';
import { validationToState, findCharacter } from './validation-lib.mjs';

const BASE_DATE = '2026-11-28';

/** validation/ 裡基準之後的變動檔：[{ date, cardsFile?, snapsFile? }]，依日期排序 */
export function accountDeltaFiles(root, asOf) {
  const dir = path.join(root, 'validation');
  const byDate = new Map();
  for (const f of fs.readdirSync(dir)) {
    const m = f.match(/^(\d{4}-\d{2}-\d{2})-account-(cards|snaps)-raw\.tsv$/) ?? f.match(/^(\d{4}-\d{2}-\d{2})-account-(levels)\.json$/);
    if (!m || m[1] <= BASE_DATE || (asOf && m[1] > asOf)) continue;
    const e = byDate.get(m[1]) ?? { date: m[1] };
    e[`${m[2]}File`] = path.join('validation', f);
    byDate.set(m[1], e);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

const cardEntry = (r) => ({ owned: true, level: r.level, awake: r.awake, rank: r.rank, ...(r.liveSkillLevel ? { liveSkillLevel: r.liveSkillLevel } : {}), ...(r.gekisouLevel ? { gekisouSkillLevel: r.gekisouLevel } : {}) });
const snapEntry = (r) => ({ owned: true, level: r.level, rank: r.rank });

export function buildAccountState(game, root, { tgwCardRank, asOf } = {}) {
  const rd = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  const v1 = JSON.parse(rd('validation/2026-11-28-mygo-team.json'));
  const { state } = validationToState(game, v1);
  const cards = parseAccountCardsTsv(game, rd(`validation/${BASE_DATE}-account-cards-raw.tsv`));
  const snaps = parseAccountSnapsTsv(game, rd(`validation/${BASE_DATE}-account-snaps-raw.tsv`));
  state.cards = {};
  state.snaps = {};
  for (const r of cards) if (r.card) state.cards[r.card.id] = cardEntry(r);
  for (const r of snaps) if (r.snap) state.snaps[r.snap.id] = snapEntry(r);
  // 變動檔（基準之後）：同一張卡／快照以較新的為準
  const deltaCards = [];
  const deltaSnaps = [];
  const deltas = accountDeltaFiles(root, asOf);
  for (const d of deltas) {
    if (d.cardsFile) for (const r of parseAccountCardsTsv(game, rd(d.cardsFile))) {
      deltaCards.push({ ...r, date: d.date });
      // 變動檔裡空白的欄位（例：激奏技能 Lv 沒看清楚）沿用之前的值
      if (r.card) state.cards[r.card.id] = { ...(state.cards[r.card.id] ?? {}), ...cardEntry(r) };
    }
    if (d.snapsFile) for (const r of parseAccountSnapsTsv(game, rd(d.snapsFile))) {
      deltaSnaps.push({ ...r, date: d.date });
      if (r.snap) state.snaps[r.snap.id] = snapEntry(r);
    }
  }
  state.defaults = { cardsOwned: false, snapsOwned: false };
  if (tgwCardRank !== undefined) state.account.tgwCardRank = tgwCardRank;
  // 帳號層級的變動（YYYY-MM-DD-account-levels.json：T.G.W RANK、角色等級、樂團道具；依日期覆蓋，來源寫在檔案裡）
  const levelChanges = [];
  for (const d of deltas) {
    if (!d.levelsFile) continue;
    const L = JSON.parse(rd(d.levelsFile));
    if (L.tgwCardRank != null) state.account.tgwCardRank = L.tgwCardRank;
    for (const [name, rank] of Object.entries(L.characterRanks ?? {})) {
      const ch = findCharacter(game, name);
      if (!ch) throw new Error(`${d.levelsFile}：找不到角色 ${name}`);
      state.account.characterRanks[ch.id] = rank;
    }
    for (const [name, lv] of Object.entries(L.bandItemLevels ?? {})) {
      const item = game.account.bandItems.find((b) => b.name.replace(/\s+/g, '') === name.replace(/\s+/g, ''));
      if (!item) throw new Error(`${d.levelsFile}：找不到樂團道具 ${name}`);
      state.account.bandItemLevels[item.id] = lv;
    }
    levelChanges.push({ date: d.date, file: d.levelsFile });
  }
  return { state, cards, snaps, deltaCards, deltaSnaps, levelChanges, asOf: deltas.length ? deltas[deltas.length - 1].date : BASE_DATE };
}
