// 預估分數。公式與假設見 docs/mvp-assumptions.md 的 C、D 區。
//
//   每個判定的基礎分 = 隊伍綜合力 × 3 × 樂曲等級係數 / 換算音符數
//     樂曲等級係數 = 1 + (Lv − 5) × 0.005（Lv25 = 1.10）
//     換算音符數   = ceil(Σ 每個判定的音符倍率% / 100)（不是總判定數）
//   判定得分         = 基礎分 × 音符倍率(100% 或 10%) × 判定倍率 × (1 + 連擊加成) × (1 + 技能加成)
//   演出技能：5 位成員各發動一次，順序隨機（120 種等機率）→ 預設回傳所有順序的平均。
// 依據：使用者實打 9 筆（validation/2026-11-28-scores.json）全部落在 120 種順序的預測範圍內；
//   等級係數與換算音符數的算法參考 empty-sekai/ournotes-deck（MIT OR Apache-2.0，D10）。
//
// 預設假設 ALL PERFECT、全程 Full Combo、LIFE 維持在滿血。可用 opts.perfectRate 調整
// （其餘判定當成 GREAT，仍保持連擊）。

import { resolveCard, resolveSnap } from './state.js?v=20261230-7';
import { LIVE_EFFECTS, SNAP_EFFECTS, evalCondition, judgementTargets } from './skills.js?v=20261230-7';

const R = 10000;

/**
 * 把 web/data/charts/<id>/<diff>.json 展開成逐判定的陣列，並預先算好前綴和。
 * @returns prepared chart：{ musicId, difficulty, n, t: Float64Array, w: Float64Array, wc: Float64Array, prefix: Float64Array, skillTimesMs, ... }
 */
export function prepareChart(idx, chart, opts = {}) {
  const lowPct = (opts.lowNotePercent ?? 10) / 100; // 第三欄以外的判定（推測：長押／滑條節點）只算 10%
  const comboTable = idx.scoring.combo[String(opts.comboType ?? 0)] ?? [];
  const n = chart.totalJudgements;
  const t = new Float64Array(n);
  const w = new Float64Array(n);
  let k = 0;
  for (const [time, total, full] of chart.groups) {
    for (let j = 0; j < total && k < n; j++, k++) {
      t[k] = time;
      w[k] = j < full ? 1 : lowPct;
    }
  }
  // 連擊加成：用「這個判定之前」的 COMBO 數查表（第 i 個判定（0 起算）之前有 i 個）。
  // 影片驗證（2026-11-28，〈KiLLKiSS〉）：COMBO 顯示 80 的那顆是 +7%、81 才 +8%；90 那顆 +8%、91 才 +9%（D18）。
  const cb = new Float64Array(n);
  let acc = 0;
  let ti = 0;
  for (let i = 0; i < n; i++) {
    const combo = i;
    while (ti < comboTable.length && comboTable[ti][0] <= combo) acc += comboTable[ti++][1];
    cb[i] = acc;
  }
  const wc = new Float64Array(n);
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    wc[i] = w[i] * (1 + cb[i]);
    prefix[i + 1] = prefix[i] + wc[i];
  }
  let wSum = 0;
  let pctSum = 0;
  for (let i = 0; i < n; i++) {
    wSum += w[i];
    pctSum += Math.round(w[i] * 100);
  }
  const level = idx.songs?.get(chart.musicId)?.charts?.[chart.difficulty]?.level;
  return {
    musicId: chart.musicId,
    difficulty: chart.difficulty,
    n,
    t,
    w,
    cb,
    wc,
    prefix,
    wSum,
    // 換算音符數：每個基礎分的分母（遊戲把每個判定的音符倍率% 加總後 /100 無條件進位）
    divisor: Math.ceil(pctSum / 100),
    // 樂曲等級係數：1 + (Lv − 5) × 0.005
    levelFactor: level ? 1 + (level - 5) * 0.005 : 1,
    level,
    skillTimesMs: chart.skillTimesMs,
    // [k] → 時間剛好等於第 k 個技能時間點的音符有沒有吃到加成；null＝這張譜面還沒從錄影看過（當成有）
    skillStartBoost: chart.skillStartBoost ?? null,
    durationMs: chart.durationMs,
    confidence: chart.confidence,
    feverMs: chart.feverMs ?? [],
  };
}

