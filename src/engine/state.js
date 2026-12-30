// 玩家持有狀態：預設「全卡池、全部滿等滿突破」，可以逐張覆寫。

import { levelLimit, maxAwake, maxRank, maxSnapRank, snapLevelLimit } from './gamedata.js?v=20261230-7';

/**
 * 玩家狀態格式（存 localStorage／匯出 JSON 都用這個）：
 * {
 *   version: 1,
 *   cards: { [cardId]: { owned?: boolean, level?: number, awake?: number, rank?: number, liveSkillLevel?: number } },
 *   snaps: { [snapId]: { owned?: boolean, level?: number, rank?: number } },
 *   account: { bandItemLevels: { [bandItemId]: number }, characterRanks: { [characterId]: number }, tgwCardRank: number },
 *   defaults: { cardsOwned: boolean, snapsOwned: boolean }   // 沒有個別設定的卡要不要算持有
 * }
 * 沒寫到的欄位一律用「滿等滿突破」補上。
 */
export function emptyState() {
  return {
    version: 1,
    cards: {},
    snaps: {},
    account: { bandItemLevels: {}, characterRanks: {}, tgwCardRank: 0 },
    defaults: { cardsOwned: true, snapsOwned: true },
  };
}

/** 帳號層級的預設值：樂團道具全部 0 級、角色等級 1、T.G.W CARD 0（=沒有加成）。 */
export function defaultAccount() {
  return { bandItemLevels: {}, characterRanks: {}, tgwCardRank: 0 };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** 取得一張卡實際使用的養成狀態（補齊預設值並夾在合法範圍內）。 */
export function resolveCard(idx, state, cardId) {
  const card = idx.cards.get(cardId);
  const o = state?.cards?.[cardId] ?? {};
  const awake = clamp(o.awake ?? maxAwake(), 1, maxAwake());
  const rank = clamp(o.rank ?? maxRank(idx, card), 1, maxRank(idx, card));
  const lvMax = levelLimit(idx, card, awake);
  return {
    card,
    owned: o.owned ?? state?.defaults?.cardsOwned ?? true,
    level: clamp(o.level ?? lvMax, 1, lvMax),
    awake,
    rank,
    liveSkillLevel: clamp(o.liveSkillLevel ?? 5, 1, 5),
    gekisouSkillLevel: clamp(o.gekisouSkillLevel ?? 5, 1, 5),
    // 有填這張卡的其他養成資料、卻沒填演出技能 Lv → 用預設 Lv.5，分數要提醒（mvp-assumptions C8）
    liveSkillLevelAssumed: state?.cards?.[cardId] != null && o.liveSkillLevel == null,
  };
}

export function resolveSnap(idx, state, snapId) {
  const snap = idx.snaps.get(snapId);
  const o = state?.snaps?.[snapId] ?? {};
  const rank = clamp(o.rank ?? maxSnapRank(idx, snap), 1, maxSnapRank(idx, snap));
  const lvMax = snapLevelLimit(idx, snap, rank);
  return {
    snap,
    owned: o.owned ?? state?.defaults?.snapsOwned ?? true,
    level: clamp(o.level ?? lvMax, 1, lvMax),
    rank,
  };
}

export function ownedCardIds(idx, state) {
  return [...idx.cards.keys()].filter((id) => resolveCard(idx, state, id).owned);
}
/** 不同角色的人數（同一角色不能重複上場，少於 5 人就無法組隊）。 */
export const characterCount = (idx, cardIds) => new Set(cardIds.map((id) => idx.cards.get(id).characterId)).size;
/** 持有的卡涵蓋幾位不同角色。 */
export const ownedCharacterCount = (idx, state) => characterCount(idx, ownedCardIds(idx, state));
export const TOO_FEW_CHARACTERS = '持有的角色少於 5 人，無法組隊';
export function ownedSnapIds(idx, state) {
  return [...idx.snaps.keys()].filter((id) => resolveSnap(idx, state, id).owned);
}
