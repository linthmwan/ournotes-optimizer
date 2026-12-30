// 把 web/data/game.json 建成查詢用的索引。純函式，瀏覽器與 Node 共用。

export const STAT_NAMES = ['表演', '技巧', '形象'];
export const DIFFICULTIES = ['easy', 'normal', 'hard', 'expert'];

/** @param {any} game web/data/game.json 的內容 */
export function createIndex(game) {
  const byId = (arr) => new Map(arr.map((x) => [x.id, x]));
  // 技能對象可能用「持有某類演出技能」或「持有某類激奏技能」篩選成員，先把這兩個屬性掛到卡片上
  for (const c of game.cards) {
    c.liveSkillCategories = game.skills.live[c.liveSkillId]?.categories ?? [];
    c.gekisouMissionType = game.skills.gekisou[c.gekisouSkillId]?.missionType ?? 0;
  }
  return {
    game,
    cards: byId(game.cards),
    snaps: byId(game.snaps),
    songs: byId(game.songs),
    characters: byId(game.characters),
    bands: byId(game.bands),
    types: byId(game.types),
    bandItems: byId(game.account.bandItems),
    skills: game.skills,
    curves: game.curves,
    scoring: game.scoring,
    account: game.account,
  };
}

export const maxAwake = () => 5;
// 突破上限只看資料表，每次補齊養成都要查。以表物件為鍵，換一份新資料時自動重算。
const topRanks = new WeakMap();
function topRank(table, group) {
  let byGroup = topRanks.get(table);
  if (!byGroup) topRanks.set(table, byGroup = new Map());
  if (!byGroup.has(group)) byGroup.set(group, Math.max(...Object.keys(table[group]).map(Number)));
  return byGroup.get(group);
}
export const maxRank = (idx, card) => topRank(idx.curves.cardRank, card.rankGroup);
export const maxSnapRank = (idx, snap) => topRank(idx.curves.snapRank, snap.rankGroup);
export const levelLimit = (idx, card, awake) => idx.curves.cardLevelLimit[card.rarityCode]?.[awake] ?? idx.curves.cardLevel[card.levelGroup].length;
export const snapLevelLimit = (idx, snap, rank) => idx.curves.snapRank[snap.rankGroup]?.[rank]?.limitLevel ?? idx.curves.snapLevel[snap.levelGroup].length;

/** 卡片顯示名稱，例如「高松燈［我們現在就在這裡］」 */
export function cardLabel(idx, card) {
  const ch = idx.characters.get(card.characterId);
  return `${ch?.name ?? '?'}［${card.title}］`;
}
export function snapLabel(idx, snap) {
  return `${snap.name}［${snap.title}］`;
}