/** 第一個 time >= ms 的判定索引 */
export function lowerBound(t, ms) {
  let lo = 0;
  let hi = t.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t[mid] < ms) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** 第一個 time > ms 的判定索引 */
export function upperBound(t, ms) {
  let lo = 0;
  let hi = t.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= ms) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * 技能時間窗：第 k 個技能從 skillTimesMs[k] 開始，持續 durationSec；下一個技能開始時前一個結束（不疊加）。
 * 涵蓋的判定是 [i0, i1)：結束那一刻的音符不算（12 場錄影都是這樣）。開始那一刻的音符算不算，每張譜面的每個時間點
 * 是固定的（D22）：pc.skillStartBoost[k] === false 的不算；沒有資料的譜面當成算。
 */
export function windowRange(pc, k, durationSec) {
  const start = pc.skillTimesMs[k];
  let end = start + durationSec * 1000;
  const next = pc.skillTimesMs[k + 1];
  if (next !== undefined && next < end) end = next;
  const startBoost = pc.skillStartBoost?.[k] !== false;
  return { start, end, startBoost, i0: startBoost ? lowerBound(pc.t, start) : upperBound(pc.t, start), i1: lowerBound(pc.t, end) };
}

/** 一位成員的 Live 技能在目前假設下的加成（萬分比）。 */
export function liveSkillRates(idx, rc, opts = {}, teamBandId = opts.teamBandId) {
  const skill = idx.skills.live[rc.card.liveSkillId];
  const effects = skill?.levels[rc.liveSkillLevel]?.effects ?? [];
  let all = 0;
  let perfect = 0;
  let seconds = 0;
  let hasRelease = false;
  const unsupported = [];
  for (const e of effects) {
    if (!LIVE_EFFECTS[e.type]) {
      unsupported.push(`Live 技能效果類型 ${e.type}`);
      continue;
    }
    const ok = evalCondition(e.condition, { teamBandId, lifeAtActivation: opts.lifeAtActivation ?? 1000 });
    if (ok === null) {
      unsupported.push(`Live 技能條件（技能 ${rc.card.liveSkillId}）`);
      continue;
    }
    if (!ok) continue;
    if (e.release) {
      // 1020 = 出現 GOOD 以下判定前有效。預設假設不會出現 GOOD 以下（只有 PERFECT/GREAT）。
      const relSupported = e.release.every((c) => c.type === 1020);
      if (!relSupported) {
        unsupported.push(`Live 技能解除條件（技能 ${rc.card.liveSkillId}）`);
        continue;
      }
      hasRelease = true;
      if (opts.goodOrWorseOccurs) continue;
    }
    seconds = Math.max(seconds, e.seconds ?? 0);
    if (e.type === 2000) all += e.value;
    else if (e.type === 2004) {
      const j = judgementTargets(e.targets);
      if (j.length && !j.includes(5)) {
        unsupported.push(`Live 技能判定對象 ${j}`);
        continue;
      }
      perfect += e.value;
    }
  }
  return { all, perfect, seconds: seconds || 5, unsupported, skill, hasRelease };
}

