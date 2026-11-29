// 計算引擎的對外介面。瀏覽器（web/）與 Node 測試（tests/）共用。
export { createIndex, cardLabel, snapLabel, STAT_NAMES, DIFFICULTIES, levelLimit, snapLevelLimit, maxRank, maxSnapRank, maxAwake } from './gamedata.js';
export { emptyState, defaultAccount, resolveCard, resolveSnap, ownedCardIds, ownedSnapIds } from './state.js';
export { computeTeamPower, cardBaseStats, mulRateF32, tgwRate, snapPercents, totalRankBonus, BREAKDOWN_KEYS, TYPE_LINK_BASE } from './power.js';
export { prepareChart, estimateScore, liveSkillRates, snapLiveEffects, windowRange } from './score.js';
export { estimateGekisouScore } from './gekisou.js';
export { evaluateTeam, optimizeTeam, assignSnapsExact, emptyTeam, LEADER_SLOT } from './optimize.js';
export { stateFingerprint } from './fingerprint.js';
export { LEADER_STAT_EFFECTS, LIVE_EFFECTS, SNAP_EFFECTS } from './skills.js';
export { estimateWithJudgements, evaluateBreaks, applyBreaks, lifeAtSkills, judgeMixOf, longestRun } from './breaks.js';
