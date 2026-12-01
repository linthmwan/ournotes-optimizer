// 用遊戲畫面實際抄下來的數字驗證綜合力計算（validation/2026-11-28-mygo-team.json）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runKillkiss } from '../tools/killkiss-mc.mjs';
import * as E from '../src/engine/index.js';
import { estimateScoreForOrder } from '../src/engine/score.js';
import { validationToState } from '../tools/validation-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const game = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/game.json'), 'utf8'));
const idx = E.createIndex(game);
const v = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation/2026-11-28-mygo-team.json'), 'utf8'));
const obs = v.observed;
const { state, team, problems } = validationToState(game, v);

const BREAKDOWN_NAME = { member: '團員', leader: '隊長技能', snap: '快照', bandItem: '樂團道具', characterRank: '角色等級', typeLink: '屬性連結', tgw: 'T.G.W CARD加成' };

test('抄錄資料能全部對應到資料 ID', () => {
  assert.deepEqual(problems, []);
});

test('綜合力（以卡片詳情頁數值為輸入）：每個位置、三項總值、七項明細、總綜合力全部與遊戲畫面相等', () => {
  const r = E.computeTeamPower(idx, state, team, null); // 編組畫面不含樂曲加成
  for (const s of obs.slots) {
    const m = r.members.find((x) => x.slot === s.slot - 1);
    const p = s.slotPanel;
    assert.deepEqual(m.panel, [p.pfm, p.tec, p.vis], `位置 ${s.slot} 的面板值`);
    assert.equal(m.panel[0] + m.panel[1] + m.panel[2], p.power, `位置 ${s.slot} 的面板綜合力`);
  }
  assert.deepEqual(r.totalByStat, [obs.totalByStat.pfm, obs.totalByStat.tec, obs.totalByStat.vis]);
  for (const [key, name] of Object.entries(BREAKDOWN_NAME)) assert.equal(r.breakdown[key], obs.breakdown[name], `明細「${name}」`);
  assert.equal(r.total, obs.total);
  assert.deepEqual(r.unsupported, []);
});

test('卡片詳情頁數值（由主資料推導）：5 張卡 15 個數值全部相等', () => {
  const diffs = [];
  for (const s of obs.slots) {
    const slot = team.slots[s.slot - 1];
    const rc = E.resolveCard(idx, state, slot.cardId);
    const got = E.cardBaseStats(idx, rc);
    const want = [s.card.pfm, s.card.tec, s.card.vis];
    got.forEach((g, i) => {
      if (g !== want[i]) diffs.push({ who: s.card.character, stat: E.STAT_NAMES[i], got: g, want: want[i] });
    });
  }
  // 以前差 1 的長崎爽世［編織於晚霞的軌跡］形象值 35573：改用 float32 計算後相等（mvp-assumptions B1）
  assert.deepEqual(diffs, []);
});

test('完全由主資料推導時，總綜合力也與畫面相等', () => {
  const t2 = { ...team, slots: team.slots.map((s) => ({ cardId: s.cardId, snapId: s.snapId })) };
  const r = E.computeTeamPower(idx, state, t2, null);
  const diff = r.total - obs.total;
  assert.equal(diff, 0);
});

// ---------------- 第二、三支隊伍（validation/2026-11-28-teams-2-3.json） ----------------
import { teamsFileToCases } from '../tools/validation-lib.mjs';
const v2 = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation/2026-11-28-teams-2-3.json'), 'utf8'));
const cases2 = teamsFileToCases(game, v2, state);

for (const c of cases2) {
  test(`綜合力（以詳情頁數值為輸入）：${c.name}的每個位置、三項總值、七項明細、總綜合力全部相等`, () => {
    assert.deepEqual(c.problems, []);
    const r = E.computeTeamPower(idx, c.state, c.team, null);
    for (const s of c.slots) {
      const m = r.members.find((x) => x.slot === s.slot - 1);
      assert.deepEqual(m.panel, s.slotPanel, `位置 ${s.slot} 的面板值`);
    }
    assert.deepEqual(r.totalByStat, c.observed.totalByStat);
    for (const [key, name] of Object.entries(BREAKDOWN_NAME)) assert.equal(r.breakdown[key], c.observed.breakdown[name], `明細「${name}」`);
    assert.equal(r.total, c.observed.total);
  });
}

test('快照開放上限少一階時，屬性連結是 20%（500 + 突破表 1500）', () => {
  const c = cases2[0];
  const r = E.computeTeamPower(idx, c.state, c.team, null);
  const m = r.members.find((x) => x.slot === 1);
  assert.equal(m.bonuses.find((b) => b.key === 'typeLink').rate[0], 2000);
  // 快照百分比有小數：Lv60 的 SSR 快照 24.8% / 32.8% / 24%
  assert.deepEqual(E.snapPercents(idx, E.resolveSnap(idx, c.state, m.snapId)), [2480, 3280, 2400]);
});

test('卡片詳情頁數值（由主資料推導）：第二、三支隊伍 10 張卡 30 個數值全部相等', () => {
  const diffs = [];
  for (const c of cases2) {
    for (const s of c.slots) {
      const got = E.cardBaseStats(idx, E.resolveCard(idx, c.state, c.team.slots[s.slot - 1].cardId));
      got.forEach((g, i) => {
        if (g !== s.card.stats[i]) diffs.push({ who: s.card.character, stat: E.STAT_NAMES[i], got: g, want: s.card.stats[i] });
      });
    }
  }
  // 以前差 1 的豐川祥子［君臨樂園的女神］表演值 34021：改用 float32 計算後相等
  assert.deepEqual(diffs, []);
});