/** 一位成員裝備的 Snap 在 Live 中的效果（只處理演出技能發動時觸發的類型）。 */
export function snapLiveEffects(idx, rs, memberCard, song) {
  const out = { extendSec: 0, cumulative: [], convert: [], noScore: [], unsupported: [] };
  if (!rs) return out;
  const snapRankRow = idx.curves.snapRank[rs.snap.rankGroup]?.[rs.rank];
  rs.snap.skillIds.forEach((sid, si) => {
    const skill = idx.skills.snap[sid];
    const lv = snapRankRow?.skillLevels?.[si] ?? 1;
    const effects = skill?.levels[lv]?.effects ?? [];
    // 同一個技能常有兩列：一般值、以及「裝備成員符合條件」的強化值 → 取符合條件的那一列
    const applicable = effects.filter((e) => evalCondition(e.condition, { member: memberCard, song }) === true);
    for (const e of applicable) {
      // 不影響分數的效果（LIFE 相關）：什麼時候觸發都無所謂。
      // 例：技能 77「LIFE減少無效」是「出現 BAD 以下判定時發動」（觸發條件 1020，活動 8 的［熙來攘往］）
      if (e.type === 3001 || e.type === 3003) {
        out.noScore.push(SNAP_EFFECTS[e.type]);
        continue;
      }
      // 觸發條件：4010 = 裝備成員的演出技能發動時；5000 = 裝備成員符合對象（整首歌有效）
      if (e.trigger && !(e.trigger.condition || []).every((c) => c.type === 4010 || c.type === 5000)) {
        out.unsupported.push(`Snap 技能觸發條件（技能 ${sid}）`);
        continue;
      }
      if (e.type === 12006 && e.value !== 5) {
        // 轉換成 PERFECT（5）以外的判定，例如 BAD 以下轉 GOOD（3）：預設假設不會出現 BAD，不影響分數
        out.noScore.push('BAD 以下轉 GOOD（假設不會出現 BAD）');
        continue;
      }
      switch (e.type) {
        case 15000:
          out.extendSec += e.value / 1000;
          break;
        case 2001:
          if (e.cumulative?.type !== 1000) {
            out.unsupported.push(`Snap 累加條件類型 ${e.cumulative?.type}`);
            break;
          }
          out.cumulative.push({ every: e.cumulative.values?.[0] ?? 1, value: e.value, max: e.maxValue || Infinity, seconds: e.seconds ?? 5, skillId: sid });
          break;
        case 12006:
          out.convert.push({ limit: e.limitCount ?? 0, seconds: e.seconds ?? 5, skillId: sid });
          break;
        case 3001:
        case 3003:
          out.noScore.push(SNAP_EFFECTS[e.type]);
          break;
        default:
          out.unsupported.push(`Snap 技能效果類型 ${e.type}（技能 ${sid}）`);
      }
    }
  });
  return out;
}

/**
 * 預估一支隊伍在某個譜面的分數。
 * @param power computeTeamPower() 的結果
 * @param pc prepareChart() 的結果
 * @param opts { perfectRate=1, lifeAtActivation=1000, goodOrWorseOccurs=false, skillOrder=[0,1,2,3,4] }
 *   skillOrder[k] = 第 k 個技能時間點由哪個位置（slot）的成員發動
 */
const ALL_ORDERS = (() => {
  const perms = (a) => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((q) => [x, ...q])));
  return perms([0, 1, 2, 3, 4]);
})();
const CYCLIC_ORDERS = [0, 1, 2, 3, 4].map((s) => [0, 1, 2, 3, 4].map((k) => (k + s) % 5));

/**
 * 預估分數。
 * opts.skillOrder：省略 = 所有發動順序的平均（每個時間窗的加成只取決於那一窗是誰，所以 5 種輪轉的平均就等於 120 種的平均）；
 *   給陣列 [slot...] = 第 k 個技能時間點由該 slot 發動。
 * opts.orderRange：true 時另外算 120 種順序的最低／最高分與全部 120 個分數（{ min, max, scores（由低到高）}）。
 */
export const SKILL_ORDERS = { all: ALL_ORDERS, cyclic: CYCLIC_ORDERS };

export function estimateScore(idx, state, team, pc, power, opts = {}) {
  if (Array.isArray(opts.skillOrder)) return estimateScoreForOrder(idx, state, team, pc, power, opts, opts.skillOrder);
  const runs = CYCLIC_ORDERS.map((o) => estimateScoreForOrder(idx, state, team, pc, power, opts, o));
  const avg = (f) => runs.reduce((s, r) => s + f(r), 0) / runs.length;
  const out = {
    ...runs[0],
    total: Math.round(avg((r) => r.rawTotal)),
    parts: { base: runs[0].parts.base, combo: runs[0].parts.combo, skills: Math.round(avg((r) => r.parts.skills)) },
    unsupported: [...new Set(runs.flatMap((r) => r.unsupported))],
    warnings: [...new Set(runs.flatMap((r) => r.warnings))],
    assumptions: { ...runs[0].assumptions, skillOrder: 'average' },
  };
  if (opts.orderRange) {
    const xs = ALL_ORDERS.map((o) => estimateScoreForOrder(idx, state, team, pc, power, opts, o).total);
    // scores：120 種發動順序（等機率）各自的分數，由低到高——畫分數分布、算「達到目標分數的機率」用
    out.range = { min: Math.min(...xs), max: Math.max(...xs), scores: xs.slice().sort((p, q) => p - q) };
  }
  return out;
}

