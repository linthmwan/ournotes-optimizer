// 激奏舞台試算。名次是外部情境，挑戰成績與區間得分分開計算。
// 公式來源、抽樣假設與驗證範圍見 docs/gekisou.md。
import { resolveCard, resolveSnap } from './state.js?v=20261230-7';
import { evalCondition } from './skills.js?v=20261230-7';
import { estimateScoreForOrder, teamBand, lowerBound, upperBound, SKILL_ORDERS } from './score.js?v=20261230-7';
import { prepareLuck } from './gekisou-luck.js?v=20261230-7';
import { cardLabel } from './gamedata.js?v=20261230-7';

export const MISSION_NAMES = ['', 'COMBO', 'LUCK', 'JUST'];
const COMBO = 1, LUCK = 2, JUST = 3;
const clamp = v => Math.max(0, Math.min(1, v));

// 沒有擴窗時 ±2ms 內算 JUST，擴窗以這個基準相乘（實測 +300% 是 ±8ms，9ms 起都沒中）。判定以整數毫秒計，邊界取中間值。
const JUST_MS = 2;
/** 未擴窗的 JUST 率。取自 2026-12-23 兩場實打（擴窗 +300% 命中 41%）換算，約等於時間誤差標準差 16ms。 */
export const DEFAULT_JUST_RATE = 0.13;

/** 時間誤差取常態分布，傳回擴窗倍率 → JUST 率。baseRate 是未擴窗時的命中率。 */
export function justRateCurve(baseRate) {
  const base = clamp(baseRate);
  if (base === 0 || base === 1) return () => base;
  let a = 0, b = 6;
  for (let i = 0; i < 50; i++) { const m = (a + b) / 2; if (within(m) < base) a = m; else b = m; }
  return width => within(a * (JUST_MS * width + 0.5) / (JUST_MS + 0.5));
}
// 標準常態落在 ±z 內的機率（Abramowitz & Stegun 7.1.26，誤差小於 2e-7）
function within(z) {
  const x = z / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
  return 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
}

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
  const lo = lowerBound(pc.t, start), hi = upperBound(pc.t, end);
  // 挑戰計數含結束時間上的那組判定；開始時間上的那組，COMBO 有算，JUST 沒有（六區實打都是 0）。區間得分不含開始時間上的那組判定，含結束時間上的那組（BONUS 反推的整數得分，見 docs/gekisou.md）。
  const skip = upperBound(pc.t, start) - lo;
  if (hi <= lo || (k && start < pc.feverMs[k - 1][1])) throw new Error('激奏區間為空或重疊');
  const luck = mission === LUCK ? prepareLuck(idx.scoring, pc, { start, lo, hi: lowerBound(pc.t, end) }, perfect) : null;
  const combo = idx.scoring.combo[1];
  const justAt = justRateCurve(justRate);
  const greatLoss = 1 - idx.scoring.judgementPercent[4] / 100;
  const justUp = idx.scoring.judgementPercent[6] / 100 - 1;
  const jm = 1 - greatLoss * (1 - perfect);
  return function section(all) {
    const effects = all.filter(e => e.mission === mission);
    const factor = new Float64Array(hi - lo).fill(1);
    const up = new Float64Array(hi - lo);
    let points = 0;
    if (luck) {
      const r = luck(effects);
      // LUCK 的抽選仍是含開始、不含結束，結束那組沒有抽選加分
      for (let j = 0; j < r.chances.length; j++) up[j] = r.chances[j] * r.bonus;
      return { lo, skip, factor, up, points: r.points };
    }
    const boosts = effects.filter(e => e.type === 2001);
    const gains = effects.filter(e => e.type === 12000 || e.type === 13000);
    const stacks = effects.filter(e => e.type === 13002);
    const timing = effects.filter(e => e.type === 4004);
    const converts = effects.filter(e => e.type === 13005);
    const protection = effects.reduce((n, e) => n + (e.type === 12006 ? e.limit : 0), 0);
    let steps = 0, comboBonus = 0, rawJust = 0, justBase = 0, perfects = 0, converted = 0, seen = 0;
    for (let i = lo; i < hi; i++) {
      const j = i - lo, elapsed = pc.t[i] - start;
      // 門檻型增益以同一時間戳的一組判定為單位：開頭雙押的兩顆都還沒達門檻（實測 pt）。
      // 遊戲只有一個激奏 COMBO，下面的連擊表與快照加分用同一個計數，COMBO 的區間得分因此晚一組達標，不另設計數器。
      if (i === lo || pc.t[i] !== pc.t[i - 1]) seen = points;
      let gain = 1;
      for (const e of gains) if (elapsed < e.ms && seen >= e.threshold) gain += e.value;
      const boost = count => boosts.reduce((s, e) => s + Math.min(e.max, e.value * Math.floor(count / e.every)) / 10000, 0);
      up[j] = boost(mission === COMBO ? points : rawJust);
      if (mission === COMBO) {
        while (steps < combo.length && combo[steps][0] <= points) comboBonus += combo[steps++][1];
        factor[j] = 1 + Math.min(1, comboBonus);
        up[j] += greatLoss * Math.min(1 - perfect, protection / (hi - lo));
        points += Math.floor(gain);
      } else {
        // 長押中間點（低權重判定）與開始時間上的那組不會打出 JUST。擴窗效果只作用在有效秒數內。
        // 「PERFECT 轉 JUST」（13005）仍可能轉到長押中間點，遊戲怎麼算還沒有樣本。
        let width = 1, available = 0;
        for (const e of timing) if (elapsed < e.ms) width += e.value / 10000;
        for (const e of converts) available += Math.min(e.limit, Math.floor(perfects / e.every));
        let q = pc.w[i] < 1 || j < skip ? 0 : perfect * justAt(width);
        const convert = j < skip ? 0 : Math.min(perfect - q, Math.max(0, available - converted));
        converted += convert;
        q += convert;
        perfects += perfect - q;
        factor[j] = 1 + q * justUp / jm;
        // 打出 JUST 的那顆多半連自己這一層也吃到（實打可判讀的 60 顆有 48 顆），其他音符只看之前的 JUST 數。
        up[j] += q * (1 + justUp) * (boost(rawJust + 1) - boost(rawJust)) / (factor[j] * jm);
        rawJust += q;
        justBase += q * gain;
        for (const e of stacks) gain += e.value * Math.min(e.limit, Math.floor(justBase / e.every));
        points += q * gain;
      }
    }
    return { lo, skip, factor, up, points };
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
  const sections = missions.map((m, k) => prepareSection(idx, pc, k, m, perfect, clamp(opts.justRate ?? DEFAULT_JUST_RATE)));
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
      const sectionScores = curves.map(({ lo, skip, factor, up }) => {
        let sum = 0;
        for (let j = 0; j < factor.length; j++) {
          const i = lo + j;
          let skill = 0;
          if (trace) skill = trace[i];
          else for (const p of pairs) skill += p.trace[i] / 5;
          const plain = pc.wc[i] * jm + skill;
          const boosted = factor[j] * (plain + pc.wc[i] * jm * up[j]);
          if (j >= skip) sum += boosted;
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