// ---------------- 帳號全部持有卡（validation/2026-11-28-account-cards-raw.tsv，團員詳情逐張抄錄） ----------------
import { parseAccountCardsTsv } from '../tools/parse-account-raw.mjs';
const acctRows = parseAccountCardsTsv(game, fs.readFileSync(path.join(ROOT, 'validation/2026-11-28-account-cards-raw.tsv'), 'utf8'));

test('持有卡抄錄：73 張全部對應到資料 ID，稀有度相符，三項加總等於綜合力', () => {
  assert.equal(acctRows.length, 73);
  assert.deepEqual(acctRows.filter((r) => r.problems.some((p) => !p.startsWith('屬性不符'))).map((r) => [r.no, r.problems]), []);
});

test('卡片詳情頁數值（由主資料推導）：73 張卡 219 個數值全部相等（含 4 個需要 float32 才對得上的 SSR）', () => {
  const diffs = [];
  for (const r of acctRows) {
    const st = { cards: { [r.card.id]: { owned: true, level: r.level, awake: r.awake, rank: r.rank } }, snaps: {}, account: {}, defaults: {} };
    const got = E.cardBaseStats(idx, E.resolveCard(idx, st, r.card.id));
    got.forEach((g, i) => {
      if (g !== r.stats[i]) diffs.push({ no: r.no, who: r.character, stat: E.STAT_NAMES[i], got: g, want: r.stats[i] });
    });
  }
  assert.deepEqual(diffs, []);
});

test('float32：29585 × 100% 在遊戲裡是 29584（整數計算會得到 29585）', () => {
  assert.equal(E.mulRateF32(29585, 10000), 29584);
  assert.equal(Math.floor((29585 * 10000) / 10000), 29585);
});

// ---------------- 帳號全部 24 支隊伍（validation/2026-11-28-all-teams.json）：完全由主資料＋持有抄錄推導，不用詳情頁數值 ----------------
import { buildAccountState } from '../tools/account-state.mjs';
import { findCard as findCard2, findSnap as findSnap2 } from '../tools/validation-lib.mjs';
const allTeams = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation/2026-11-28-all-teams.json'), 'utf8'));
// acctStateNow：2026-11-28 抄錄當時的狀態（之後的變動檔不套用，tools/account-state.mjs 的 asOf）。acctState：三角初華［永無止境的渴望］升到演出技能 Lv4 之前（Lv3）——
//   實打 #1～#8 與激奏 4 場都在升級前打的，用當時的等級驗證（綜合力不受演出技能 Lv 影響）。
//   快照［鬼魅之瞳］Lv52→60 也是之後才升的，但第 1～8 筆、激奏 4 場、27 隊都沒用到這張快照，不必還原。
const acctStateNow = buildAccountState(game, ROOT, { tgwCardRank: allTeams.account.tgwCardRank, asOf: '2026-11-28' }).state;
const UIKA_ETERNAL = findCard2(game, '三角初華', '永無止境的渴望').id;
const acctState = structuredClone(acctStateNow);
acctState.cards[UIKA_ETERNAL].liveSkillLevel = 3;

test('持有快照抄錄：83 張全部對應到資料 ID，開放上限與演出支援 Lv 一致', () => {
  const { snaps } = buildAccountState(game, ROOT, { asOf: '2026-11-28' });
  assert.equal(snaps.length, 83);
  assert.deepEqual(snaps.filter((r) => r.problems.length).map((r) => [r.no, r.problems]), []);
  assert.equal(new Set(snaps.map((r) => r.snap.id)).size, 83);
});

test('T.G.W CARD RANK 15（遊戲畫面）→ 10%，與已驗證的 floor(B × 10%) 一致', () => {
  assert.equal(E.tgwRate(idx, { tgwCardRank: 15 }), 1000);
});

test('24 支隊伍全部能對應到持有的卡片與快照', () => {
  const missing = [];
  for (const t of allTeams.teams) for (const s of t.slots) {
    const c = findCard2(game, s.card.character, s.card.title);
    const sn = findSnap2(game, s.snap.title);
    if (!c || !acctState.cards[c.id]) missing.push(`${t.teamName}：${s.card.character}［${s.card.title}］`);
    if (!sn || !acctState.snaps[sn.id]) missing.push(`${t.teamName}：快照［${s.snap.title}］`);
  }
  assert.deepEqual(missing, []);
});

for (const t of allTeams.teams) {
  test(`綜合力（完全由主資料推導）：${t.teamName} 的總綜合力、三項總值、七項明細全部相等`, () => {
    const team = {
      leaderSlot: t.leaderSlot - 1,
      slots: t.slots.map((s) => ({ cardId: findCard2(game, s.card.character, s.card.title).id, snapId: findSnap2(game, s.snap.title).id })),
    };
    const r = E.computeTeamPower(idx, acctState, team, null);
    assert.deepEqual(r.unsupported, []);
    assert.deepEqual(r.totalByStat, t.observed.totalByStat);
    for (const [key, name] of Object.entries(BREAKDOWN_NAME)) assert.equal(r.breakdown[key], t.observed.breakdown[name], `明細「${name}」`);
    assert.equal(r.total, t.observed.total);
  });
}