// 混團用 0。單格預算時由搜尋器分別計算純團和混團兩種技能倍率。
export function teamBand(idx, slots) {
  let band = 0;
  for (const s of slots) {
    if (!s.cardId) continue;
    const id = idx.cards.get(s.cardId).bandId;
    if (band && id !== band) return 0;
    band = id;
  }
  return band;
}

export function hasBandLive(idx, id) {
  const skill = idx.skills.live[idx.cards.get(id).liveSkillId];
  return !!skill?.levels[1]?.effects.some(e => e.condition?.some(c => c.type === 3001));
}

// opts.slotCache（Map，選填）：同一支隊伍、同一首歌、同樣養成重複計算時共用每一格的養成和技能內容，只能在這個範圍內重用。
export function estimateScoreForOrder(idx, state, team, pc, power, opts, order, skillTrace = null) {
  const p = Math.max(0, Math.min(1, opts.perfectRate ?? 1));
  const greatPct = (idx.scoring.judgementPercent['4'] ?? 80) / 100;
  // opts.judgeMix＝{ perfect, great, good }：不斷連擊的判定裡各佔的比例（breaks.js 依判定數算）。沒給時沿用 perfectRate（其餘當 GREAT）。
  const mix = opts.judgeMix ?? null;
  const goodPct = (idx.scoring.judgementPercent['3'] ?? 50) / 100;
  const base = (power.total * idx.scoring.noteScoreFactor * (pc.levelFactor ?? 1)) / (pc.divisor ?? pc.n);
  const jm = mix ? mix.perfect + mix.great * greatPct + mix.good * goodPct : p + (1 - p) * greatPct;
  const noSkill = base * jm * pc.prefix[pc.n];
  const noCombo = base * jm * pc.wSum;
  const unsupported = [...(power.unsupported || [])];
  const warnings = [];
  const windows = [];
  const teamBandId = opts.teamBandId ?? teamBand(idx, team.slots);
  const song = idx.songs.get(pc.musicId);
  let skillExtra = 0;

  for (let k = 0; k < pc.skillTimesMs.length; k++) {
    const slot = order[k];
    const s = team.slots[slot];
    if (!s?.cardId) {
      windows.push({ k, slot, cardId: null, extra: 0 });
      continue;
    }
    let member = opts.slotCache?.get(slot);
    if (!member) {
      const card = resolveCard(idx, state, s.cardId);
      member = { rc: card, snap: snapLiveEffects(idx, s.snapId ? resolveSnap(idx, state, s.snapId) : null, card.card, song), live: new Map() };
      opts.slotCache?.set(slot, member);
    }
    const { rc, snap } = member;
    // opts.lifeAtSkill[k]：第 k 個技能發動時的 LIFE（breaks.js 依 BAD／MISS 扣血算）；沒給時用 lifeAtActivation
    const life = opts.lifeAtSkill?.[k] ?? opts.lifeAtActivation ?? 1000;
    const ratesOf = (goodOrWorseOccurs) => {
      const key = life * 2 + Number(goodOrWorseOccurs);
      if (!member.live.has(key)) member.live.set(key, liveSkillRates(idx, rc, { lifeAtActivation: life, goodOrWorseOccurs }, teamBandId));
      return member.live.get(key);
    };
    const live = ratesOf(!!opts.goodOrWorseOccurs);
    unsupported.push(...live.unsupported, ...snap.unsupported);
    if (rc.liveSkillLevelAssumed) {
      const who = `${idx.characters?.get(rc.card.characterId)?.name ?? ''}［${rc.card.title ?? rc.card.name ?? rc.card.id}］`;
      warnings.push(`${who} 的演出技能 Lv 沒有填，先當作 Lv.5 計算；實際較低時分數會高估（每少 1 級約少 1～2%）。`);
    }
    const dur = live.seconds + snap.extendSec;
    const win = windowRange(pc, k, dur);
    let extra = 0;
    let snapExtra = 0;
    const count = win.i1 - win.i0;
    // GREAT 轉 PERFECT：在窗內把最多 limit 個 GREAT 變成 PERFECT（期望值）
    const p0 = mix ? mix.perfect : p;
    const g0 = mix ? mix.great : 1 - p;
    let pw = p0;
    for (const c of snap.convert) {
      const greats = g0 * count;
      if (count > 0) pw = Math.min(1, pw + Math.min(c.limit, greats) / count);
    }
    const sumWc = pc.prefix[win.i1] - pc.prefix[win.i0];
    let jmw;
    let liveGain;
    if (!mix) {
      jmw = pw + (1 - pw) * greatPct;
      liveGain = (base * sumWc * (pw * (live.all + live.perfect) + (1 - pw) * greatPct * live.all)) / R;
    } else {
      const gw = Math.max(0, g0 - (pw - p0)); // 轉成 PERFECT 後剩下的 GREAT
      jmw = pw + gw * greatPct + mix.good * goodPct;
      const rate = (L) => pw * (L.all + L.perfect) + (gw * greatPct + mix.good * goodPct) * L.all;
      // opts.releaseAt：GOOD 以下判定的位置（BAD／MISS）。窗內出現時，「出現 GOOD 以下前」的那部分加成從那裡起失效
      const b = opts.releaseAt?.find((i) => i >= win.i0 && i < win.i1);
      if (b != null && live.hasRelease) {
        const rel = ratesOf(true);
        liveGain = (base * ((pc.prefix[b] - pc.prefix[win.i0]) * rate(live) + (pc.prefix[win.i1] - pc.prefix[b]) * rate(rel))) / R;
      } else {
        liveGain = (base * sumWc * rate(live)) / R;
      }
    }
    // 窗內判定倍率變高的部分（GREAT→PERFECT）也算進技能貢獻
    const convertGain = base * (jmw - jm) * sumWc;
    extra += convertGain + liveGain;
    // 激奏需要逐判定的技能分數（含 GREAT 轉換、長押權重與技能起點例外）。
    if (skillTrace && sumWc) {
      const rate = (convertGain + liveGain) / sumWc;
      for (let i = win.i0; i < win.i1; i++) skillTrace[i] += rate * pc.wc[i];
    }
    // 每 N 次 PERFECT 分數 UP（累加，有上限）
    for (const c of snap.cumulative) {
      const cEnd = lowerBound(pc.t, win.start + c.seconds * 1000);
      let perfects = 0;
      for (let i = win.i0; i < cEnd; i++) {
        if (pc.isBreak?.[i]) continue; // BAD／MISS 那一個判定不算 PERFECT
        const rate = Math.min(Math.floor(perfects / c.every) * c.value, c.max);
        const gain = (base * pc.wc[i] * pw * rate) / R;
        snapExtra += gain;
        if (skillTrace) skillTrace[i] += gain;
        perfects += pw;
      }
    }
    extra += snapExtra;
    skillExtra += extra;
    windows.push({
      k,
      slot,
      cardId: s.cardId,
      skillName: live.skill?.name ?? '',
      skillText: live.skill?.levels[rc.liveSkillLevel]?.text ?? '',
      startMs: win.start,
      endMs: win.end,
      i0: win.i0, // 涵蓋的判定 [i0, i1)
      i1: win.i1,
      startBoost: win.startBoost, // 開始那一刻的音符有沒有吃到（false＝沒有；見 windowRange）
      durationSec: dur,
      extendSec: snap.extendSec,
      judgements: count,
      rateAll: live.all,
      ratePerfect: live.perfect,
      liveGain,
      convertGain,
      snapCumulativeGain: snapExtra,
      snapNoScoreEffects: snap.noScore,
      extra,
    });
  }
  const total = noSkill + skillExtra;
  return {
    total: Math.round(total),
    rawTotal: total,
    rawNoSkill: noSkill,
    perJudgementBase: base,
    parts: {
      base: Math.round(noCombo),
      combo: Math.round(noSkill - noCombo),
      skills: Math.round(skillExtra),
    },
    windows,
    unsupported: [...new Set(unsupported)],
    warnings: [...new Set(warnings)],
    assumptions: { perfectRate: p, lifeAtActivation: opts.lifeAtActivation ?? 1000, skillOrder: order },
  };
}
