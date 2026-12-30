// 計算引擎的對外介面。瀏覽器（web/）與 Node 測試（tests/）共用。
export { createIndex, cardLabel, snapLabel, STAT_NAMES, DIFFICULTIES, levelLimit, snapLevelLimit, maxRank, maxSnapRank, maxAwake } from './gamedata.js?v=20261230-7';
export { emptyState, defaultAccount, resolveCard, resolveSnap, ownedCardIds, ownedSnapIds, ownedCharacterCount, TOO_FEW_CHARACTERS } from './state.js?v=20261230-7';
export { computeTeamPower, cardBaseStats, mulRateF32, tgwRate, snapPercents, totalRankBonus, BREAKDOWN_KEYS, TYPE_LINK_BASE } from './power.js?v=20261230-7';
export { prepareChart, estimateScore, liveSkillRates, snapLiveEffects, windowRange } from './score.js?v=20261230-7';
export { estimateGekisouScore, DEFAULT_JUST_RATE, MISSION_NAMES } from './gekisou.js?v=20261230-7';
export { arenaRuleAt, arenaSong, optimizeGekisouTeam } from './gekisou-optimize.js?v=20261230-7';
export { evaluateTeam, optimizeTeam, assignSnapsExact, emptyTeam, LEADER_SLOT } from './optimize.js?v=20261230-7';
export { stateFingerprint } from './fingerprint.js?v=20261230-7';
export { LEADER_STAT_EFFECTS, LIVE_EFFECTS, SNAP_EFFECTS } from './skills.js?v=20261230-7';
export { estimateWithJudgements, evaluateBreaks, applyBreaks, lifeAtSkills, judgeMixOf, longestRun } from './breaks.js?v=20261230-7';
export { eventAt, eventById, gameTimeMs, teamEventBonus, cardEventBonus, snapEventBonus, scoreRankOf, scoreRankThreshold, scoreRankName, liveBoostRate, liveEventReward, challengeBoostRate, challengeEventReward, teamStatBonus, challengeSong, challengeTeamPower, EVENT_BONUS } from './event.js?v=20261230-7';
export { optimizeEventTeam, evaluateEventTeam, teamOrderScores, objectiveValue, EVENT_OBJECTIVES } from './event-optimize.js?v=20261230-7';
export { buildEventTableData } from './event-table.js?v=20261230-7';
export { optimizeChallengeTeam, evaluateChallengeTeam, describeChallengeTeam } from './challenge-optimize.js?v=20261230-7';
