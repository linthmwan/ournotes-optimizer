// 把 data/raw/<版本>/ 的社群資料轉成前端與引擎直接讀的精簡 JSON。
// 用法：node tools/build-data.mjs [版本]（省略時用 data/raw 底下最新的資料夾）
// 輸出：web/data/game.json、web/data/charts/<musicId>/<difficulty>.json
//
// 這支腳本只做「機械式轉換」：把 ID 對應起來、把萬分比留在原值、把技能的效果／條件／對象
// 原樣攤平。數值的意義（例如效果類型 1000 = 全能力 UP）由 src/engine/ 決定，假設寫在
// docs/mvp-assumptions.md。

import { applyWeightFixes } from './chart-weights.mjs';
import { compareVersions } from './update-lib.mjs';
import { applyProvisional } from './provisional.mjs';
import { generateComboTicks } from './combo-ticks.mjs';
import { writeProgress } from './account-progress.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, 'data', 'raw');
// 省略版本時用最新的：版本號逐段比數字（1.2.0.1000 > 1.2.0.103），跳過 update-data.mjs 標成 .failed 的
// 技能時間點上的音符有沒有吃到加成（每張譜面固定，從錄影定出來；見 tools/skill-start-table.json、D22）
const SKILL_START = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'skill-start-table.json'), 'utf8')).charts;
const skillStartOf = (musicId, difficulty) => {
  const s = SKILL_START[musicId]?.[difficulty];
  if (s === undefined) return undefined;
  if (!/^[YN]{5}$/.test(s)) throw new Error(`skill-start-table.json：${musicId} ${difficulty} 要是五個 Y／N，現在是 ${JSON.stringify(s)}`);
  return [...s].map((c) => c === 'Y');
};
const version = process.argv[2] || fs.readdirSync(RAW).filter((d) => !d.endsWith('.failed') && fs.statSync(path.join(RAW, d)).isDirectory()).sort(compareVersions).pop();
const MASTER = path.join(RAW, version, 'master');
// 譜面資料庫沒有跟著出新版時，SOURCE.json 的 chartdbFrom 指向放著譜面的那個版本資料夾（不重複存一份）
const chartdbVersion = JSON.parse(fs.readFileSync(path.join(RAW, version, 'SOURCE.json'), 'utf8').replace(/^﻿/, '')).chartdbFrom ?? version;
const CHARTDB = path.join(RAW, chartdbVersion, 'chartdb', 'unpacked');
const OUT = path.join(ROOT, 'web', 'data');

