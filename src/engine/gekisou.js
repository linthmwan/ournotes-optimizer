// 激奏舞台試算。名次是外部情境，挑戰成績與區間得分分開計算。
// 公式來源、抽樣假設與驗證範圍見 docs/gekisou.md。
import { resolveCard, resolveSnap } from './state.js';
import { evalCondition } from './skills.js?v=20261229-1';
import { estimateScoreForOrder, teamBand, lowerBound, SKILL_ORDERS } from './score.js?v=20261229-1';
import { prepareLuck } from './gekisou-luck.js';
import { cardLabel } from './gamedata.js';

export const MISSION_NAMES = ['', 'COMBO', 'LUCK', 'JUST'];
const COMBO = 1, LUCK = 2, JUST = 3;
const clamp = v => Math.max(0, Math.min(1, v));

export function missionPattern(m) {
  if (m?.length !== 3 || !m.every(x => [1, 2, 3].includes(x))) return 0;
  return [0, 1, 3, 2][new Set(m).size];
}

// 技能類型直接讀技能本身。部分技能的觸發條件只有 LIFE／COMBO，沒有 mission target。
function slotEffects(idx, state, slot, life, missions, warnings, unsupported, teamBandId, song) {
  const rc = resolveCard(idx, state, slot.cardId);
  const member = rc.card;
  const out = [];
  function append(skill, level) {
    if (!skill?.levels[level]) { unsupported.push('缺少激奏技能資料'); return; }
    if (!missions.includes(skill.missionType)) return;
    for (const e of skill.levels[level].effects) {
      const trigger = e.trigger?.condition ?? [];
      const cond = [...(e.condition ?? []).filter(c => c.type !== 4011), ...trigger.filter(c => c.type === 2001)];
      const ok = evalCondition(cond, { member, lifeAtActivation: life, teamBandId, song });
      if (ok === null) unsupported.push('未支援的條件 ' + skill.name);
      if (!ok || [3004, 12004].includes(e.type)) continue; // 假設全連
      if (![12000, 12006, 13000, 13002, 13005, 4004, 11001, 11002, 11003, 11005, 2000, 2001].includes(e.type)) {
        unsupported.push('激奏效果 ' + e.type);
        continue;
      }
      out.push({
        type: e.type, mission: skill.missionType, value: e.value, ms: (e.seconds ?? Infinity) * 1000,
        threshold: trigger.find(c => c.type === 7005)?.values[0] ?? 0,
        every: e.cumulative?.values[0] ?? trigger.find(c => c.type === 1030)?.values[0] ?? 1,
        max: e.maxValue ?? Infinity, limit: e.cumulative?.max ?? e.limitCount ?? Infinity,
        chance: (e.condition?.find(c => c.type === 4011)?.values[0] ?? 100) / 100,
        onMiss: trigger.some(c => c.type === 7000 && c.values[0] === 0),
      });
    }
  }
  const cardSkill = idx.skills.gekisou[member.gekisouSkillId];
  if (missions.includes(cardSkill?.missionType) && state.cards?.[slot.cardId] && state.cards[slot.cardId].gekisouSkillLevel == null) {
    warnings.push(cardLabel(idx, member) + ' 缺激奏技能等級，暫用 Lv.5');
  }
  append(cardSkill, rc.gekisouSkillLevel);
  if (slot.snapId) {
    const rs = resolveSnap(idx, state, slot.snapId);
    const levels = idx.curves.snapRank[rs.snap.rankGroup][rs.rank].gekisouSkillLevels;
    rs.snap.gekisouSkillIds.forEach((id, i) => append(idx.skills.gekisouSnap[id], levels[i] ?? 1));
  }
  return out;
}

function prepareSection(idx, pc, k, mission, perfect, justRate) {
  const [start, end] = pc.feverMs[k];
  const lo = lowerBound(pc.t, start), hi = lowerBound(pc.t, end);
  if (hi <= lo || (k && start < pc.feverMs[k - 1][1])) throw new Error('激奏區間為空或重疊');
  const luck = mission === LUCK ? prepareLuck(idx.scoring, pc, { start, lo, hi }, perfect) : null;
  const combo = idx.scoring.combo[1];
  const greatLoss = 1 - idx.scoring.judgementPercent[4] / 100;
  const justUp = idx.scoring.judgementPercent[6] / 100 - 1;
  return function section(all) {
    const effects = all.filter(e => e.mission === mission);
    const factor = new Float64Array(hi - lo).fill(1);
    const up = new Float64Array(hi - lo);
    let points = 0;
    if (luck) {
      const r = luck(effects);
      for (let j = 0; j < up.length; j++) up[j] = r.chances[j] * r.bonus;
      return { lo, factor, up, points: r.points };
    }
    const boosts = effects.filter(e => e.type === 2001);
    const gains = effects.filter(e => e.type === 12000 || e.type === 13000);
    const stacks = effects.filter(e => e.type === 13002);
    const timing = effects.filter(e => e.type === 4004);
    const converts = effects.filter(e => e.type === 13005);
    const protection = effects.reduce((n, e) => n + (e.type === 12006 ? e.limit : 0), 0);
    let steps = 0, comboBonus = 0, rawJust = 0, justBase = 0, perfects = 0, converted = 0;
    for (let i = lo; i < hi; i++) {
      const j = i - lo, elapsed = pc.t[i] - start;
      let gain = 1;
      for (const e of gains) if (elapsed < e.ms && points >= e.threshold) gain += e.value;
      for (const e of boosts) {
        const count = mission === COMBO ? points : rawJust;
        up[j] += Math.min(e.max, e.value * Math.floor(count / e.every)) / 10000;
      }
      if (mission === COMBO) {
        while (steps < combo.length && combo[steps][0] <= points) comboBonus += combo[steps++][1];
        factor[j] = 1 + Math.min(1, comboBonus);
        up[j] += greatLoss * Math.min(1 - perfect, protection / (hi - lo));
        points += Math.floor(gain);
      } else {
        // 假設 PERFECT 窗內的時間誤差均勻。加寬效果只作用在有效秒數內。
        let width = 1, available = 0;
        for (const e of timing) if (elapsed < e.ms) width += e.value / 10000;
        for (const e of converts) available += Math.min(e.limit, Math.floor(perfects / e.every));
        let q = perfect * clamp(justRate * width);
        const convert = Math.min(perfect - q, Math.max(0, available - converted));
        converted += convert;
        q += convert;
        perfects += perfect - q;
        factor[j] = 1 + q * justUp / (1 - greatLoss * (1 - perfect));
        rawJust += q;
        justBase += q * gain;
        for (const e of stacks) gain += e.value * Math.min(e.limit, Math.floor(justBase / e.every));
        points += q * gain;
      }
    }
    return { lo, factor, up, points };
  };
}

