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
const noRaw = () => {
  console.error('這份專案沒有附原始主資料，不能轉檔。要更新活動、卡片和歌曲，請改用工作台「活動模式」的「更新活動」。');
  process.exit(1);
};
if (!fs.existsSync(RAW)) noRaw();
const version = process.argv[2] || fs.readdirSync(RAW).filter((d) => !d.endsWith('.failed') && fs.statSync(path.join(RAW, d)).isDirectory()).sort(compareVersions).pop();
// 只剩空資料夾或 SOURCE.json 也算沒有。要在動到 web/data 之前擋下。
if (!version || !fs.existsSync(path.join(RAW, version, 'master', 'MasterText.json'))) noRaw();
const MASTER = path.join(RAW, version, 'master');
// 譜面資料庫沒有跟著出新版時，SOURCE.json 的 chartdbFrom 指向放著譜面的那個版本資料夾（不重複存一份）
const chartdbVersion = JSON.parse(fs.readFileSync(path.join(RAW, version, 'SOURCE.json'), 'utf8').replace(/^﻿/, '')).chartdbFrom ?? version;
const CHARTDB = path.join(RAW, chartdbVersion, 'chartdb', 'unpacked');
const OUT = path.join(ROOT, 'web', 'data');
if (!fs.existsSync(path.join(CHARTDB, 'index.json'))) noRaw();

const load = (t) => JSON.parse(fs.readFileSync(path.join(MASTER, `${t}.json`), 'utf8').replace(/^﻿/, ''))._allData;
import { TYPE_NAMES, byRank, groupBy, twTime, convertCatalog } from '../src/catalog/convert.js';
const chartIndex = JSON.parse(fs.readFileSync(path.join(CHARTDB, 'index.json'), 'utf8')).charts;
const chartByScore = new Map(chartIndex.map((c) => [c.scoreId, c]));
fs.rmSync(path.join(OUT, 'charts'), { recursive: true, force: true });
let chartCount = 0;
let weightFixes = 0;
const tickMismatch = [];
const { bands, characters, cards, snaps, songs, skills, events, textRows, txt, target } = convertCatalog(load, (c, m, difficulty, s) => {
  const sid = c.scoreId;
  const entry = chartByScore.get(sid);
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
    if (total !== s._fullComboCount) tickMismatch.push(`${m._id}:${difficulty} ${total}≠${s._fullComboCount}`);
    const fixed = applyWeightFixes(doc, baseGroups);
    weightFixes += fixed.changed;
    const compact = {
      musicId: m._id,
      difficulty: difficulty,
      totalJudgements: total,
      groups: fixed.groups,
      weightFixes: fixed.changed,
      skillTimesMs: (doc.timing.events.skills || []).map((x) => x.timeMs).sort((a, b) => a - b), // 有些譜面（例：Abracadabra）事件是倒序
      skillStartBoost: skillStartOf(m._id, difficulty), // 沒看過的譜面沒有這一欄（JSON 會省略）
      feverMs: (doc.timing.events.fever || []).map((f) => [f.startTimeMs, f.endTimeMs]).sort((a, b) => a[0] - b[0]),
      durationMs: baseGroups.length ? baseGroups[baseGroups.length - 1][0] : 0,
      confidence: { skill: doc.metadata.fieldConfidence.skill, fever: doc.metadata.fieldConfidence.fever },
    };
    const dir = path.join(OUT, 'charts', String(m._id));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${difficulty}.json`), JSON.stringify(compact));
    c.available = true;
    c.file = `charts/${m._id}/${difficulty}.json`;
    // 轉檔後的判定數（應＝notes，master 的 fullComboCount＝遊戲實際）；不同時介面標示「譜面資料與遊戲不符」
    c.chartJudgements = total;
    // chartdb 原本的判定數（舊版 COMBO 判定規則；只留作對照，docs/combo-ticks.md）
    c.chartdbJudgements = doc.judgements.totalCount;
    // 可見的 guide 節點數（〈KiLLKiSS〉〈Ave Mujica〉偏低的調查用，docs/next-steps.md）
    c.guideNodes = doc.notes.filter((n) => n.type === 'guide').flatMap((g) => g.node || []).filter((x) => x.visible !== false).length;
    chartCount++;
  }
});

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
