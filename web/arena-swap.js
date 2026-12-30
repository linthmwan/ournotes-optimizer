import { arenaSong, computeTeamPower, estimateGekisouScore, optimizeGekisouTeam, resolveCard, resolveSnap, MISSION_NAMES } from '../src/engine/index.js?v=20261230-7';
import { teamBand } from '../src/engine/score.js?v=20261230-7';
import { evalCondition } from '../src/engine/skills.js?v=20261230-7';
import { slotDetails } from './workbench-model.js?v=20261230-7';

// 部分原始技能文字含未替換的參數，依試算使用的效果與觸發條件顯示。
const duration = e => e.seconds == null || e.seconds >= 9999 ? '整段' : e.seconds + ' 秒';
const chance = e => e.condition?.find(c => c.type === 4011)?.values[0];
function cardEffect(e) {
  const combo = e.trigger?.condition?.find(c => c.type === 7005)?.values[0];
  const when = combo ? '激奏 COMBO 達 ' + combo + ' 以上' : duration(e);
  switch (e.type) {
    case 12000: return '激奏 COMBO 獲得量 +' + e.value + ' · ' + when;
    case 13000: return 'JUST 獲得量 +' + e.value + ' · ' + when;
    case 13002: return '每 ' + e.cumulative.values[0] + ' 個 JUST，獲得量 +' + e.value + '，最多 ' + e.cumulative.max + ' 次';
    case 11001: return 'LUCK 抽選量條累積量 +' + e.value / 100 + '% · ' + when;
    case 11002: return '抽中 LUCKY RUSH 時獲得 ' + e.value + ' LUCK pt';
    case 11003: return '開始時有 ' + chance(e) + '% 機率獲得 ' + e.value / 100 + '% 抽選量條';
    case 3004: return 'BAD 以下的 LIFE 損失減少 ' + e.value / 100 + '% · ' + when;
  }
}

export function arenaSlotDetails(idx, state, team, lifeAtActivation = 1000, song) {
  const teamBandId = teamBand(idx, team.slots);
  return slotDetails(idx, state, team, song).map(d => {
    if (d.empty) return d;
    const { card, gekisouSkillLevel: level } = resolveCard(idx, state, d.cardId);
    const skill = idx.skills.gekisou[card.gekisouSkillId];
    const effects = skill?.levels[level]?.effects ?? [];
    const lines = effects.flatMap(e => {
      const life = [...(e.condition ?? []), ...(e.trigger?.condition ?? [])].filter(c => c.type === 2001);
      if (!evalCondition(life, { lifeAtActivation }) ||
          !evalCondition(e.condition?.filter(c => c.type === 3001), { teamBandId })) return [];
      const text = cardEffect(e);
      return text ? [(life.length ? 'LIFE ' + lifeAtActivation + ' · ' : '') + text] : [];
    });
    d.arenaSkill = { name: MISSION_NAMES[skill?.missionType] || '激奏', level,
      assumed: state.cards?.[d.cardId]?.gekisouSkillLevel == null };
    d.skillText = [skill?.name, ...lines].filter(Boolean).join('｜');
    if (d.snap) {
      const info = arenaSnapInfo(idx, state, card, d.snapId, song);
      d.snap.skillLevels = info.levels;
      d.snap.effects = info.details;
      d.snap.guard = info.guard;
      d.snap.skillText = [...info.details, ...(d.snap.typeLink ? ['屬性連結'] : [])].join('\n');
      d.snap.activeText = info.text;
    }
    return d;
  });
}