// ---------------- 樂曲加成（validation/2026-11-28-music-bonus.json，開演前樂團確認畫面） ----------------
const mb = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation/2026-11-28-music-bonus.json'), 'utf8'));
const mbTeams = {
  'Mygo 綜合力': { ...team, slots: team.slots.map((s) => ({ cardId: s.cardId, snapId: s.snapId })) },
  ...Object.fromEntries(cases2.map((c) => [c.name, { ...c.team, slots: c.team.slots.map((s) => ({ cardId: s.cardId, snapId: s.snapId })) }])),
};
const MB_NAME = { ...BREAKDOWN_NAME, musicType: '屬性加成', musicTag: '拿手樂曲' };
for (const c of mb.cases) {
  test(`樂曲加成：${c.team} × ${c.song.title} 的總綜合力、三項、九項明細全部相等`, () => {
    const r = E.computeTeamPower(idx, acctState, mbTeams[c.team], idx.songs.get(c.song.id));
    assert.deepEqual(r.unsupported, []);
    assert.deepEqual(r.totalByStat, c.observed.totalByStat);
    for (const [key, name] of Object.entries(MB_NAME)) assert.equal(r.breakdown[key], c.observed.breakdown[name], `明細「${name}」`);
    assert.equal(r.total, c.observed.total);
  });
}

// ---------------- 實打分數（validation/2026-11-28-scores.json）：落在 120 種技能順序的預測範圍內 ----------------
const scores = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation/2026-11-28-scores.json'), 'utf8'));
const scoreTeams = { 'Mygo 綜合力': mbTeams['Mygo 綜合力'], '母雞卡 綜合力': mbTeams['母雞卡 綜合力'] };
const teamFromSlots = (slots) => ({
  leaderSlot: Math.max(0, slots.findIndex((s) => s.leader)),
  slots: slots.map((s) => ({ cardId: findCard2(game, s.character, s.title).id, snapId: findSnap2(game, s.snap).id })),
});
for (const [i, play] of scores.plays.entries()) {
  const teamName = play.teamSlots ? play.team : Object.keys(scoreTeams).find((k) => play.team.startsWith(k));
  if (play.teamSlots) scoreTeams[teamName] = teamFromSlots(play.teamSlots);
  if (play.ownTest) continue; // 用專門的測試（例：第 9 筆帳號狀態不同、綜合力差 2,174）
  test(`實打分數 #${i + 1}：${play.song.title} × ${teamName} 實際 ${play.result.score} 落在 120 種技能順序的預測範圍內`, (t) => {
    const song = idx.songs.get(play.song.id);
    const chart = JSON.parse(fs.readFileSync(path.join(ROOT, `web/data/charts/${play.song.id}/${play.song.difficulty}.json`), 'utf8'));
    const pc = E.prepareChart(idx, chart);
    const power = E.computeTeamPower(idx, acctState, scoreTeams[teamName], song);
    const r = play.result;
    const s = E.estimateScore(idx, acctState, scoreTeams[teamName], pc, power, { perfectRate: r.perfect / (r.perfect + r.great), orderRange: true });
    // 記錄偏差（看「高等級歌是否系統性偏低」用）：與平均差、在 120 種順序裡的百分位
    t.diagnostic(`Lv${play.song.level} 與平均差 ${((r.score / s.total - 1) * 100).toFixed(2)}%，贏過 ${s.range.scores.filter((x) => x < r.score).length}/120 種順序`);
    // 對照假設「一般模式沒有連擊加成」（MasterLiveComboScoreBonus 不適用）：同樣的公式拿掉連擊加成，看實際分數會不會落在範圍內
    const sNC = E.estimateScore(idx, acctState, scoreTeams[teamName], E.prepareChart(idx, chart, { comboType: 'none' }), power, { perfectRate: r.perfect / (r.perfect + r.great), orderRange: true });
    t.diagnostic(`沒有連擊加成時：平均 ${sNC.total}、範圍 ${sNC.range.min}～${sNC.range.max}，實際高於上限 ${((r.score / sNC.range.max - 1) * 100).toFixed(2)}%`);
    assert.ok(r.score > sNC.range.max, '「沒有連擊加成」的假設與這筆不相容');
    assert.ok(r.score >= s.range.min && r.score <= s.range.max, `範圍 ${s.range.min}～${s.range.max}，平均 ${s.total}`);
    assert.ok(Math.abs(r.score / s.total - 1) < 0.025, `與平均差 ${((r.score / s.total - 1) * 100).toFixed(2)}%`);
    if (play.powerEngine) assert.equal(power.total, play.powerEngine);
    assert.deepEqual(s.warnings, []); // 持有資料齊全
  });
}

