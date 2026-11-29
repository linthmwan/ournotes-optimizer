// 解析 validation/*-account-cards-raw.tsv（團員詳情逐張抄錄）→ [{ row, card, level, awake, rank, liveSkillLevel, gekisouLevel, stats, problems }]
import { findCard } from './validation-lib.mjs';

const RARITY = { R: 2, SR: 3, SSR: 4, BD: 20 };
const TYPE = { 紅: 1, 藍: 2, 綠: 3, 橙: 4, 紫: 5 };
const num = (s) => (s === '' || s == null ? undefined : Number(s));

export function parseAccountCardsTsv(game, text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue;
    const f = line.split('\t');
    const [no, rarity, type, character, title, lv, lvMax, awake, rank, live, gek, pfm, tec, vis, total] = f;
    const card = findCard(game, character, title);
    const problems = [];
    if (!card) problems.push(`找不到卡片 ${character}［${title}］`);
    else {
      if (card.rarityCode !== RARITY[rarity]) problems.push(`稀有度不符：抄 ${rarity}，資料 ${card.rarity}`);
      if (card.type !== TYPE[type]) problems.push(`屬性不符：抄 ${type}，資料 ${card.type}`); // 屬性圖示很小，抄錄可能看錯；以資料為準
    }
    const stats = [num(pfm), num(tec), num(vis)];
    if (stats[0] + stats[1] + stats[2] !== num(total)) problems.push(`三項加總 ≠ 綜合力`);
    rows.push({ no: Number(no), character, title, card, level: num(lv), levelMax: num(lvMax), awake: num(awake), rank: num(rank), liveSkillLevel: num(live), gekisouLevel: num(gek), stats, problems });
  }
  return rows;
}

/** 快照抄錄（validation/*-account-snaps-raw.tsv）→ [{ no, title, snap, level, levelMax, rank, percents(萬分比), skillLevel, problems }] */
import { findSnap } from './validation-lib.mjs';
export function parseAccountSnapsTsv(game, text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue;
    const [no, rarity, title, name, lv, lvMax, p, t, v, skillLv] = line.split('\t');
    const snap = findSnap(game, title) ?? findSnapLoose(game, title, name);
    const problems = [];
    let rank;
    if (!snap) problems.push(`找不到快照 ${name}［${title}］`);
    else {
      if (snap.rarity !== rarity) problems.push(`稀有度不符：抄 ${rarity}，資料 ${snap.rarity}`);
      // 開放上限（突破）由「Lv 上限」反推
      const ranks = game.curves.snapRank[snap.rankGroup];
      rank = Number(Object.keys(ranks).find((r) => ranks[r].limitLevel === Number(lvMax)));
      if (!rank) problems.push(`Lv 上限 ${lvMax} 對不到開放上限`);
      else if (ranks[rank].skillLevels[0] !== Number(skillLv)) problems.push(`演出支援 Lv 不符：抄 ${skillLv}，資料 ${ranks[rank].skillLevels[0]}`);
    }
    const bp = (s) => Math.round(Number(s) * 100);
    rows.push({ no: Number(no), title, name, snap, level: Number(lv), levelMax: Number(lvMax), rank, percents: [bp(p), bp(t), bp(v)], skillLevel: Number(skillLv), problems });
  }
  return rows;
}

// 標題被畫面截斷（結尾「…」）或抄錯一兩個字時：用開頭比對，且只接受唯一的候選
function findSnapLoose(game, title, name) {
  const n = (s) => String(s).replace(/\s+/g, '').replace(/[～~〜…]+/g, '');
  const head = n(title).slice(0, Math.max(3, n(title).length - 2));
  const cands = game.snaps.filter((s) => n(s.title).startsWith(head));
  return cands.length === 1 ? cands[0] : undefined;
}