// 依實際突破等級和裝備者的樂團判斷，不能把同一技能的兩個條件分支相加。
export function arenaSnapInfo(idx, state, member, snapId, song) {
  if (snapId == null) return { text: '', guard: false };
  const { snap, rank } = resolveSnap(idx, state, snapId);
  const levels = idx.curves.snapRank[snap.rankGroup][rank].gekisouSkillLevels;
  let guard = false;
  const details = [];
  const effects = snap.gekisouSkillIds.map((id, i) => {
    const skill = idx.skills.gekisouSnap[id];
    const candidates = skill?.levels[levels[i] ?? 1]?.effects ?? [];
    const e = candidates.find(effect => evalCondition(effect.condition?.filter(c => c.type !== 4011), { member, song }) === true);
    if (e?.type === 12004) guard = true;
    for (const candidate of candidates) {
      const band = candidate.condition?.find(c => c.type === 5000 || c.type === 4013);
      const label = band && !band.negate ? idx.bands.get(band.targets[0].bandId)?.name + (band.type === 4013 ? '樂曲' : '') : '一般';
      const prefix = band ? label + (candidate === e ? '（生效中）' : '') + ' · ' : '';
      details.push(prefix + describeSnapEffect(skill, candidate));
    }
    return e && describeSnapEffect(skill, e);
  }).filter(Boolean);
  const labels = member?.type === snap.type ? [...effects, '屬性連結'] : effects;
  return { text: labels.join(' · '), guard, effects, details,
    levels: [...new Set(snap.gekisouSkillIds.map((_, i) => levels[i] ?? 1))] };
}

function describeSnapEffect(skill, e) {
    if (e.type === 12004) {
      const hits = e.targets.some(t => t.judgement === 2) ? 'MISS／BAD' : 'MISS';
      return '防斷激奏 COMBO · ' + hits + ' 最多 ' + e.limitCount + ' 次 · ' + duration(e);
    }
    if (e?.type === 4004) return 'JUST 判定範圍 +' + e.value / 100 + '% · ' + duration(e);
    if (e?.type === 2001) return '每 ' + e.cumulative.values[0] + ' 次 ' + MISSION_NAMES[skill.missionType] + ' 分數 +' + e.value / 100 + '% · 最高 +' + e.maxValue / 100 + '%';
    if (e?.type === 2000) return 'LUCKY RUSH 期間分數 +' + e.value / 100 + '%';
    if (e?.type === 11003) return '抽中 NO LUCK 時抽選量條 +' + e.value / 100 + '% · 最多 1 次';
    if (e?.type === 11005) return chance(e) + '% 機率保證 ' + (e.value === 3 ? 'SUPER LUCKY' : 'LUCKY') + ' 以上 · 最多 ' + e.limitCount + ' 次';
    if (e?.type === 12006) return '激奏 COMBO · ' + (e.targets.some(t => t.judgement === 3) ? 'GOOD／' : '') + 'GREAT 轉 PERFECT · 最多 ' + e.limitCount + ' 次';
    if (e?.type === 13005) return '每 ' + e.trigger.condition.find(c => c.type === 1030).values[0] + ' 次 PERFECT，之後的 PERFECT 轉 JUST · 最多 ' + e.limitCount + ' 次';
    return skill?.name;
}

// 不同名次也會影響挑戰成績相同時的排序。兩排假設相同時只搜尋一次。
export function optimizeArenaRows(idx, state, source, pc, opts) {
  const result = optimizeGekisouTeam(idx, state, source, pc, opts);
  if (opts.challengeRanks?.some((n, i) => n !== opts.ranks[i])) {
    result.challenge = optimizeGekisouTeam(idx, state, source, pc, { ...opts, ranks: opts.challengeRanks }).challenge;
  }
  return result;
}

// 手動隊沿用該排推薦隊的三區名次。
export function rescoreArenaTeam(idx, state, source, pc, opts, recommended, team) {
  if (pc.musicId !== source.id) throw new Error('樂曲與譜面不符');
  const song = arenaSong(idx, source, opts);
  if (team.slots.some(s => idx.cards.get(s.cardId)?.bandId !== opts.bandId)) {
    throw new Error('激奏舞台只能選擇同團角色');
  }
  const power = computeTeamPower(idx, state, team, song);
  const score = estimateGekisouScore(idx, state, team, pc, power, {
    ...opts, missions: song.gekisouMissions, ranks: recommended.score.ranks,
  });
  return { team, power: power.total, score };
}

// 站位移動時交換整組，保留中間的隊長格與每張角色卡原有的快照。
export function swapArenaMembers(team, from, to) {
  if (from === to || !team.slots[from] || !team.slots[to]) return team;
  const slots = team.slots.slice();
  [slots[from], slots[to]] = [slots[to], slots[from]];
  return { ...team, slots };
}

export function sameLineup(team, other) {
  return team.leaderSlot === other.leaderSlot && team.slots.every(({ cardId, snapId }, i) =>
    cardId === other.slots[i].cardId && snapId === other.slots[i].snapId);
}