// ---------------- 激奏舞台（validation/2026-11-28-gekisou.json）：只驗「區間外」的一般計分，激奏本身是假設 ----------------
test('激奏舞台〈顏〉母雞卡combo：假設 BONUS＝區間分數×250%（三區都第 1 名）時，區間外分數落在一般演出模型的範圍內', { todo: '判定權重修正（D18）後區間外比上限高 0.05%（激奏暫停，見 mvp-assumptions G3）' }, () => {
  const gk = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation/2026-11-28-gekisou.json'), 'utf8'));
  const t = allTeams.teams.find((x) => x.teamName === gk.you.teamIdentified.teamName);
  const team = { leaderSlot: t.leaderSlot - 1, slots: t.slots.map((s) => ({ cardId: findCard2(game, s.card.character, s.card.title).id, snapId: findSnap2(game, s.snap.title).id })) };
  const song = game.songs.find((s) => s.title === gk.song.title);
  const chart = JSON.parse(fs.readFileSync(path.join(ROOT, `web/data/charts/${song.id}/expert.json`), 'utf8'));
  const pc = E.prepareChart(idx, chart);
  // 區間內的判定權重設為 0（分母不變）→ 只剩區間外
  pc.prefix[0] = 0;
  for (let i = 0; i < pc.n; i++) {
    if (chart.feverMs.some(([a, b]) => pc.t[i] >= a && pc.t[i] < b)) pc.w[i] = pc.wc[i] = 0;
    pc.prefix[i + 1] = pc.prefix[i] + pc.wc[i];
  }
  const power = E.computeTeamPower(idx, acctState, team, idx.songs.get(song.id));
  const j = gk.you.judgements;
  const s = E.estimateScore(idx, acctState, team, pc, power, { perfectRate: j.perfect / (j.perfect + j.great), orderRange: true });
  const outside = gk.you.totalScore - gk.you.gekisouBonus - gk.you.gekisouBonus / 2.5;
  assert.ok(outside >= s.range.min && outside <= s.range.max, `區間外 ${Math.round(outside)}，模型 ${s.range.min}～${s.range.max}`);
});

// gekisou-3（〈Ave Mujica〉）：三角初華［永無止境的渴望］改成正確的演出技能 Lv3 後，區間外 2,737,738 比模型上限 2,727,785 高 0.36%（Lv5 時在範圍內）。
// 激奏建模暫停中，不為這個調係數；標 todo 照跑、照記錄（mvp-assumptions G3）。
const GK_OUTSIDE_TODO = { '2026-11-28-gekisou-3.json': '初華改 Lv3 後區間外高於上限 0.36%（激奏暫停，見 mvp-assumptions G3）' };
for (const [file, perfectRate] of [['2026-11-28-gekisou-2.json', 625 / 626], ['2026-11-28-gekisou-3.json', 1015 / 1018]]) test(`激奏舞台 ${file} 母雞卡combo：BONUS＝區間分數×250%（三區都第 1 名）時，區間外分數落在一般演出模型的範圍內`, { todo: GK_OUTSIDE_TODO[file] }, () => {
  const gk = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation', file), 'utf8'));
  const me = gk.players.find((p) => p.name === gk.teamIdentified.player);
  assert.ok(gk.bestPerformer.every((b) => b.player === me.name), '三區都第 1 名才適用 250%');
  const t = allTeams.teams.find((x) => x.teamName === gk.teamIdentified.teamName);
  const team = { leaderSlot: t.leaderSlot - 1, slots: t.slots.map((s) => ({ cardId: findCard2(game, s.card.character, s.card.title).id, snapId: findSnap2(game, s.snap.title).id })) };
  const song = game.songs.find((s) => s.title === gk.song.title);
  const chart = JSON.parse(fs.readFileSync(path.join(ROOT, `web/data/charts/${song.id}/expert.json`), 'utf8'));
  const pc = E.prepareChart(idx, chart);
  pc.prefix[0] = 0;
  for (let i = 0; i < pc.n; i++) {
    if (chart.feverMs.some(([a, b]) => pc.t[i] >= a && pc.t[i] < b)) pc.w[i] = pc.wc[i] = 0;
    pc.prefix[i + 1] = pc.prefix[i] + pc.wc[i];
  }
  const power = E.computeTeamPower(idx, acctState, team, idx.songs.get(song.id));
  const s = E.estimateScore(idx, acctState, team, pc, power, { perfectRate, orderRange: true });
  const outside = me.totalScore - me.gekisouBonus - me.gekisouBonus / 2.5;
  assert.ok(outside >= s.range.min && outside <= s.range.max, `區間外 ${Math.round(outside)}，模型 ${s.range.min}～${s.range.max}`);
});

test('激奏演出紀錄：每列個別分數＝卡片那行＋快照那行（〈Crucifix X〉三位玩家 15 列）', () => {
  const gk = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation/2026-11-28-gekisou-2.json'), 'utf8'));
  for (const p of gk.players) for (const r of p.individualRows || []) {
    if (!r.card || !r.snap) continue;
    assert.equal(r.card.score + r.snap.score, r.listedScore, `${p.name} ${r.listedScore}`);
  }
});

test('激奏 BEST PERFORMER（COMBO）pt ≈ 區間內判定數 × (1 + 隊伍的激奏COMBO獲得量加總＝1+4+2+4+1)：三場 9 個區間都在 ±4% 內', () => {
  const sets = [
    ['2026-11-28-gekisou.json', (g) => g.you.bestPerformer.map((b) => b.pt), '顏'],
    ['2026-11-28-gekisou-2.json', (g) => g.bestPerformer.map((b) => b.points), 'Crucifix X'],
    ['2026-11-28-gekisou-3.json', (g) => g.bestPerformer.map((b) => b.points), 'Ave Mujica'],
  ];
  for (const [file, getPts, title] of sets) {
    const g = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation', file), 'utf8'));
    const song = game.songs.find((s) => s.title === title);
    const chart = JSON.parse(fs.readFileSync(path.join(ROOT, `web/data/charts/${song.id}/expert.json`), 'utf8'));
    getPts(g).forEach((pt, i) => {
      const [a, b] = chart.feverMs[i];
      const judg = chart.groups.filter(([t]) => t >= a && t < b).reduce((s, x) => s + x[1], 0);
      assert.ok(Math.abs(pt / (12 * judg) - 1) < 0.04, `${title} 區間 ${i + 1}：pt ${pt}，判定 ${judg}`);
    });
  }
});

