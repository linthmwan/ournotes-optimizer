// 計算引擎的對外介面。瀏覽器（web/）與 Node 測試（tests/）共用。
export { createIndex, cardLabel, snapLabel, STAT_NAMES, DIFFICULTIES, levelLimit, snapLevelLimit, maxRank, maxSnapRank, maxAwake } from './gamedata.js';
export { emptyState, defaultAccount, resolveCard, resolveSnap, ownedCardIds, ownedSnapIds } from './state.js';
export { computeTeamPower, cardBaseStats, mulRateF32, tgwRate, snapPercents, totalRankBonus, BREAKDOWN_KEYS, TYPE_LINK_BASE } from './power.js';
export { prepareChart, estimateScore, liveSkillRates, snapLiveEffects, windowRange } from './score.js';
export { estimateGekisouScore, DEFAULT_JUST_RATE, MISSION_NAMES } from './gekisou.js';
export { arenaRuleAt, arenaSong, optimizeGekisouTeam } from './gekisou-optimize.js';
export { evaluateTeam, optimizeTeam, assignSnapsExact, emptyTeam, LEADER_SLOT } from './optimize.js';
export { stateFingerprint } from './fingerprint.js';
export { LEADER_STAT_EFFECTS, LIVE_EFFECTS, SNAP_EFFECTS } from './skills.js';
export { estimateWithJudgements, evaluateBreaks, applyBreaks, lifeAtSkills, judgeMixOf, longestRun } from './breaks.js';
export { eventAt, eventById, gameTimeMs, teamEventBonus, cardEventBonus, snapEventBonus, scoreRankOf, scoreRankThreshold, scoreRankName, liveBoostRate, liveEventReward, challengeBoostRate, challengeEventReward, teamStatBonus, challengeSong, challengeTeamPower, EVENT_BONUS } from './event.js';
export { optimizeEventTeam, evaluateEventTeam, teamOrderScores, objectiveValue, EVENT_OBJECTIVES } from './event-optimize.js';
export { buildEventTableData } from './event-table.js';
export { optimizeChallengeTeam, evaluateChallengeTeam, describeChallengeTeam } from './challenge-optimize.js';
