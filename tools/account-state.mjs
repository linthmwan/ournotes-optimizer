// 由帳號抄錄（持有卡、快照）＋第一份隊伍抄錄裡的帳號資料（角色等級、樂團道具）組出完整的持有狀態。
//
// 抄錄檔：
// - 2026-11-28-account-{cards,snaps}-raw.tsv：全部持有卡與快照（基準）。
// - 之後的 YYYY-MM-DD-account-{cards,snaps}-raw[-HHMM].tsv：只列有變動或新增的卡／快照，依日期（同一天再依時刻）順序覆蓋基準（舊觀察值不改）。
// - YYYY-MM-DD-account-levels.json：帳號層級（T.G.W RANK、角色等級、樂團道具）。同一天之後又有新的觀察，另存
//   YYYY-MM-DD-account-levels-HHMM.json（HHMM＝錄影時刻），依「沒有時刻的先、再依時刻」順序套用，舊檔不改。
// asOf：只套用到這個日期（含）為止的變動檔，'YYYY-MM-DD-HHMM' 則到那個時刻（含）為止；省略＝全部套用（現況）。用舊的觀察值驗證時傳 '2026-11-28'。
import fs from 'node:fs';
import path from 'node:path';
import { parseAccountCardsTsv, parseAccountSnapsTsv } from './parse-account-raw.mjs';
import { validationToState, findCharacter } from './validation-lib.mjs';

const BASE_DATE = '2026-11-28';

/**
 * validation/ 裡基準日之後的帳號變動檔，依（日期、時刻）排序：[{ date, time, cardsFile?, snapsFile?, levelsFiles? }]。
 * 檔名：YYYY-MM-DD-account-{cards-raw,snaps-raw,levels}[-HHMM].{tsv,json}；沒有 -HHMM 的排在同一天最前面。
 * 同一天又截了一次（帳號在那之後又升級）就另存帶時刻的檔，不覆蓋原本的。
 * asOf：'YYYY-MM-DD'＝到那一天為止（含那天全部）；'YYYY-MM-DD-HHMM'＝到那一天的那個時刻為止（含）。
 */
export function accountDeltaFiles(root, asOf) {
  const dir = path.join(root, 'validation');
  const [, asOfDate, asOfTime] = asOf ? /^(\d{4}-\d{2}-\d{2})(?:-(\d{4}))?$/.exec(asOf) ?? [] : [];
  if (asOf && !asOfDate) throw new Error(`asOf 要是 YYYY-MM-DD 或 YYYY-MM-DD-HHMM：${asOf}`);
  const byKey = new Map();
  for (const f of fs.readdirSync(dir)) {
    const m = f.match(/^(\d{4}-\d{2}-\d{2})-account-(cards|snaps)-raw(?:-(\d{4}))?\.tsv$/) ?? f.match(/^(\d{4}-\d{2}-\d{2})-account-(levels)(?:-(\d{4}))?\.json$/);
    if (!m || m[1] <= BASE_DATE) continue;
    const time = m[3] ?? '';
    if (asOfDate && (m[1] > asOfDate || (m[1] === asOfDate && asOfTime !== undefined && time > asOfTime))) continue;
    const key = `${m[1]}-${time}`;
    const e = byKey.get(key) ?? { date: m[1], time };
    if (m[2] === 'levels') e.levelsFiles = [path.join('validation', f)];
    else e[`${m[2]}File`] = path.join('validation', f);
    byKey.set(key, e);
  }
  return [...byKey.values()].sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
}

const cardEntry = (r) => ({ owned: true, level: r.level, awake: r.awake, rank: r.rank, ...(r.liveSkillLevel ? { liveSkillLevel: r.liveSkillLevel } : {}), ...(r.gekisouLevel ? { gekisouSkillLevel: r.gekisouLevel } : {}) });
const snapEntry = (r) => ({ owned: true, level: r.level, rank: r.rank });

export function buildAccountState(game, root, { tgwCardRank, asOf, otonote = true } = {}) {
  // 指定歷史日期時仍依當日抄錄重播，現況優先使用通過比對的本機快照。
  // otonote: false＝不看本機 OtoNote 快照，只用 validation 抄錄（tools/build-preset.mjs 重建公開範例時用）。
  const latest = path.join(root, 'validation', 'otonote-account.json');
  if (otonote && !asOf && fs.existsSync(latest)) {
    const { state, exportedAt } = JSON.parse(fs.readFileSync(latest, 'utf8'));
    if (!state?.cards || !state.snaps || !state.account || !exportedAt) throw new Error('OtoNote 本機快照格式錯誤');
    return { state, exportedAt, asOf: exportedAt.slice(0, 10), cards: [], snaps: [], deltaCards: [], deltaSnaps: [], levelChanges: [] };
  }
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
  // 帳號層級的變動（YYYY-MM-DD-account-levels[-HHMM].json：T.G.W RANK、角色等級、樂團道具；依日期、時刻覆蓋，來源寫在檔案裡）
  const levelChanges = [];
  for (const d of deltas) for (const levelsFile of d.levelsFiles ?? []) {
    const L = JSON.parse(rd(levelsFile));
    if (L.tgwCardRank != null) state.account.tgwCardRank = L.tgwCardRank;
    for (const [name, rank] of Object.entries(L.characterRanks ?? {})) {
      const ch = findCharacter(game, name);
      if (!ch) throw new Error(`${levelsFile}：找不到角色 ${name}`);
      state.account.characterRanks[ch.id] = rank;
    }
    for (const [name, lv] of Object.entries(L.bandItemLevels ?? {})) {
      const item = game.account.bandItems.find((b) => b.name.replace(/\s+/g, '') === name.replace(/\s+/g, ''));
      if (!item) throw new Error(`${levelsFile}：找不到樂團道具 ${name}`);
      state.account.bandItemLevels[item.id] = lv;
    }
    levelChanges.push({ date: d.date, file: levelsFile });
  }
  return { state, cards, snaps, deltaCards, deltaSnaps, levelChanges, asOf: deltas.length ? deltas[deltas.length - 1].date : BASE_DATE };
}