// ---------------- 激奏區間內模型（實驗性，未通過驗收）：記錄目前的偏差，防止無意間改變 ----------------
test('激奏模型（實驗性）：三場的區間得分，實際／模型在 0.9～1.1（判定權重修正 D18 之後；激奏暫停中、未達驗收）', (tc) => {
  const t = allTeams.teams.find((x) => x.teamName === '母雞卡combo');
  const team = { leaderSlot: t.leaderSlot - 1, slots: t.slots.map((s) => ({ cardId: findCard2(game, s.card.character, s.card.title).id, snapId: findSnap2(game, s.snap.title).id })) };
  for (const [title, bonus, p] of [['顏', 12924142, 765 / 767], ['Crucifix X', 9870124, 625 / 626], ['Ave Mujica', 11849884, 1015 / 1018]]) {
    const song = game.songs.find((s) => s.title === title);
    const pc = E.prepareChart(idx, JSON.parse(fs.readFileSync(path.join(ROOT, `web/data/charts/${song.id}/expert.json`), 'utf8')));
    const power = E.computeTeamPower(idx, acctState, team, idx.songs.get(song.id));
    const g = E.estimateGekisouScore(idx, acctState, team, pc, power, { perfectRate: p, missions: [1, 1, 1] });
    const ratio = bonus / 2.5 / g.sectionScores.reduce((a, b) => a + b, 0);
    tc.diagnostic(`${title}：實際／模型 ${ratio.toFixed(3)}`);
    assert.ok(ratio > 0.9 && ratio < 1.1, `${title}：實際／模型 ${ratio.toFixed(3)}`);
    assert.deepEqual(g.unsupported, []);
  }
});

test('激奏第 4 場〈KiLLKiSS〉（使用者三區都不是第 1 名）：只有「三區都第 2 名＝190%」讓區間外分數落在模型附近；160%、250% 都不合', () => {
  const gk = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation/2026-11-28-gekisou-4.json'), 'utf8'));
  const me = gk.players.find((p) => p.name === gk.teamIdentified.player);
  assert.ok(gk.bestPerformer.every((b) => b.player !== me.name), '三區都不是使用者');
  const t = allTeams.teams.find((x) => x.teamName === gk.teamIdentified.teamName);
  const team = { leaderSlot: t.leaderSlot - 1, slots: t.slots.map((s) => ({ cardId: findCard2(game, s.card.character, s.card.title).id, snapId: findSnap2(game, s.snap.title).id })) };
  const song = game.songs.find((s) => s.title === gk.song.title);
  const chart = JSON.parse(fs.readFileSync(path.join(ROOT, `web/data/charts/${song.id}/expert.json`), 'utf8'));
  const pc = E.prepareChart(idx, chart);
  pc.prefix[0] = 0;
  for (let i = 0; i < pc.n; i++) {
    if (chart.feverMs.some(([a, b]) => pc.t[i] >= a && pc.t[i] < b)) pc.w[i] = pc.wc[i] = 0;
    pc.prefix[i + 1] = pc.prefix[i] + pc.wc[i];
  }
  const power = E.computeTeamPower(idx, acctState, team, idx.songs.get(song.id));
  const s = E.estimateScore(idx, acctState, team, pc, power, { perfectRate: 742 / 747, orderRange: true });
  const play = me.totalScore - me.gekisouBonus;
  const outside = (pct) => play - (me.gekisouBonus * 100) / pct;
  // 模型假設全連；這場有 BAD 2（斷 2 次連擊），實際會比模型低一些 → 下限放寬 5%
  const ok = (pct) => outside(pct) >= s.range.min * 0.95 && outside(pct) <= s.range.max;
  assert.ok(ok(190), `190%：區間外 ${Math.round(outside(190))}，模型 ${s.range.min}～${s.range.max}`);
  assert.ok(!ok(160) && !ok(250));
});

// ---------------- 持有資料不完整的警示（mvp-assumptions C8） ----------------
test('帳號抄錄：每張持有卡都有演出技能 Lv（三角初華［永無止境的渴望］：使用者口述 Lv3，後來升到 Lv4）', () => {
  assert.deepEqual(Object.entries(acctStateNow.cards).filter(([, c]) => c.liveSkillLevel == null).map(([id]) => id), []);
  assert.equal(acctStateNow.cards[UIKA_ETERNAL].liveSkillLevel, 4);
  assert.equal(acctState.cards[UIKA_ETERNAL].liveSkillLevel, 3);
});

test('警示（假資料）：有填其他養成資料卻沒填演出技能 Lv 的卡會被點名，並以 Lv.5 計算；完全沒填的卡（視為預設）不警示', () => {
  const team = scoreTeams['自動編隊推薦隊（迷星叫）'];
  const uika = team.slots[4].cardId;
  const pc = E.prepareChart(idx, JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/charts/100001/expert.json'), 'utf8')));
  const power = E.computeTeamPower(idx, acctState, team, idx.songs.get(100001));
  const ok = E.estimateScore(idx, acctState, team, pc, power);
  assert.deepEqual(ok.warnings, []);
  const fake = structuredClone(acctState);
  delete fake.cards[uika].liveSkillLevel;
  const r = E.estimateScore(idx, fake, team, pc, power);
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /三角初華.*永無止境的渴望/);
  assert.equal(E.resolveCard(idx, fake, uika).liveSkillLevel, 5);
  assert.ok(r.total > ok.total);
  const none = structuredClone(acctState);
  delete none.cards[uika];
  assert.deepEqual(E.estimateScore(idx, none, team, pc, power).warnings, []);
});