// 同一首歌的搜尋共用單格技能與抽選快取。讓每格各跑五個時間窗再除以五，
// 可直接取得 120 種順序平均的逐顆技能分。只在最終名次加成處取整。
export function createGekisouEvaluator(idx, state, pc, opts = {}) {
  const missions = opts.missions ?? idx.songs.get(pc.musicId)?.gekisouMissions;
  const ranks = opts.ranks ?? [1, 1, 1];
  const table = idx.scoring.gekisouRankBonus[missionPattern(missions)];
  if (!table || pc.feverMs.length !== 3) throw new Error('需要三段激奏區間與有效的挑戰類型');
  if (ranks.length !== 3 || !ranks.every(r => Number.isInteger(r) && r >= 1 && r <= 5)) throw new Error('每區名次應為 1～5');
  const rankPercents = ranks.map((r, k) => table[k][r - 1]);
  const perfect = clamp(opts.perfectRate ?? 1);
  const jm = perfect + (1 - perfect) * idx.scoring.judgementPercent[4] / 100;
  const c = idx.scoring.noteScoreFactor * pc.levelFactor / pc.divisor;
  const sections = missions.map((m, k) => prepareSection(idx, pc, k, m, perfect, clamp(opts.justRate ?? 0.3)));
  const cache = new Map();
  const settings = { perfectRate: perfect, lifeAtActivation: opts.lifeAtActivation ?? 1000 };
  const song = idx.songs.get(pc.musicId);
  function pair(slot, teamBandId) {
    const key = slot.cardId + ':' + slot.snapId + ':' + teamBandId;
    if (cache.has(key)) return cache.get(key);
    const trace = new Float64Array(pc.n);
    const normal = estimateScoreForOrder(idx, state, { slots: [slot] }, pc, { total: 1 / c }, { ...settings, teamBandId }, [0,0,0,0,0], trace);
    const { warnings, unsupported } = normal;
    const effects = slotEffects(idx, state, slot, settings.lifeAtActivation, missions, warnings, unsupported, teamBandId, song);
    const data = { trace, extra: normal.rawTotal - normal.rawNoSkill, effects, warnings, unsupported };
    cache.set(key, data);
    return data;
  }
  return (team, power, orderRange = false) => {
    const teamBandId = teamBand(idx, team.slots);
    const pairs = team.slots.filter(s => s.cardId).map(s => pair(s, teamBandId));
    const effects = pairs.flatMap(p => p.effects);
    const curves = sections.map(section => section(effects));
    const unit = power.total * c;
    function run(order) {
      let trace, normal;
      if (order) {
        trace = new Float64Array(pc.n);
        normal = estimateScoreForOrder(idx, state, team, pc, { total: 1 / c }, settings, order, trace).rawTotal;
      } else {
        normal = pc.prefix[pc.n] * jm + pairs.reduce((s, p) => s + p.extra, 0) / 5;
      }
      let play = normal;
      const sectionScores = curves.map(({ lo, factor, up }) => {
        let sum = 0;
        for (let j = 0; j < factor.length; j++) {
          const i = lo + j;
          let skill = 0;
          if (trace) skill = trace[i];
          else for (const p of pairs) skill += p.trace[i] / 5;
          const plain = pc.wc[i] * jm + skill;
          const boosted = factor[j] * (plain + pc.wc[i] * jm * up[j]);
          sum += boosted;
          play += boosted - plain;
        }
        return sum * unit;
      });
      const sectionBonuses = sectionScores.map((x, i) => Math.floor(x * rankPercents[i] / 100));
      const bonus = sectionBonuses.reduce((sum, x) => sum + x, 0);
      return { total: Math.round(play * unit) + bonus, bonus, play: Math.round(play * unit),
        sectionBonuses, sectionScores: sectionScores.map(Math.round), normalScore: Math.round(normal * unit) };
    }
    const out = {
      ...run(), missions, ranks, rankPercents, points: curves.map(r => r.points),
      warnings: [...new Set(pairs.flatMap(p => p.warnings))],
      unsupported: [...new Set([...(power.unsupported ?? []), ...pairs.flatMap(p => p.unsupported)])],
    };
    if (orderRange) {
      const runs = SKILL_ORDERS.all.map(run);
      const range = f => ({ min: Math.min(...runs.map(f)), max: Math.max(...runs.map(f)) });
      out.range = { total: range(r => r.total), play: range(r => r.play), section: range(r => r.sectionScores.reduce((a,b) => a+b, 0)) };
    }
    return out;
  };
}

export function estimateGekisouScore(idx, state, team, pc, power, opts = {}) {
  return createGekisouEvaluator(idx, state, pc, opts)(team, power, opts.orderRange);
}