const load = (t) => JSON.parse(fs.readFileSync(path.join(MASTER, `${t}.json`), 'utf8').replace(/^﻿/, ''))._allData;
const textRows = load('MasterText');
const T = new Map(textRows.map((r) => [r._id, r._traditionalChinese || r._japanese || '']));
const txt = (id) => (id ? T.get(id) ?? '' : '');
// 主資料的時間字串是日本時間（UTC+9）：活動 8 寫 12/18 14:59:59 結束，遊戲畫面（台港澳）顯示 12/18 13:59。
// 轉成台灣時間（UTC+8）再輸出，介面直接顯示、event.js 的 gameTimeMs 直接用。空字串原樣保留。
const twTime = (s) => {
  const m = String(s ?? '').match(/^(\d{4})([/-])(\d{1,2})[/-](\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})$/);
  if (!m) return s;
  const d = new Date(Date.UTC(+m[1], +m[3] - 1, +m[4], +m[5] - 1, +m[6], +m[7])).toISOString();
  return `${d.slice(0, 10).replace(/-/g, m[2])} ${d.slice(11, 19)}`;
};
const stripTags = (s) => s.replace(/<[^>]+>/g, '').replace(/\s*\n\s*/g, ' ').trim();
const groupBy = (rows, key) => {
  const m = new Map();
  for (const r of rows) {
    const k = r[key];
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
};

// ---------- 基本對照 ----------
const TYPE_NAMES = { 1: '緋紅', 2: '紺碧', 3: '翡翠', 4: '琉金', 5: '紫苑' }; // 依據見 docs/mvp-assumptions.md A1
const RARITY = { 2: 'R', 3: 'SR', 4: 'SSR', 10: 'SP', 20: 'BD' };

const bands = load('MasterBand').map((b) => ({ id: b._id, name: txt(b._nameTextID), color: b._mainColorCode }));
const characters = load('MasterCharacter')
  .filter((c) => !c._isNonPlayable)
  .map((c) => ({ id: c._id, name: txt(c._nameTextID), shortName: txt(c._shortNameTextID), bandId: c._bandID, color: c._mainColorCode }));
const charById = new Map(characters.map((c) => [c.id, c]));

// ---------- 技能（效果／條件／對象原樣攤平） ----------
const targetRows = new Map(load('MasterSkillTarget').map((r) => [r._id, r]));
const target = (id) => {
  const r = targetRows.get(id);
  if (!r) return { id, unknown: true };
  const o = { id, kind: r._skillTargetType };
  if (r._bandID) o.bandId = r._bandID;
  if (r._cardType) o.type = r._cardType;
  if (r._characterID) o.characterId = r._characterID;
  if (r._tagID) o.tagId = r._tagID;
  if (r._judgement !== undefined && r._judgement !== -1) o.judgement = r._judgement;
  if (r._liveMusicType) o.musicType = r._liveMusicType;
  if (r._gekisouMissionType) o.gekisouMissionType = r._gekisouMissionType;
  if (r._liveSkillCategories?.length) o.liveSkillCategories = r._liveSkillCategories;
  if (r._gekisouSkillCategories?.length) o.gekisouSkillCategories = r._gekisouSkillCategories;
  return o;
};
const condRows = new Map(load('MasterSkillCondition').map((r) => [r._id, r]));
const condSets = new Map(load('MasterSkillConditionSet').map((r) => [r._group, r._conditionIds]));
const condGroup = (g) =>
  !g
    ? undefined
    : (condSets.get(g) || []).map((cid) => {
        const c = condRows.get(cid);
        if (!c) return { id: cid, unknown: true };
        return { type: c._conditionType, negate: !c._isPositive, values: c._conditionValues, targets: (c._conditionTargetIDs || []).map(target) };
      });
const cumRows = new Map(load('MasterSkillCumulativeCondition').map((r) => [r._id, r]));
const cumulative = (id) => {
  if (!id) return undefined;
  const c = cumRows.get(id);
  if (!c) return { id, unknown: true };
  return { type: c._skillCumulativeConditionType, values: c._conditionValues, targets: (c._conditionTargetIDs || []).map(target), max: c._maxCumulativeCount };
};
const effect = (r) => {
  const e = { type: r._skillEffectType ?? 0, value: r._effectValue ?? 0 };
  if (r._activationTimeSecond) e.seconds = r._activationTimeSecond;
  if (r._maxEffectValue) e.maxValue = r._maxEffectValue;
  if (r._effectLimitCount) e.limitCount = r._effectLimitCount;
  if (r._skillTargetIDs?.length) e.targets = r._skillTargetIDs.map(target);
  const cond = condGroup(r._skillConditionGroup);
  if (cond) e.condition = cond;
  const rel = condGroup(r._skillReleaseConditionGroup);
  if (rel) e.release = rel;
  if (r._skillTriggerType) e.trigger = { type: r._skillTriggerType, condition: condGroup(r._skillTriggerConditionGroup) };
  const cum = cumulative(r._skillCumulativeConditionID);
  if (cum) e.cumulative = cum;
  return e;
};

// 把說明文字的 {effects[0].value/100:F1} 之類的佔位符換成數字。
function nameOfTarget(t) {
  if (!t) return '?';
  if (t.characterId) return charById.get(t.characterId)?.name ?? `角色${t.characterId}`;
  if (t.bandId) return bands.find((b) => b.id === t.bandId)?.name ?? `樂團${t.bandId}`;
  if (t.type) return TYPE_NAMES[t.type] ?? `類型${t.type}`;
  return '?';
}
function render(fmt, effects) {
  if (!fmt) return '';
  return stripTags(
    fmt.replace(/\{([^{}]+?)(?::F(\d))?\}/g, (whole, expr, digits) => {
      let ok = true;
      const sub = expr.replace(/effects\[(\d)\]\.([A-Za-z]+)(\[(\d)\]\[(\d)\]\.targets\[(\d)\]\.name|\.values\[(\d)\])?/g, (m, i, prop, tail, a, b, c, vi) => {
        const e = effects[Number(i)];
        if (!e) return (ok = false), '0';
        if (prop === 'con' && tail) {
          const cond = e.condition?.[Number(a)];
          return JSON.stringify(nameOfTarget(cond?.targets?.[Number(c)]));
        }
        if (prop === 'cCon') return String(e.cumulative?.values?.[Number(vi)] ?? 0);
        if (prop === 'value') return String(e.value ?? 0);
        if (prop === 'time') return String(e.seconds ?? 0);
        if (prop === 'maxValue') return String(e.maxValue ?? 0);
        if (prop === 'limitCount') return String(e.limitCount ?? 0);
        return (ok = false), '0';
      });
      if (!ok) return whole;
      if (/^".*"$/.test(sub.trim())) return JSON.parse(sub.trim());
      if (!/^[\d.\s+\-*/()]+$/.test(sub)) return whole;
      const v = Function(`"use strict";return (${sub});`)();
      return digits !== undefined ? Number(v).toFixed(Number(digits)).replace(/\.0+$/, '') : String(v);
    }),
  );
}

function buildSkills(skillTable, effectTable, idField) {
  const defs = new Map(load(skillTable).map((s) => [s._id, s]));
  const rows = groupBy(load(effectTable), idField);
  const out = {};
  for (const [sid, list] of rows) {
    const def = defs.get(sid);
    const byLevel = groupBy(list.sort((a, b) => a._id - b._id), '_level');
    const levels = {};
    const fmt = def ? txt(def._descriptionTextFormatID) : '';
    for (const [lv, effs] of byLevel) {
      const effects = effs.map(effect);
      levels[lv] = { effects, text: render(fmt, effects) };
    }
    out[sid] = {
      id: sid,
      name: def ? txt(def._nameTextID) : '',
      categories: def?._skillCategories ?? def?._displaySkillCategories ?? [],
      ...(def?._gekisouMissionType ? { missionType: def._gekisouMissionType } : {}),
      levels,
    };
  }
  return out;
}

const mcRaw = load('MasterMemberCard');
const scRaw = load('MasterSupportCard');
const used = (arr) => new Set(arr.filter(Boolean));
const pick = (all, ids) => Object.fromEntries(Object.entries(all).filter(([k]) => ids.has(Number(k))));
const skills = {
  leader: pick(buildSkills('MasterLeaderSkill', 'MasterLeaderSkillEffect', '_leaderSkillID'), used(mcRaw.map((c) => c._leaderSkillID))),
  live: pick(buildSkills('MasterLiveSkill', 'MasterLiveSkillEffect', '_liveSkillID'), used(mcRaw.map((c) => c._liveSkillID))),
  gekisou: pick(buildSkills('MasterGekisouSkill', 'MasterGekisouSkillEffect', '_gekisouSkillID'), used(mcRaw.map((c) => c._gekisouSkillID))),
  snap: pick(buildSkills('MasterSupportSkill', 'MasterSupportSkillEffect', '_supportSkillID'), used(scRaw.flatMap((c) => [c._supportSkillId01, c._supportSkillId02]))),
  gekisouSnap: pick(
    buildSkills('MasterGekisouSupportSkill', 'MasterGekisouSupportSkillEffect', '_gekisouSupportSkillID'),
    used(scRaw.flatMap((c) => [c._gekisouSupportSkillId01, c._gekisouSupportSkillId02])),
  ),
};

// ---------- 卡片與 Snap ----------
const cards = mcRaw.map((c) => ({
  id: c._id,
  title: txt(c._subtitleTextID),
  characterId: c._characterID,
  bandId: charById.get(c._characterID)?.bandId ?? 0,
  rarity: RARITY[c._rarity] ?? String(c._rarity),
  rarityCode: c._rarity,
  type: c._cardType,
  statsMax: [c._performancePowerMax, c._technicPowerMax, c._visualPowerMax],
  levelGroup: c._memberCardLevelGroup,
  awakeGroup: c._memberCardAwakeGroup,
  rankGroup: c._memberCardRankGroup,
  tagIds: c._bestMusicTagIDs ?? [],
  leaderSkillId: c._leaderSkillID,
  liveSkillId: c._liveSkillID,
  gekisouSkillId: c._gekisouSkillID,
  releasedAt: twTime(c._startAt),
}));
const snaps = scRaw.map((s) => ({
  id: s._id,
  title: txt(s._descriptionTextID),
  name: txt(s._nameTextID),
  characterIds: s._characterIDs ?? [],
  rarity: RARITY[s._rarity] ?? String(s._rarity),
  rarityCode: s._rarity,
  type: s._cardType,
  statsMax: [s._performancePowerMax, s._technicPowerMax, s._visualPowerMax],
  levelGroup: s._supportCardLevelGroup,
  rankGroup: s._supportCardRankGroup,
  skillIds: [s._supportSkillId01, s._supportSkillId02].filter(Boolean),
  gekisouSkillIds: [s._gekisouSupportSkillId01, s._gekisouSupportSkillId02].filter(Boolean),
  releasedAt: twTime(s._startAt),
}));

// ---------- 成長表 ----------
const levelCurve = (rows) => {
  const out = {};
  for (const [g, list] of groupBy(rows, '_group')) out[g] = list.sort((a, b) => a._level - b._level).map((r) => [r._performanceRate, r._technicRate, r._visualRate]);
  return out; // out[group][level-1] = [p,t,v] 萬分比
};
const curves = {
  cardLevel: levelCurve(load('MasterMemberCardLevel')),
  snapLevel: levelCurve(load('MasterSupportCardLevel')),
  cardLevelLimit: Object.fromEntries([...groupBy(load('MasterMemberCardLevelLimit'), '_rarity')].map(([r, l]) => [r, Object.fromEntries(l.map((x) => [x._awakeCount, x._limitLevel]))])),
  cardAwake: Object.fromEntries([...groupBy(load('MasterMemberCardAwake'), '_group')].map(([g, l]) => [g, Object.fromEntries(l.map((x) => [x._awakeCount, [x._performanceRate, x._technicRate, x._visualRate]]))])),
  cardRank: Object.fromEntries(
    [...groupBy(load('MasterMemberCardRank'), '_group')].map(([g, l]) => [
      g,
      Object.fromEntries(l.map((x) => [x._rank, { stat: [x._performanceRate, x._technicRate, x._visualRate], leaderSkillLevel: x._leaderSkillLevel, musicTypeBonus: x._musicTypeBonusRate, musicTagBonus: x._musicTagBonusRate }])),
    ]),
  ),
  snapRank: Object.fromEntries(
    [...groupBy(load('MasterSupportCardRank'), '_group')].map(([g, l]) => [
      g,
      Object.fromEntries(l.map((x) => [x._rank, { limitLevel: x._limitLevel, skillLevels: [x._supportSkill01Level, x._supportSkill02Level], gekisouSkillLevels: [x._gekisouSupportSkill01Level, x._gekisouSupportSkill02Level], typeLinkBonus: x._cardTypeLinkBonusRate }])),
    ]),
  ),
};

// ---------- 帳號層級 ----------
const biLevels = groupBy(load('MasterBandItemLevel'), '_bandItemId');
const biEffects = groupBy(load('MasterBandItemSkillEffect'), '_bandItemId');
const bandItems = load('MasterBandItem').map((b) => {
  const effs = (biEffects.get(b._id) || []).sort((a, c) => a._level - c._level);
  return {
    id: b._id,
    bandId: b._bandId,
    name: txt(b._nameTextId),
    maxLevel: Math.max(0, ...(biLevels.get(b._id) || []).map((r) => r._level)),
    effectType: effs[0]?._skillEffectType ?? 0,
    targets: (effs[0]?._skillTargetIDs || []).map(target),
    values: effs.map((e) => e._effectValue), // values[level-1] 萬分比
  };
});
const account = {
  bandItems,
  characterRankBonus: load('MasterCharacterRank').sort((a, b) => a._rank - b._rank).map((r) => r._bonus), // [rank-1]
  characterRankMax: load('MasterCharacterRank').length,
  characterTotalRankBonus: load('MasterCharacterTotalRank').sort((a, b) => a._totalRank - b._totalRank).map((r) => [r._totalRank, r._bonus]),
  tgwCardBonus: Object.fromEntries([...groupBy(load('MasterVipRankBonus'), '_vipBonusType')].map(([t, l]) => [t, l.sort((a, b) => a._vipRank - b._vipRank).map((r) => [r._vipRank, r._value])])),
  tgwCardRankMax: Math.max(...load('MasterVip').map((r) => r._vipRank)),
};

// ---------- 計分設定 ----------
const settings = Object.fromEntries(load('MasterLiveSettings').map((r) => [r._key, r._value]));
const scoring = {
  noteScoreFactor: Number(settings.note_score_adjustment_factor),
  lifeBase: Number(settings.life_base),
  judgementPercent: Object.fromEntries(load('MasterLiveJudgementParameter').map((r) => [r._noteSimulateJudgement, r._scorePercent])),
  // 各判定扣的 LIFE（BAD 50、MISS 100；LIFE 起始 1000）。判定代碼：5 PERFECT、4 GREAT、3 GOOD、2 BAD、1 MISS、6 JUST
  judgementDamage: Object.fromEntries(load('MasterLiveJudgementParameter').map((r) => [r._noteSimulateJudgement, r._damage])),
  combo: Object.fromEntries([...groupBy(load('MasterLiveComboScoreBonus'), '_comboBonusType')].map(([t, l]) => [t, l.sort((a, b) => a._requiredComboCount - b._requiredComboCount).map((r) => [r._requiredComboCount, r._bonusFactor])])),
  notePercent: Object.fromEntries(load('MasterLiveNoteParameter').map((r) => [r._noteOperateType, r._scorePercent])),
  assistScorePercent: Number(settings.assist_score_percent),
  // 激奏名次加成：[激奏類型組合][區間 1～3][名次 1～5] → %（組合：三區同類型 1、全不同 2、其他 3）
  gekisouRankBonus: (() => {
    const out = {};
    for (const r of load('MasterLiveGekisouRankingScoreBonus')) {
      ((out[r._missionPattern] ??= [[], [], []])[r._count - 1] ??= [])[r._rank - 1] = r._scoreBonusPercent;
    }
    return out;
  })(),
  luckBase: load('MasterLiveGekisouLuckBasePoint').map((r) => [r._noteCategory, r._noteSimulateJudgement, r._basePoint, r._weight]),
  luckLots: load('MasterLiveGekisouLuckBonusLot').map((r) => [r._chanceLotType, r._lotResult, r._weight]),
  raw: settings,
};

// ---------- 歌曲與譜面 ----------
const scoreRows = new Map(load('MasterLiveMusicScore').map((r) => [r._id, r]));
const DIFFS = ['easy', 'normal', 'hard', 'expert'];
const chartIndex = JSON.parse(fs.readFileSync(path.join(CHARTDB, 'index.json'), 'utf8')).charts;
const chartByScore = new Map(chartIndex.map((c) => [c.scoreId, c]));
fs.rmSync(path.join(OUT, 'charts'), { recursive: true, force: true });
let chartCount = 0;
let weightFixes = 0;
const tickMismatch = [];
const songs = load('MasterLiveMusic')
  .sort((a, b) => a._sortOrder - b._sortOrder)
  .map((m) => {
    const charts = {};
    [m._easyID, m._normalID, m._hardID, m._expertID].forEach((sid, i) => {
      const s = scoreRows.get(sid);
      if (!s) return;
      const entry = chartByScore.get(sid);
      const c = { scoreId: sid, level: s._musicScoreLevel, displayLevel: s._musicScoreDisplayLevel, notes: s._fullComboCount, available: false };
      if (entry) {
        const doc = JSON.parse(fs.readFileSync(path.join(CHARTDB, entry.path), 'utf8'));
        // groups: [timeMs, 判定數, 其中「100% 音符」數]（第三欄的意義見 docs/mvp-assumptions.md C3）
        // 1. 譜面上的判定（chartdb 的 100% 部分）＋自己產生的長押中間 COMBO 判定（tools/combo-ticks.mjs、D19；取代 chartdb 舊版規則產生的）
        // 2. 判定權重修正（長押／guide 的中間點是 10%；tools/chart-weights.mjs、D18）
        const ticks = generateComboTicks(doc).times;
        const byTime = new Map();
        for (const [t, , full] of doc.judgements.groups) if (full) byTime.set(t, [(byTime.get(t)?.[0] || 0) + full, (byTime.get(t)?.[1] || 0) + full]);
        for (const t of ticks) byTime.set(t, [(byTime.get(t)?.[0] || 0) + 1, byTime.get(t)?.[1] || 0]);
        const baseGroups = [...byTime].sort((a, b) => a[0] - b[0]).map(([t, [total, full]]) => [t, total, full]);
        const total = baseGroups.reduce((a, g) => a + g[1], 0);
        if (total !== s._fullComboCount) tickMismatch.push(`${m._id}:${DIFFS[i]} ${total}≠${s._fullComboCount}`);
        const fixed = applyWeightFixes(doc, baseGroups);
        weightFixes += fixed.changed;
        const compact = {
          musicId: m._id,
          difficulty: DIFFS[i],
          totalJudgements: total,
          groups: fixed.groups,
          weightFixes: fixed.changed,
          skillTimesMs: (doc.timing.events.skills || []).map((x) => x.timeMs).sort((a, b) => a - b), // 有些譜面（例：Abracadabra）事件是倒序
          skillStartBoost: skillStartOf(m._id, DIFFS[i]), // 沒看過的譜面沒有這一欄（JSON 會省略）
          feverMs: (doc.timing.events.fever || []).map((f) => [f.startTimeMs, f.endTimeMs]).sort((a, b) => a[0] - b[0]),
          durationMs: baseGroups.length ? baseGroups[baseGroups.length - 1][0] : 0,
          confidence: { skill: doc.metadata.fieldConfidence.skill, fever: doc.metadata.fieldConfidence.fever },
        };
        const dir = path.join(OUT, 'charts', String(m._id));
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${DIFFS[i]}.json`), JSON.stringify(compact));
        c.available = true;
        c.file = `charts/${m._id}/${DIFFS[i]}.json`;
        // 轉檔後的判定數（應＝notes，master 的 fullComboCount＝遊戲實際）；不同時介面標示「譜面資料與遊戲不符」
        c.chartJudgements = total;
        // chartdb 原本的判定數（舊版 COMBO 判定規則；只留作對照，docs/combo-ticks.md）
        c.chartdbJudgements = doc.judgements.totalCount;
        // 可見的 guide 節點數（〈KiLLKiSS〉〈Ave Mujica〉偏低的調查用，docs/next-steps.md）
        c.guideNodes = doc.notes.filter((n) => n.type === 'guide').flatMap((g) => g.node || []).filter((x) => x.visible !== false).length;
        chartCount++;
      }
      charts[DIFFS[i]] = c;
    });
    return {
      id: m._id,
      title: txt(m._titleTextID),
      bandIds: m._bandIDs ?? [],
      musicType: m._musicType,
      tagIds: m._bestMusicTagIDs ?? [],
      // 激奏區間類型（1 = COMBO、2 = LUCK、3 = JUST；依技能對象推得；注意〈顏〉資料是 3 但實測畫面是 COMBO）
      gekisouMissions: [m._gekisouMission1, m._gekisouMission2, m._gekisouMission3],
      releasedAt: twTime(m._startAt),
      charts,
    };
  });

// ---------- 活動（docs/event.md） ----------
// 機械式轉換：活動清單與期間、每場基礎值（依分數評價 _scoreRank 2～7）、加速倍率、加成條件。
// 加成怎麼套用（哪一種 _eventBonusType 算 pt、哪一種算道具）由 src/engine/event.js 決定（已用實打驗證，docs/event.md）。
const byRank = (rows, valueKey = '_value') => Object.fromEntries(rows.sort((a, b) => a._scoreRank - b._scoreRank).map((r) => [r._scoreRank, r[valueKey]]));
const itemRows = new Map(load('MasterItem').map((r) => [r._id, r]));
const livePointRows = load('MasterLiveEventPoint');
const liveRewardRows = load('MasterLiveEventReward');
const chPointRows = load('MasterChallengeLiveEventPoint');
const chRewardRows = load('MasterChallengeLiveEventReward');
const effectRows = groupBy(load('MasterEventEffect'), '_eventId');
const challengeMusicRows = groupBy(load('MasterChallengeMusic'), '_eventId');
// 試煉演出活動（活動種類 2，活動 8 起）：試煉樂曲與「三首最高分總和」的報酬門檻
const tryMusicRows = groupBy(load('MasterTryMusic'), '_eventId');
const tryTotalRows = groupBy(load('MasterTryMusicTotalScoreReward'), '_eventId');
const events = load('MasterEvent')
  .sort((a, b) => a._id - b._id)
  .map((e) => ({
    id: e._id,
    name: txt(e._nameTextId),
    type: e._eventType,
    startAt: twTime(e._startAt), // 台灣時間（UTC+8）
    endAt: twTime(e._endAt),
    displayEndAt: twTime(e._displayEndAt),
    musicId: e._musicId,
    rankingDisabled: !!e._isRankingDisabled,
    item: { id: e._eventItemId, name: txt(itemRows.get(e._eventItemId)?._nameTextId) },
    // 每場基礎值：[scoreRank] → 數值
    livePoint: byRank(livePointRows.filter((r) => r._group === e._liveEventPointGroup)),
    liveItem: byRank(liveRewardRows.filter((r) => r._eventGroup === e._liveEventRewardGroup && r._resourceId === e._eventItemId), '_resourceCount'),
    challengePoint: byRank(chPointRows.filter((r) => r._group === e._challengeLiveEventPointGroup)),
    challengeItem: byRank(chRewardRows.filter((r) => r._eventGroup === e._challengeLiveEventRewardGroup && r._resourceId === e._eventItemId), '_resourceCount'),
    // 挑戰樂曲（MasterChallengeMusic）：musicType＝挑戰演出時這首歌的屬性（可能和一般演出不同；例：活動 7〈鳴らす〉一般 3、挑戰 2）
    challengeMusics: (challengeMusicRows.get(e._id) || []).sort((a, b) => a._id - b._id).map((r) => ({ songId: r._liveMusicId, musicType: r._musicType })),
    // 試煉樂曲（MasterTryMusic）：musicType＝試煉樂曲時這首歌的屬性（活動 8〈ホワイトノイズ〉一般 3、試煉 2）。綜合力和挑戰演出同一套算法（event.js 的 challengeSong）
    trialMusics: (tryMusicRows.get(e._id) || []).sort((a, b) => a._id - b._id).map((r) => ({ songId: r._liveMusicId, musicType: r._liveMusicType })),
    trialTotalScoreSteps: (tryTotalRows.get(e._id) || []).map((r) => r._totalScore).sort((a, b) => a - b),
    // 加成條件：resource 2＝團員卡、3＝快照；bonusType 是 _eventBonusType 原值；values[rank-1] 萬分比（rank＝卡的覺醒／快照的開放上限）
    effects: (effectRows.get(e._id) || [])
      .sort((a, b) => a._id - b._id)
      .map((r) => {
        const o = { id: r._id, resource: r._resourceTypeConstraint, bonusType: r._eventBonusType, values: [1, 2, 3, 4, 5].map((i) => r[`_rank${i}EffectValue`]) };
        if (r._memberCardId) o.cardId = r._memberCardId;
        if (r._supportCardId) o.snapId = r._supportCardId;
        if (r._characterId) o.characterId = r._characterId;
        if (r._bandId) o.bandId = r._bandId;
        if (r._cardType) o.cardType = r._cardType;
        if (r._tagId) o.tagId = r._tagId;
        return o;
      }),
  }));
const eventCommon = {
  // 一般演出消耗 LIVE BOOST n 個 → 活動 pt、挑戰 pt、報酬（含活動道具）的倍率；n＝0 是 1 倍（實打 play-4：沒用加速，基礎值 ×1）
  liveBoost: load('MasterLiveMusicBoostBonus')
    .sort((a, b) => a._consumedLiveBoostCount - b._consumedLiveBoostCount)
    .map((r) => ({ count: r._consumedLiveBoostCount, eventPointRate: r._eventPointRate, rewardRate: r._liveMusicRewardRate })),
  // 挑戰演出消耗挑戰點數 → 倍率
  challengeBoost: load('MasterChallengeMusicBoostBonus')
    .sort((a, b) => a._consumedChallengePointCount - b._consumedChallengePointCount)
    .map((r) => ({ cost: r._consumedChallengePointCount, eventPointRate: r._eventPointRate, rewardRate: r._liveMusicRewardRate })),
  // 一般演出每場得到的挑戰點數（[scoreRank]）；不吃活動加成
  challengePointPerLive: byRank(load('MasterLiveChallengePoint')),
  // 分數評價的遊戲名稱：由實打對照得出（2026-11-30，5 場：A＝5、B＝4、S＝6；D／C／SS 依順序推定，docs/event.md）
  scoreRankNames: { 2: 'D', 3: 'C', 4: 'B', 5: 'A', 6: 'S', 7: 'SS' },
};
// 每首歌的分數評價門檻（MasterLiveScoreRank，依歌曲的 _liveScoreRankGroup；四個難度共用同一組）
const scoreRankGroups = groupBy(load('MasterLiveScoreRank'), '_group');
const musicRows = new Map(load('MasterLiveMusic').map((m) => [m._id, m]));
for (const s of songs) {
  const rows = scoreRankGroups.get(musicRows.get(s.id)?._liveScoreRankGroup) || [];
  s.scoreRanks = rows.sort((a, b) => a._liveScoreRank - b._liveScoreRank).map((r) => [r._liveScoreRank, r._requiredScore]);
}

const source = JSON.parse(fs.readFileSync(path.join(RAW, version, 'SOURCE.json'), 'utf8').replace(/^﻿/, ''));
const versions = JSON.parse(fs.readFileSync(path.join(MASTER, 'versions.json'), 'utf8').replace(/^﻿/, ''));
const leagueBands = new Map(load('MasterArenaLeague').map(r => [r._id, r._bandId]));
const game = {
  meta: { builtAt: new Date().toISOString(), rawVersion: version, ...versions, source },
  types: Object.entries(TYPE_NAMES).map(([id, name]) => ({ id: Number(id), name })),
  bands,
  characters,
  cards,
  snaps,
  curves,
  skills,
  account,
  scoring,
  arena: {
    seasons: load('MasterArenaSeason').map(r => ({ id: r._id, startAt: twTime(r._startAt), endAt: twTime(r._endAt) })),
    rules: load('MasterArenaLeagueRegulation').map(r => ({
      bandId: leagueBands.get(r._leagueId), musicType: r._liveMusicType,
      missions: [r._gekisouMission1, r._gekisouMission2, r._gekisouMission3],
      startAt: twTime(r._startAt), endAt: twTime(r._endAt),
    })),
  },
  songs,
  events,
  eventCommon,
};
// 暫定資料（主資料還沒更新時，從遊戲畫面抄的新卡、新快照、新活動）。主資料已經有同名的就自動不用。
const provisional = applyProvisional(game, path.join(ROOT, 'data', 'provisional'));
// 判定數必須逐張等於 master fullComboCount（D19）；不符就停下來，不寫出半對的資料
if (tickMismatch.length) {
  console.error(`判定數與 master fullComboCount 不符 ${tickMismatch.length} 張：${tickMismatch.join(', ')}`);
  process.exit(1);
}
fs.mkdirSync(OUT, { recursive: true });
const titles = Object.fromEntries(textRows.filter(r=>/^Music_Tilte_\d+$/.test(r._id)).map(r=>[r._id.split('_').at(-1), [r._japanese, r._traditionalChinese, r._english]]));
fs.writeFileSync(path.join(OUT,'song-titles.js'), 'export default ' + JSON.stringify(titles,null,2) + ';\n');
fs.writeFileSync(path.join(OUT, 'game.json'), JSON.stringify(game));
writeProgress(version, load);
console.log(
  `built ${version}: ${cards.length} cards, ${snaps.length} snaps, ${songs.length} songs, ${chartCount} charts (judgements = master fullComboCount on all; weight fixes ${weightFixes}), ` +
    `skills L${Object.keys(skills.leader).length}/V${Object.keys(skills.live).length}/S${Object.keys(skills.snap).length}`,
);
if (provisional.added.length) {
  console.log(`※ 加了 ${provisional.added.length} 筆暫定資料（從遊戲畫面抄的，主資料更新後自動讓位）：`);
  for (const t of provisional.added) console.log(`   - ${t}`);
}
for (const t of provisional.superseded) console.log(`※ 暫定資料讓位：${t}`);