// ---------------- 第 9 筆〈KiLLKiSS〉（AP，口述）：遊戲綜合力 1,354,053（mvp-assumptions B14，已結案） ----------------
test('第 9 筆〈KiLLKiSS〉推薦隊：綜合力與遊戲相等（第 28 隊）；快照［鬼魅之瞳］用抄錄時的 Lv52 會少 2,174', () => {
  const play = scores.plays.find((p) => p.ownTest && p.song.id === 100027);
  const team = scoreTeams[play.team];
  const song = idx.songs.get(100027);
  const P = (st) => E.computeTeamPower(idx, st, team, song).total;
  const ghost = findSnap2(game, '鬼魅之瞳').id;
  assert.equal(acctStateNow.snaps[ghost].level, 60);
  assert.equal(P(acctStateNow), play.powerInGame);
  assert.equal(play.powerEngine, play.powerInGame);
  assert.equal(P(acctState), play.powerInGame); // 演出技能 Lv 不影響綜合力
  const at52 = structuredClone(acctStateNow);
  at52.snaps[ghost].level = 52;
  assert.equal(play.powerInGame - P(at52), 2174);
  assert.equal(P(at52), play.powerEngineBeforeFix);
});

test('實打分數 #9：KiLLKiSS × 自動編隊推薦隊（AP，初華演出技能 Lv4、鬼魅之瞳 Lv60）落在 120 種技能順序的範圍內', (t) => {
  const play = scores.plays.find((p) => p.ownTest && p.song.id === 100027);
  const team = scoreTeams[play.team];
  const song = idx.songs.get(100027);
  const pc = E.prepareChart(idx, JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/charts/100027/expert.json'), 'utf8')));
  assert.equal(play.result.perfect, pc.n);
  const power = E.computeTeamPower(idx, acctStateNow, team, song);
  const s = E.estimateScore(idx, acctStateNow, team, pc, power, { orderRange: true });
  assert.deepEqual(s.warnings, []);
  const a = play.result.score;
  t.diagnostic(`Lv${play.song.level} 與平均差 ${((a / s.total - 1) * 100).toFixed(2)}%，贏過 ${s.range.scores.filter((x) => x < a).length}/120 種順序`);
  const sNC = E.estimateScore(idx, acctStateNow, team, E.prepareChart(idx, JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/charts/100027/expert.json'), 'utf8')), { comboType: 'none' }), power, { orderRange: true });
  t.diagnostic(`沒有連擊加成時：平均 ${sNC.total}、範圍 ${sNC.range.min}～${sNC.range.max}，實際高於上限 ${((a / sNC.range.max - 1) * 100).toFixed(2)}%`);
  assert.ok(a > sNC.range.max, '「沒有連擊加成」的假設與這筆不相容');
  assert.ok(a >= s.range.min && a <= s.range.max, `範圍 ${s.range.min}～${s.range.max}，實際 ${a}`);
  assert.ok(Math.abs(a / s.total - 1) < 0.025, `與平均差 ${((a / s.total - 1) * 100).toFixed(2)}%`);
});

// ---------------- 第 10～12 筆：〈KiLLKiSS〉× 母雞卡 綜合力（使用者口述、隊伍推定未核對） ----------------
// 第 10 筆 1 MISS（最大 COMBO 未知）、第 11 筆 2 MISS（最大 COMBO 722）、第 12 筆 FULL COMBO（742P／7G）。
// 三種假設：A（引擎採用）BAD／MISS 讓 COMBO 歸零重算；B（對照）MISS 只少那一顆、COMBO 不歸零；C（對照）一般模式沒有連擊加成。
// **〈KiLLKiSS〉目前有系統性偏低（第 9 筆 AP −2.06%、第 12 筆 FC −1.52% 且低於 120 種順序的下限）**，原因未明（docs/next-steps.md）。
// 所以 A／B 的判斷改用「相對第 12 筆少多少」（三場各自獨立抽樣技能順序、GREAT 與 MISS 位置後取比值，這首歌共同的倍率偏差會被消掉；tools/killkiss-mc.mjs）。
{
  const files = [['#10', 'killkiss-expert-avemujica-power-1.json'], ['#11', 'killkiss-expert-avemujica-power-2.json'], ['#12', 'killkiss-expert-avemujica-power-3.json']];
  const chartK = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/charts/100027/expert.json'), 'utf8'));
  const pcK = E.prepareChart(idx, chartK);
  const pcKNoCombo = E.prepareChart(idx, chartK, { comboType: 'none' });
  const plays = Object.fromEntries(files.map(([no, file]) => {
    const play = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation/2026-11-28-normal', file), 'utf8'));
    const team = { leaderSlot: play.team.slots.findIndex((s) => s.leader), slots: play.team.slots.map((s) => ({ cardId: s.cardId, snapId: s.snapId })) };
    return [no, { play, team, power: E.computeTeamPower(idx, acctStateNow, team, idx.songs.get(100027)) }];
  }));
  for (const [no] of files) {
    const { play, team, power } = plays[no];
    const j = play.result.judgements;
    const a = play.result.score;
    const o = { judgements: j, maxCombo: play.result.maxCombo ?? undefined };
    test(`實打分數 ${no}：判定數加總＝總判定數；「沒有連擊加成」（C）不相容`, (t) => {
      assert.equal(j.perfect + j.great + j.good + j.bad + j.miss, pcK.n);
      const c = E.estimateWithJudgements(idx, acctStateNow, team, pcKNoCombo, power, o);
      t.diagnostic(`C：範圍 ${c.range.min}～${c.range.max}（實際高 ${((a / c.range.max - 1) * 100).toFixed(2)}%）`);
      assert.ok(a > c.range.max * 1.05, '即使這首歌偏低 2%，C 仍差很遠');
    });
    // D18（判定權重修正＋連擊加成用「之前」的 COMBO）之後三筆都在範圍內；第 10 筆的 MISS 位置仍未知（等最大 COMBO）
    const todoA = play.result.maxCombo == null ? '等最大 COMBO（MISS 位置未知；位置未知的範圍已包含實際值）' : false;
    test(`實打分數 ${no}：KiLLKiSS × 母雞卡 落在引擎（A）的範圍內`, { todo: todoA }, (t) => {
      const r = E.estimateWithJudgements(idx, acctStateNow, team, pcK, power, o);
      t.diagnostic(`綜合力 ${power.total}；A：平均 ${r.total}、範圍 ${r.range.min}～${r.range.max}（${r.positions.count} 種位置）；實際 ${a}（與平均差 ${((a / r.total - 1) * 100).toFixed(2)}%）`);
      assert.ok(a >= r.range.min && a <= r.range.max, `範圍 ${r.range.min}～${r.range.max}`);
    });
  }
  test('以第 12 筆（FC）為基準：第 10 筆少 2.55% 只有 A（COMBO 歸零）相容，B（只少一顆）不相容；第 11 筆兩者都相容', (t) => {
    const r = runKillkiss({ N: 4000 });
    for (const [k, v] of Object.entries(r.rel)) t.diagnostic(`${k}：實際 ${(v.obs * 100).toFixed(2)}%；模型中位數 ${(v.median * 100).toFixed(2)}%、5%～95% ${(v.p5 * 100).toFixed(2)}%～${(v.p95 * 100).toFixed(2)}%；百分位 ${v.pct.toFixed(1)}%`);
    const A10 = r.rel['A#10/#12'];
    const B10 = r.rel['B#10/#12'];
    assert.ok(A10.pct > 2.5 && A10.pct < 97.5, `A#10 百分位 ${A10.pct}`);
    assert.ok(B10.obs < B10.min, `B 的模擬最低 ${(B10.min * 100).toFixed(2)}%，實際 ${(B10.obs * 100).toFixed(2)}%`);
    for (const k of ['A#11/#12', 'B#11/#12']) assert.ok(r.rel[k].pct > 2.5 && r.rel[k].pct < 97.5, `${k} 百分位 ${r.rel[k].pct}`);
  });
}

// ---------------- 第 13 筆：〈Symbol III : ▽〉EXPERT（Lv21）× 母雞卡 綜合力，AP（使用者確認隊伍、遊戲綜合力 1,244,313）----------------
// 同一支母雞卡隊在別首歌正常 → 〈KiLLKiSS〉的偏低不在隊伍。
{
  const play13 = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation/2026-11-28-normal/symbol3-expert-avemujica-power-1.json'), 'utf8'));
  test('實打分數 #13：Symbol III : ▽ × 母雞卡（AP）綜合力＝遊戲、分數落在 120 種技能順序的範圍內', (t) => {
    const team = { leaderSlot: play13.team.slots.findIndex((s) => s.leader), slots: play13.team.slots.map((s) => ({ cardId: s.cardId, snapId: s.snapId })) };
    const song = idx.songs.get(play13.song.id);
    const pc = E.prepareChart(idx, JSON.parse(fs.readFileSync(path.join(ROOT, `web/data/charts/${play13.song.id}/${play13.song.difficulty}.json`), 'utf8')));
    const power = E.computeTeamPower(idx, acctStateNow, team, song);
    assert.equal(power.total, play13.team.powerInGame);
    const s = E.estimateScore(idx, acctStateNow, team, pc, power, { orderRange: true });
    const a = play13.result.score;
    t.diagnostic(`Lv${play13.song.level} 平均 ${s.total}、範圍 ${s.range.min}～${s.range.max}；實際 ${a}（與平均差 ${((a / s.total - 1) * 100).toFixed(2)}%，贏過 ${s.range.scores.filter((x) => x < a).length}/120）`);
    assert.deepEqual(s.warnings, []);
    assert.ok(a >= s.range.min && a <= s.range.max);
  });
}

// ---------------- 第 14 筆：〈Ave Mujica〉EXPERT（Lv27）× 母雞卡，FULL COMBO 1018（GREAT 2），6,114,039（使用者確認）----------------
// 譜面資料 1026 個判定 ≠ 遊戲 1018（chartdb 重建滑條中間 COMBO 判定的差異）。把多的 8 個拿掉（各種位置）預估只變 ≤0.13%，仍偏低約 2%。
// 原本與〈KiLLKiSS〉同樣偏低約 2%；原因是長押／guide 的中間點其實是 10%（D18），修正後在範圍內。
{
  const play14 = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation/2026-11-28-normal/avemujica-expert-avemujica-power-1.json'), 'utf8'));
  const team14 = { leaderSlot: play14.team.slots.findIndex((s) => s.leader), slots: play14.team.slots.map((s) => ({ cardId: s.cardId, snapId: s.snapId })) };
  const pc14 = E.prepareChart(idx, JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/charts/100026/expert.json'), 'utf8')));
  const est14 = () => {
    const power = E.computeTeamPower(idx, acctStateNow, team14, idx.songs.get(100026));
    const g = play14.result.great ?? 0;
    return { power, s: E.estimateScore(idx, acctStateNow, team14, pc14, power, { perfectRate: (play14.result.maxCombo - g) / play14.result.maxCombo, orderRange: true }) };
  };
  test('實打分數 #14：Ave Mujica × 母雞卡（FC）落在 120 種順序的範圍內（D18 判定權重修正後；修正前 −2.09%、範圍外）', (t) => {
    const { power, s } = est14();
    const a = play14.result.score;
    t.diagnostic(`綜合力 ${power.total}；換算音符數 ${pc14.divisor}；平均 ${s.total}、範圍 ${s.range.min}～${s.range.max}；實際 ${a}（${((a / s.total - 1) * 100).toFixed(2)}%）；譜面 ${pc14.n} 個判定、遊戲 ${play14.result.maxCombo}`);
    assert.equal(power.total, 1244313);
    assert.equal(play14.result.maxCombo, idx.songs.get(100026).charts.expert.notes, '遊戲的 FC 數＝master fullComboCount');
    assert.ok(a >= s.range.min && a <= s.range.max);
  });
}


// ---------------- 第 15 筆：〈KiLLKiSS〉× 母雞卡 整場錄影（validation/2026-11-28-normal/killkiss-expert-video-1.json）----------------
// 影片量到：五人各發動一次、順序＝若麥→海鈴→睦→祥子→初華（格位 4,2,1,0,3）、MISS 在第 518 個判定（索引 517）、P746／G2／M1、6,284,167。
// 這筆是 D18 的依據：單顆基礎分 +6689（換算音符數 631）、長押／guide 中間點 10%、連擊加成用「之前」的 COMBO 數。
{
  const v15 = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation/2026-11-28-normal/killkiss-expert-video-1.json'), 'utf8'));
  test('實打分數 #15（錄影）：換算音符數 631、單顆基礎分 6689（＝影片）；已知順序與 MISS 位置的重建與實際相差 < 0.2%', (t) => {
    const team = { leaderSlot: v15.team.slots.findIndex((s) => s.leader), slots: v15.team.slots.map((s) => ({ cardId: s.cardId, snapId: s.snapId })) };
    const song = idx.songs.get(100027);
    const pc = E.prepareChart(idx, JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/charts/100027/expert.json'), 'utf8')));
    const power = E.computeTeamPower(idx, acctStateNow, team, song);
    assert.equal(pc.divisor, 631);
    assert.equal(Math.floor((power.total * 3 * pc.levelFactor) / pc.divisor), 6689, '影片：無連擊加成時一顆 PERFECT +6689');
    const j = v15.result.judgements;
    assert.equal(j.perfect + j.great + j.good + j.bad + j.miss, pc.n);
    const bks = [{ i: 517, type: 'miss' }];
    const r = estimateScoreForOrder(idx, acctStateNow, team, E.applyBreaks(pc, bks), power, { judgeMix: E.judgeMixOf(pc.n, j), lifeAtSkill: E.lifeAtSkills(idx, pc, bks), releaseAt: [517] }, [4, 2, 1, 0, 3]);
    const a = v15.result.score;
    t.diagnostic(`重建 ${r.total}（GREAT 用期望值）、實際 ${a}（${((a / r.total - 1) * 100).toFixed(3)}%）`);
    assert.ok(Math.abs(a / r.total - 1) < 0.002);
  });
}

// ---------------- 〈春日影〉兩個版本的樂團確認畫面綜合力（使用者口述）：Mygo 綜合力隊 ----------------
// 100007「春日影(MyGO!!!!! ver.)」1,451,433（拿手樂曲 MyGO 全員＋紫苑屬性）、100091「春日影」（CRYCHIC，無樂團／tag）1,344,503（琉金屬性、無拿手）。
// 確認：沒有樂團／tag 的歌不給拿手樂曲加成（引擎現行規則）。實打 7,399,685 是 MyGO ver.（使用者確認；−0.75%、範圍內）。
{
  const hk = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation/2026-11-28-normal/haruhikage-expert-mygo-power-1.json'), 'utf8'));
  const team = { leaderSlot: hk.team.slots.findIndex((s) => s.leader), slots: hk.team.slots.map((s) => ({ cardId: s.cardId, snapId: s.snapId })) };
  test('春日影兩個版本：Mygo 綜合力隊的樂團確認畫面綜合力＝引擎（1,451,433／1,344,503）', () => {
    for (const [id, v] of Object.entries(hk.songIdentification.bandConfirmPower)) assert.equal(E.computeTeamPower(idx, acctStateNow, team, idx.songs.get(Number(id))).total, v, id);
  });
  test('實打分數 #16：春日影(MyGO!!!!! ver.)（100007）AP 7,399,685 落在 120 種順序的範圍內（使用者確認版本）', (t) => {
    assert.equal(hk.song.id, 100007);
    const song = idx.songs.get(100007);
    const pc = E.prepareChart(idx, JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/charts/100007/expert.json'), 'utf8')));
    const s = E.estimateScore(idx, acctStateNow, team, pc, E.computeTeamPower(idx, acctStateNow, team, song), { orderRange: true });
    t.diagnostic(`100007：平均 ${s.total}、範圍 ${s.range.min}～${s.range.max}；實際 ${hk.result.score}（${((hk.result.score / s.total - 1) * 100).toFixed(2)}%）`);
    assert.ok(hk.result.score >= s.range.min && hk.result.score <= s.range.max);
  });
}
