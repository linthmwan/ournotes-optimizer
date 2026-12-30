// 激奏舞台「記錄這場」：紀錄格式、最小帳號資料、檢查與比較、瀏覽器清單、對話框，以及 tools/play-record.mjs。
// 分數一律和引擎當下的輸出互相比較，不寫死數字（計數規則改了也不用改這裡）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as E from '../src/engine/index.js';
import * as R from '../web/play-record-model.js';
import { optimizeArenaRows, rescoreArenaTeam, swapArenaMembers } from '../web/arena-swap.js';
import { buildGekisou, openRecordDialog, buildRecordList } from '../web/ui-gekisou.js';
import { arenaFixture } from './arena-fixture.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = file => JSON.parse(fs.readFileSync(new URL('../web/' + file, import.meta.url)));
const idx = E.createIndex(read('data/game.json'));
// 公開範例帳號。直接讀 web/presets，不經 tools/preset-path.mjs（那會優先讀本機的個人卡庫）。
const example = read('presets/my-account.json').state;
const chart = song => E.prepareChart(idx, read('data/' + song.charts.expert.file));
const NOW = Date.UTC(2026, 11, 23, 4, 30); // 台灣時間 12/23 12:30

const makeTeam = (cards, snaps, leaderSlot = 2) => ({ leaderSlot, slots: cards.map((cardId, i) => ({ cardId, snapId: snaps[i] })) });
// 和畫面一樣的 { team, power, score }，直接用完整帳號算。
function rowOf(state, song, pc, team, { missions, musicType, ranks, ...settings }) {
  const power = E.computeTeamPower(idx, state, team, { ...song, musicType, gekisouMissions: missions });
  return { team, power: power.total, score: E.estimateGekisouScore(idx, state, team, pc, power, { ...settings, missions, ranks }) };
}
const draftOf = (state, song, row, stage, settings) => R.buildRecord(idx, state, {
  songId: song.id, difficulty: 'expert', bandId: stage.bandId, musicType: stage.musicType, source: stage.source ?? 'manual', row, settings, now: NOW });
// 把預估原封不動填進實際成績：所有比值都應該是 1。
function asPredicted(draft) {
  const record = structuredClone(draft), p = record.predicted, n = record.song.notes;
  record.actual = { totalScore: p.total, gekisouBonus: p.bonus,
    judgements: { perfect: n, great: 0, good: 0, bad: 0, miss: 0 }, maxCombo: n,
    sections: p.points.map((points, i) => ({ rank: record.settings.ranksAssumed[i], myPoints: points, bestPoints: points })) };
  return record;
}
const memory = (seed = {}) => {
  const data = new Map(Object.entries(seed));
  return { data, getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, String(value)); } };
};
const allKeys = value => !value || typeof value !== 'object' ? [] :
  Object.entries(value).flatMap(([key, child]) => [...(Array.isArray(value) ? [] : [key]), ...allKeys(child)]);

// 範例帳號、MyGO!!!!! 的 COMBO 舞台：好幾個測試共用這一場。
const song1 = idx.songs.get(100001), pc1 = chart(song1);
const comboSettings = { perfectRate: 1, lifeAtActivation: 1000, justRate: 0.3 };
const comboTeam = makeTeam([51, 52, 28, 29, 30], [4, 56, 87, 54, 63]);
const comboRow = rowOf(example, song1, pc1, comboTeam, { ...comboSettings, missions: [1, 1, 1], musicType: 3, ranks: [1, 2, 3] });
const comboDraft = draftOf(example, song1, comboRow, { bandId: 1, musicType: 3 }, comboSettings);

test('紀錄只帶五張卡與五張快照，重算的綜合力與分數和完整帳號完全相同', () => {
  const fixture = arenaFixture(idx);
  delete fixture.cards[53].gekisouSkillLevel; // 有資料但缺激奏技能等級 → 模型要提醒，子集也要提醒
  const song5 = idx.songs.get(100080), pc5 = chart(song5);
  const cases = [
    // 範例帳號：86 號卡與 89、90 號快照沒有個別資料（走預設值），無屬性舞台、LUCK
    [example, song1, pc1, makeTeam([51, 86, 28, 29, 30], [90, 89, 4, 56, 87]),
      { missions: [2, 2, 2], musicType: 99, ranks: [2, 1, 5], perfectRate: 0.9, lifeAtActivation: 800, justRate: 0.3 }, 1],
    [example, song1, pc1, comboTeam, { missions: [3, 3, 3], musicType: 3, ranks: [1, 2, 3], perfectRate: 0.97, lifeAtActivation: 1000, justRate: 0.55 }, 1],
    // 合成卡庫：三種挑戰混合，隊上有 Lv.3 的激奏技能與突破 1 的快照
    [fixture, song1, pc1, makeTeam([53, 52, 87, 72, 51], [56, 54, 88, 4, 90]),
      { missions: [1, 3, 2], musicType: 1, ranks: [3, 2, 4], perfectRate: 1, lifeAtActivation: 600, justRate: 0.3 }, 1],
    // 全卡池預設（沒有任何個別資料）：歌曲自己的屬性與三區判定
    [E.emptyState(), song5, pc5, makeTeam([21, 22, 23, 24, 25], [1, 2, 3, 4, 5], 0),
      { missions: song5.gekisouMissions, musicType: song5.musicType, ranks: [1, 1, 1], perfectRate: 1, lifeAtActivation: 1000, justRate: 0.3 }, 5],
  ];
  const warned = [];
  for (const [state, song, pc, team, { missions, musicType, ranks, ...settings }, bandId] of cases) {
    const row = rowOf(state, song, pc, team, { missions, musicType, ranks, ...settings });
    const record = draftOf(state, song, row, { bandId, musicType }, settings);
    const ids = key => team.slots.map(s => String(s[key])).filter(id => state[key === 'cardId' ? 'cards' : 'snaps'][id]).sort();
    assert.deepEqual(Object.keys(record.state.cards).sort(), ids('cardId'));
    assert.deepEqual(Object.keys(record.state.snaps).sort(), ids('snapId'));
    assert.deepEqual(record.state.account, state.account);
    assert.deepEqual(record.state.defaults, state.defaults);
    const stage = { ...song, musicType, gekisouMissions: missions };
    assert.deepEqual(E.computeTeamPower(idx, record.state, team, stage), E.computeTeamPower(idx, state, team, stage));
    const replay = R.replayRecord(idx, R.parseRecord(R.serializeRecord(record)), pc);
    assert.equal(replay.power, row.power);
    assert.deepEqual(replay.score, row.score);
    assert.deepEqual(R.predictionOf(replay), record.predicted);
    warned.push(...row.score.warnings);
  }
  assert.ok(warned.length > 0, '測試案例要涵蓋模型提醒（有資料但缺激奏技能等級的卡）');
});

test('記錄的是畫面上那一排：挑戰優先用自己的名次，手動換位後記手動隊', () => {
  const opts = { bandId: 1, mission: 3, musicType: 3, ranks: [1, 2, 3], challengeRanks: [2, 2, 1], justRate: 0.55, perfectRate: 0.97, lifeAtActivation: 800 };
  const settings = { perfectRate: opts.perfectRate, lifeAtActivation: opts.lifeAtActivation, justRate: opts.justRate };
  const { best, challenge } = optimizeArenaRows(idx, example, song1, pc1, opts);
  const manual = rescoreArenaTeam(idx, example, song1, pc1, opts, challenge, swapArenaMembers(challenge.team, 0, 2));
  for (const [row, ranks] of [[best, opts.ranks], [challenge, opts.challengeRanks], [manual, opts.challengeRanks]]) {
    const record = draftOf(example, song1, row, { bandId: 1, musicType: 3, source: 'schedule' }, settings);
    assert.deepEqual(record.settings, { ...settings, ranksAssumed: ranks });
    assert.deepEqual(record.team, { leaderSlot: row.team.leaderSlot, slots: row.team.slots.map(s => ({ cardId: s.cardId, snapId: s.snapId ?? null })) });
    assert.equal(record.predicted.total, row.score.total);
    assert.equal(record.predicted.power, row.power);
    assert.deepEqual(R.replayRecord(idx, record, pc1).score, row.score);
  }
  const record = draftOf(example, song1, best, { bandId: 1, musicType: 3, source: 'schedule' }, settings);
  assert.deepEqual({ format: record.format, v: record.v, mode: record.mode }, { format: 'ournotes-play-record', v: 1, mode: 'arena' });
  assert.equal(record.recordedAt, new Date(NOW).toISOString());
  assert.equal(record.playedOn, '2026-12-23');
  assert.deepEqual(record.data, { rawVersion: idx.game.meta.rawVersion, builtAt: idx.game.meta.builtAt });
  assert.deepEqual(record.song, { id: 100001, title: song1.title, difficulty: 'expert', notes: song1.charts.expert.notes });
  assert.deepEqual(record.stage, { bandId: 1, musicType: 3, missions: [3, 3, 3], source: 'schedule', rankTable: idx.scoring.gekisouRankBonus[1] });
  assert.equal(record.accountFingerprint, E.stateFingerprint(example));
  assert.deepEqual(record.predicted, { power: best.power, total: best.score.total, play: best.score.play, bonus: best.score.bonus,
    sectionScores: best.score.sectionScores, sectionBonuses: best.score.sectionBonuses, points: best.score.points,
    rankPercents: best.score.rankPercents, warnings: [...best.score.warnings, ...best.score.unsupported] });
  assert.deepEqual(record.actual, R.emptyActual());
  // 目前的資料對不上時直接說明，不默默算出別的東西
  assert.throws(() => R.replayRecord(idx, record, chart(idx.songs.get(100080))), /樂曲與譜面不符/);
  assert.throws(() => R.replayRecord(idx, { ...record, team: { ...record.team, slots: record.team.slots.with(0, { cardId: 999999, snapId: null }) } }, pc1), /沒有卡片 999999/);
});

test('遊戲日在台灣時間 03:00 換日', () => {
  assert.equal(R.gameDay(E.gameTimeMs('2026/12/24 02:59:59')), '2026-12-23');
  assert.equal(R.gameDay(E.gameTimeMs('2026/12/24 03:00:00')), '2026-12-24');
});

test('序列化後可原樣讀回，格式、版本或結構不對就拒絕，多出來的欄位保留', () => {
  const record = asPredicted(comboDraft);
  const text = R.serializeRecord(record);
  assert.ok(text.endsWith('}\n'));
  assert.deepEqual(R.parseRecord(text), record);
  assert.deepEqual(R.parseRecord('\uFEFF' + text), record);
  assert.deepEqual(R.parseRecord(record), record);
  const extra = { ...record, futureField: { a: 1 }, stage: { ...record.stage, weather: 'sunny' } };
  assert.deepEqual(R.parseRecord(JSON.stringify(extra)), extra);
  assert.throws(() => R.parseRecord('{oops'), /不是有效的 JSON/);
  const broken = [
    [{ format: 'ournotes-account' }, /不是 ournotes-play-record 檔/],
    [{ v: 2 }, /不支援的版本 2/],
    [{ mode: 'live' }, /不支援的模式 live/],
    [{ playedOn: '2026/12/23' }, /playedOn/],
    [{ playedOn: '2026-02-30' }, /playedOn/],
    [{ playedOn: ['2026-12-23'] }, /playedOn/],
    [{ data: {} }, /data\.rawVersion/],
    [{ recordedAt: 'yesterday' }, /recordedAt/],
    [{ song: { ...record.song, notes: 0 } }, /song/],
    [{ stage: { ...record.stage, missions: [1, 4, 1] } }, /stage/],
    [{ stage: { ...record.stage, source: 'guess' } }, /stage/],
    [{ stage: { ...record.stage, rankTable: [[250, 190]] } }, /rankTable/],
    [{ team: { ...record.team, slots: record.team.slots.slice(0, 4) } }, /team/],
    [{ team: { ...record.team, slots: record.team.slots.map(s => ({ ...s, cardId: 51 })) } }, /重複的卡片/],
    [{ state: { cards: {} } }, /state/],
    [{ state: { ...record.state, cards: { ...record.state.cards, 51: { level: 'abc' } } } }, /state\.cards\.51\.level 應為數字/],
    [{ state: { ...record.state, snaps: { 4: null } } }, /state\.snaps\.4/],
    [{ state: { ...record.state, account: { ...record.state.account, characterRanks: { 1: 'x' } } } }, /state\.account\.characterRanks\.1 應為數字/],
    [{ settings: { ...record.settings, ranksAssumed: [1, 2, 6] } }, /settings/],
    [{ predicted: { ...record.predicted, points: [1, 2] } }, /predicted/],
    [{ actual: { ...record.actual, sections: record.actual.sections.slice(0, 2) } }, /actual/],
    [{ actual: { ...record.actual, totalScore: '123' } }, /actual/],
    [{ actual: { ...record.actual, rows: [{ slot: 0 }] } }, /actual\.rows/],
    [{ actual: { ...record.actual, rows: [0, 1, 2, 3, 3].map(slot => ({ slot, cardScore: 1, snapScore: 1 })) } }, /actual\.rows/],
    [{ seq: 0 }, /seq/],
  ];
  for (const [patch, message] of broken) assert.throws(() => R.parseRecord({ ...record, ...patch }), message);
  for (const value of [null, [], 'null', 42]) assert.throws(() => R.parseRecord(value), /格式錯誤/);
  assert.throws(() => R.serializeRecord({ ...record, v: 3 }), /不支援的版本/);
});

test('表單欄位各有對應的紀錄欄位，空白不當成 0，格子編號換成從 0 起算', () => {
  const groups = R.actualFields(idx, comboDraft);
  const fields = groups.flatMap(g => g.fields);
  assert.equal(new Set(fields.map(f => f.id)).size, fields.length);
  assert.deepEqual(groups.map(g => g.legend).slice(2, 5), ['第 1 區 COMBO', '第 2 區 COMBO', '第 3 區 COMBO']);
  assert.deepEqual(fields.filter(f => f.required).map(f => f.id), ['totalScore', 'gekisouBonus', 'playedOn', 'rank0', 'rank1', 'rank2']);
  assert.equal(fields.find(f => f.id === 'playedOn').value, '2026-12-23');
  assert.match(fields.find(f => f.id === 'cardScore2').label, /^第 3 格 .+ 角色分數$/);
  assert.match(fields.find(f => f.id === 'notes').label, /不要寫其他玩家/);
  assert.deepEqual(R.applyInputs(comboDraft, {}), comboDraft);
  const values = Object.fromEntries(fields.filter(f => !f.type).map((f, i) => [f.id, String(i + 1)]));
  const record = R.applyInputs(comboDraft, { ...values, totalScore: ' 12,345,678 ', playedOn: '2026-12-22', skillOrder: '3 1 2 5 4', notes: '  第二場  ' });
  assert.equal(R.applyInputs(comboDraft, { playedOn: '' }).playedOn, '', '清空的日期不退回預設值，交給檢查擋下');
  assert.equal(record.actual.totalScore, 12345678);
  assert.equal(record.playedOn, '2026-12-22');
  assert.deepEqual(record.actual.skillOrder, [2, 0, 1, 4, 3]);
  assert.equal(record.actual.notes, '第二場');
  assert.deepEqual(record.actual.rows.map(x => x.slot), [0, 1, 2, 3, 4]);
  const used = new Set(allKeys(record.actual).filter(k => !['judgements', 'sections', 'rows', 'slot'].includes(k)));
  assert.equal(used.size, 15, '總分、BONUS、五種判定、最大 COMBO、三個區間欄位、兩個演出紀錄欄位、順序與備註');
  assert.equal(R.applyInputs(comboDraft, { great: '0' }).actual.judgements.great, 0);
  assert.equal(R.applyInputs(comboDraft, { great: '' }).actual.judgements.great, null);
  assert.equal(comboDraft.actual.totalScore, null, '不改動原本的草稿');
  R.parseRecord(R.serializeRecord(record));
});

test('實打成績的檢查：缺必填與不可能的數字擋下，對不上的只提醒', () => {
  const problems = (patch, sections) => {
    const record = asPredicted(comboDraft);
    Object.assign(record.actual, patch);
    sections?.forEach((s, i) => Object.assign(record.actual.sections[i], s));
    return R.validateActual(record);
  };
  const texts = (list, level) => list.filter(p => p.level === level).map(p => p.text).join('\n');
  const n = comboDraft.song.notes;
  assert.deepEqual(problems({}), []);
  const blank = R.validateActual(comboDraft);
  assert.equal(blank.length, 2, '沒填的欄位各併成一行');
  assert.match(texts(blank, 'error'), /^還沒填：總分、激奏 BONUS、第 1 區名次、第 2 區名次、第 3 區名次$/);
  assert.match(texts(blank, 'warn'), /未填：判定數、第 1 區我的成績、第 1 區 BEST PERFORMER.*可以先存/);
  assert.match(texts(problems({}, [{ rank: 6 }, { rank: 0 }]), 'error'), /第 1 區名次應為 1～5\n第 2 區名次應為 1～5/);
  assert.match(texts(problems({ gekisouBonus: comboDraft.predicted.total + 1 }), 'error'), /激奏 BONUS 不會比總分高/);
  assert.match(texts(problems({ totalScore: 12.5 }), 'error'), /總分應為 0 以上的整數/);
  assert.match(texts(problems({ totalScore: NaN }), 'error'), /總分應為 0 以上的整數/);
  assert.ok(texts(problems({ maxCombo: n + 1 }), 'error').includes('最大 COMBO 不會超過譜面的 ' + n + ' 個判定'));
  assert.equal(texts(problems({ maxCombo: n }), 'error'), '');
  assert.match(texts(problems({ skillOrder: [0, 1, 2, 3, 3] }), 'error'), /五個不重複的格子編號/);
  assert.match(texts(problems({ skillOrder: [0, 1, 2] }), 'error'), /五個不重複的格子編號/);
  assert.equal(texts(problems({ skillOrder: [4, 3, 2, 1, 0] }), 'error'), '');
  assert.match(texts(problems({ notes: 'x'.repeat(201) }), 'error'), /200 字/);
  for (const playedOn of ['12/23', '', '2026-02-30']) {
    assert.match(texts(R.validateActual({ ...asPredicted(comboDraft), playedOn }), 'error'), /遊玩日期/);
  }
  // 以下只提醒，仍可存檔
  const soft = [
    [problems({ judgements: { perfect: n - 10, great: 2, good: 0, bad: 0, miss: 0 } }), new RegExp('五項判定合計 ' + (n - 8) + '，這張譜面有 ' + n + ' 個判定')],
    [problems({ judgements: { perfect: n - 8, great: 0, good: 0, bad: 3, miss: 5 } }), /^有 BAD／MISS。模型假設全連/],
    [problems({ judgements: { perfect: n, great: null, good: null, bad: null, miss: null } }), /未填：部分判定數/],
    [problems({}, [{ myPoints: 10, bestPoints: 9 }]), /第 1 區我的成績高於 BEST PERFORMER/],
    [problems({}, [{ rank: 1, myPoints: 9, bestPoints: 10 }]), /第 1 區填第 1 名，成績卻低於 BEST PERFORMER/],
    [problems({}, [{}, { myPoints: null }]), /未填：第 2 區我的成績/],
  ];
  for (const [list, message] of soft) {
    assert.match(texts(list, 'warn'), message);
    assert.equal(texts(list, 'error'), '');
  }
  assert.equal(texts(problems({}, [{}, { rank: 2, myPoints: 9, bestPoints: 10 }]), 'warn'), '', '不是第 1 名，低於 BEST PERFORMER 很正常');
  // 演出紀錄十格：填完才核對加總，差太多只提醒
  const play = comboDraft.predicted.total - comboDraft.predicted.bonus;
  // 遊戲的十格合計每個判定約少 8 分（實打 7.6～8.4），這是正常的，不該提醒。
  const rows = gap => [0, 1, 2, 3, 4].map(slot => ({ slot, cardScore: slot ? 0 : play - 5 - (gap ?? 0), snapScore: slot === 4 ? gap == null ? null : 5 : 0 }));
  for (const perNote of [6, 7.6, 8.4, 10]) assert.deepEqual(problems({ rows: rows(Math.round(perNote * n)) }), [], String(perNote));
  for (const gap of [0, -100, 6 * n - 1, 10 * n + 1]) {
    const list = problems({ rows: rows(gap) });
    assert.match(texts(list, 'warn'), /演出紀錄十格合計 .*通常比總分 − BONUS .* 少 .*請檢查有沒有抄錯/, String(gap));
    assert.equal(texts(list, 'error'), '');
  }
  assert.match(texts(problems({ rows: rows(null) }), 'warn'), /未填：部分演出紀錄/);
  assert.match(texts(problems({ rows: rows(8 * n).with(4, { slot: 4, cardScore: 0, snapScore: -1 }) }), 'error'), /演出紀錄的分數應為 0 以上的整數/);
});

test('實際等於預估時比值都是 1，名次不同時用同一張倍率表重算 BONUS', () => {
  const record = asPredicted(comboDraft), p = record.predicted;
  const same = R.compareRecord(record);
  for (const key of ['total', 'play', 'bonus', 'totalAtRanks', 'bonusAtRanks']) {
    assert.equal(same[key].ratio, 1, key);
    assert.equal(same[key].model, same[key].actual, key);
  }
  assert.deepEqual(same.sections.map(s => s.points.ratio), [1, 1, 1]);
  assert.deepEqual(same.ranks, same.ranksAssumed);
  assert.deepEqual(same.perfectRate, { model: 1, actual: 1 });
  const lines = R.comparisonLines(same);
  assert.deepEqual(lines.map(l => l.label), ['總分', '演出分（總分 − BONUS）', '激奏 BONUS',
    '第 1 區 最大激奏 COMBO', '第 2 區 最大激奏 COMBO', '第 3 區 最大激奏 COMBO', 'PERFECT 率']);
  assert.ok(lines.every(l => l.level === 'ok'));
  assert.match(lines[0].text, /＝ 1\.000　相符（差 0\.0%）/);
  assert.match(lines[4].text, /第 2 名　BEST PERFORMER/);

  // 假設 1・2・3 名，實際 3・2・1 名：BONUS 依實際名次的倍率重算，不算成模型誤差
  const entered = [3, 2, 1];
  const moved = structuredClone(record);
  entered.forEach((rank, i) => { moved.actual.sections[i].rank = rank; });
  const engine = R.replayRecord(idx, moved, pc1, entered);
  assert.deepEqual(engine.score.rankPercents, entered.map((rank, i) => moved.stage.rankTable[i][rank - 1]), '倍率表與引擎相同');
  const expected = Math.floor(p.sectionScores[0] * engine.score.rankPercents[0] / 100) + p.sectionBonuses[1] +
    Math.floor(p.sectionScores[2] * engine.score.rankPercents[2] / 100);
  const cmp = R.compareRecord(moved);
  assert.equal(cmp.bonusAtRanks.model, expected);
  assert.notEqual(expected, p.bonus);
  // 紀錄存的是取整後的區間分，和引擎用原值算的 BONUS 每區最多差 2 分
  assert.ok(Math.abs(expected - engine.score.bonus) <= 4);
  assert.equal(cmp.totalAtRanks.model, p.play + expected);
  assert.equal(cmp.bonus.model, p.bonus, '假設名次的 BONUS 仍保留供對照');
  assert.equal(cmp.play.ratio, 1, '演出分不受名次影響');
  assert.deepEqual(cmp.sections.map(s => [s.rankAssumed, s.rank]), [[1, 3], [2, 2], [3, 1]]);
  const movedLines = R.comparisonLines(cmp);
  assert.match(movedLines[0].label, /總分（BONUS 依實際名次重算）/);
  assert.match(movedLines[2].label, /實際名次 3・2・1 名/);
  assert.match(movedLines[3].label, /假設名次 1・2・3 名/);
  assert.match(movedLines[4].text, /第 3 名（假設第 1 名）/);
  // 回放工具改用引擎依實際名次重算的預估：實打若剛好等於它，比值就是 1
  moved.actual.gekisouBonus = engine.score.bonus;
  moved.actual.totalScore = engine.score.total;
  const replayed = R.compareRecord(moved, { predicted: R.predictionOf(engine), ranks: entered });
  assert.equal(replayed.bonus.ratio, 1);
  assert.equal(replayed.total.ratio, 1);
  assert.equal(replayed.bonusAtRanks.model, engine.score.bonus);
  assert.ok(Math.abs(R.compareRecord(moved).bonusAtRanks.ratio - 1) < 1e-5);

  // 判定數換算的 PERFECT 率、低估與高估的說法
  moved.actual.judgements = { perfect: 720, great: 30, good: 10, bad: 3, miss: 5 };
  assert.equal(R.compareRecord(moved).perfectRate.actual, 720 / 760, 'BAD／MISS 不算在分母');
  assert.match(R.comparisonLines(R.compareRecord(moved)).at(-1).text, /判定數換算 94\.7%，設定 100\.0%/);
  assert.deepEqual(R.verdict(null), { level: 'none', text: '缺資料' });
  assert.deepEqual(R.verdict(1.019), { level: 'ok', text: '相符（差 1.9%）' });
  assert.deepEqual(R.verdict(1.05), { level: 'near', text: '略有差距，實際比模型高 5.0%' });
  assert.deepEqual(R.verdict(0.9), { level: 'off', text: '實際比模型低 10.0%' });

  // JUST 與 LUCK 的單區成績只列差距，不評成高估或低估；COMBO 照常評
  const sectionLine = mission => R.comparisonLines({ ...R.compareRecord(moved), sections: [{ mission, rankAssumed: 1, rank: 1,
    points: { actual: 114, model: 281, ratio: 114 / 281 }, bestPoints: null }] }).find(l => l.label.startsWith('第 1 區'));
  for (const mission of [2, 3]) {
    assert.equal(sectionLine(mission).level, 'none');
    assert.match(sectionLine(mission).text, /＝ 0\.406　差 -59\.4%（單場起伏大，僅供參考）　第 1 名$/);
  }
  assert.equal(sectionLine(1).level, 'off');
  // 還沒填名次：不重算，也不會出錯
  const empty = R.compareRecord(comboDraft);
  assert.equal(empty.ranks, null);
  assert.equal(empty.bonusAtRanks, null);
  assert.equal(empty.total.ratio, null);
  assert.match(R.comparisonLines(empty)[0].text, /尚未填實際值/);
});

test('紀錄裡沒有玩家名稱或 ID，帳號資料夾帶的其他欄位都不會跟著存', () => {
  const state = structuredClone(example);
  state.account.playerName = 'someone';
  state.account.profile = { nickname: 'someone', level: 80 };
  state.account.playerId = 20012345678;
  state.account.characterRanks.uid = 20012345678;
  state.defaults.userId = 20012345678;
  state.cards[51].memo = 'someone';
  state.cards[51].ownerId = 20012345678;
  state.snaps[4].owner = 'someone';
  state.snaps[4].obtainedAt = 20012345678;
  const row = rowOf(state, song1, pc1, comboTeam, { ...comboSettings, missions: [1, 1, 1], musicType: 3, ranks: [1, 2, 3] });
  assert.deepEqual(row.score, comboRow.score);
  const fields = R.actualFields(idx, comboDraft).flatMap(g => g.fields);
  const record = R.applyInputs(draftOf(state, song1, row, { bandId: 1, musicType: 3 }, comboSettings),
    Object.fromEntries(fields.map(f => [f.id, f.type === 'text' ? '3 1 2 5 4' : f.type ? '2026-12-23' : '1'])));
  const text = R.serializeRecord({ ...record, seq: 3 });
  assert.equal(/someone|20012345678/.test(text), false);
  assert.deepEqual(allKeys(JSON.parse(text)).filter(key => /name|player|nick|user|owner|uid/i.test(key)), []);
  assert.deepEqual(record.state.cards[51], example.cards[51]);
  assert.deepEqual(record.state.snaps[4], example.snaps[4]);
  assert.deepEqual([record.state.account, record.state.defaults], [example.account, example.defaults]);
  // 整份紀錄只有這些字串：格式、時間、資料版本、歌名、難度、來源、指紋、模型提醒、自己的備註
  const strings = new Set();
  (function scan(value, key) {
    if (typeof value === 'string') strings.add(key);
    else if (Array.isArray(value)) value.forEach(child => scan(child, key));
    else if (value && typeof value === 'object') for (const [k, child] of Object.entries(value)) scan(child, k);
  })(JSON.parse(text));
  strings.delete('warnings');
  assert.deepEqual([...strings].sort(), ['accountFingerprint', 'builtAt', 'difficulty', 'format', 'mode', 'notes', 'playedOn', 'rawVersion', 'recordedAt', 'source', 'title']);
});

test('等級寫成文字的匯入檔，子集重算仍和完整帳號相同，不會變成預設的滿等', () => {
  const state = structuredClone(example);
  state.cards[51].level = '40';
  state.snaps[4].rank = '2';
  const row = rowOf(state, song1, pc1, comboTeam, { ...comboSettings, missions: [1, 1, 1], musicType: 3, ranks: [1, 2, 3] });
  assert.notEqual(row.power, comboRow.power);
  const record = draftOf(state, song1, row, { bandId: 1, musicType: 3 }, comboSettings);
  assert.equal(record.state.cards[51].level, 40);
  assert.deepEqual(R.predictionOf(R.replayRecord(idx, R.parseRecord(R.serializeRecord(record)), pc1)), record.predicted);
});

test('檔名由日期、樂曲與當天第幾場組成，刪掉別場或重新下載都不變', () => {
  const storage = memory();
  let clock = NOW;
  const play = (draft, playedOn = draft.playedOn) => R.saveRecord(storage, { ...asPredicted(draft), playedOn, recordedAt: new Date(clock += 60000).toISOString() });
  const other = draftOf(example, idx.songs.get(100002), { ...comboRow }, { bandId: 1, musicType: 3 }, comboSettings);
  const first = play(comboDraft), second = play(comboDraft), elsewhere = play(other), yesterday = play(comboDraft, '2026-12-22');
  assert.ok([first, second, elsewhere, yesterday].every(r => r.stored));
  assert.deepEqual([first, second, elsewhere, yesterday].map(r => R.recordFileName(r.record)),
    ['arena-2026-12-23-100001-1.json', 'arena-2026-12-23-100001-2.json', 'arena-2026-12-23-100002-1.json', 'arena-2026-12-22-100001-1.json']);
  assert.equal(R.recordFileName(comboDraft), 'arena-2026-12-23-100001-1.json', '還沒編號的草稿當第 1 場');
  assert.deepEqual(R.listRecords(storage).map(R.recordFileName),
    ['arena-2026-12-22-100001-1.json', 'arena-2026-12-23-100002-1.json', 'arena-2026-12-23-100001-2.json', 'arena-2026-12-23-100001-1.json'], '最新的在最前面');
  assert.ok(R.removeRecord(storage, first.record));
  assert.deepEqual(R.listRecords(storage).map(R.recordFileName),
    ['arena-2026-12-22-100001-1.json', 'arena-2026-12-23-100002-1.json', 'arena-2026-12-23-100001-2.json']);
  assert.equal(R.recordFileName(R.parseRecord(R.serializeRecord(second.record))), 'arena-2026-12-23-100001-2.json');
  assert.equal(R.recordFileName(play(comboDraft).record), 'arena-2026-12-23-100001-3.json', '刪掉第 1 場後，新的一場不會撞到第 2 場的檔名');
  assert.match(R.recordLabel(second.record), /^2026-12-23　.+ ・ EXPERT ・ COMBO　實際 [\d,]+ ／ 預估 [\d,]+$/);
});

test('瀏覽器清單：壞掉的儲存內容當成空的，寫不進去時照樣交出紀錄，超過上限丟最舊的', () => {
  const record = asPredicted(comboDraft);
  const good = JSON.stringify([{ ...record, seq: 1 }]);
  assert.equal(R.RECORDS_KEY, 'ournotes-optimizer:play-records');
  assert.deepEqual(R.listRecords(memory()), []);
  for (const junk of ['{oops', '{"a":1}', 'null', '42', '"text"', '[1,null,"x",{"format":"other"}]']) {
    assert.deepEqual(R.listRecords(memory({ [R.RECORDS_KEY]: junk })), [], junk);
  }
  // 壞掉的單筆略過，其餘保留
  const mixed = memory({ [R.RECORDS_KEY]: JSON.stringify([{ format: 'ournotes-play-record', v: 99 }, { ...record, seq: 1 }, 'x']) });
  assert.deepEqual(R.listRecords(mixed).map(R.recordFileName), ['arena-2026-12-23-100001-1.json']);
  assert.equal(R.saveRecord(mixed, record).record.seq, 2);
  assert.equal(JSON.parse(mixed.data.get(R.RECORDS_KEY)).length, 2, '下次寫入時順手清掉壞掉的項目');
  // 停用或寫滿的儲存空間
  const unreadable = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); } };
  assert.deepEqual(R.listRecords(unreadable), []);
  assert.deepEqual(R.listRecords(undefined), []);
  const full = { getItem: () => good, setItem() { throw new Error('QuotaExceededError'); } };
  const kept = R.saveRecord(full, record);
  assert.equal(kept.stored, false);
  assert.equal(kept.record.seq, 2);
  assert.equal(R.removeRecord(full, record), false);
  // 上限
  const storage = memory();
  for (let i = 0; i < R.RECORDS_CAP + 3; i++) R.saveRecord(storage, { ...record, recordedAt: new Date(NOW + i * 60000).toISOString() });
  const list = R.listRecords(storage);
  assert.equal(list.length, R.RECORDS_CAP);
  assert.equal(list[0].seq, R.RECORDS_CAP + 3);
  assert.equal(list.at(-1).seq, 4);
});

// ---- 對話框（最小的假 DOM，寫法同 tests/otonote-ui.test.mjs） ----
class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.attrs = {}; this.on = {}; this.value = ''; this.style = {}; }
  classList = { add() {}, remove() {}, toggle() {} };
  setAttribute(key, value) { this.attrs[key] = String(value); }
  getAttribute(key) { return this.attrs[key] ?? null; }
  removeAttribute(key) { delete this.attrs[key]; }
  addEventListener(key, action) { this.on[key] = action; }
  // 和真的 DOM 一樣：不是節點的東西（例如整個陣列）會被轉成文字
  append(...nodes) { for (const node of nodes) { if (node instanceof Element) node.parent = this; this.children.push(node instanceof Element ? node : String(node)); } }
  // 換掉的節點要和頁面脫離，才測得出重畫後原本的按鈕已經不在
  replaceChildren(...nodes) { for (const c of this.children) if (c instanceof Element) c.parent = null; this.children = []; this.append(...nodes); }
  remove() { this.parent?.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
  focus() { globalThis.document.activeElement = this; }
  contains(node) { for (let n = node; n; n = n.parent) if (n === this) return true; return false; }
  click() { if (!this.disabled) this.on.click?.({ target: this, currentTarget: this }); }
  get hidden() { return 'hidden' in this.attrs; }
  set hidden(on) { if (on) this.attrs.hidden = ''; else delete this.attrs.hidden; }
  get firstChild() { return this.children[0]; }
  get textContent() { return this.children.map(c => typeof c === 'string' ? c : c.textContent).join(''); }
  set textContent(text) { this.children = [String(text)]; }
  all(test, out = []) {
    for (const c of this.children) if (c instanceof Element) { if (test(c)) out.push(c); c.all(test, out); }
    return out;
  }
  // 只支援用到的兩種寫法：標籤名與 [屬性="值"]
  querySelector(selector) {
    const [, key, value] = selector.match(/^\[([\w-]+)="(.*)"\]$/) ?? [];
    return this.all(e => key ? e.attrs[key] === value : e.tag === selector)[0] ?? null;
  }
}
function dom(t) {
  const keys = new Set(), body = new Element('body');
  globalThis.Node = Element;
  globalThis.document = { body, activeElement: body, createElement: tag => new Element(tag), createTextNode: text => String(text),
    createElementNS: (ns, tag) => new Element(tag), querySelector: selector => selector === '.toast' ? body.all(e => e.className === 'toast')[0] ?? null : null,
    addEventListener: (type, action) => keys.add(action), removeEventListener: (type, action) => keys.delete(action),
    contains(node) { for (let n = node; n; n = n.parent) if (n === body) return true; return false; } };
  t.after(() => { delete globalThis.Node; delete globalThis.document; });
  return { body, press: key => { for (const action of [...keys]) action({ key, preventDefault() {} }); }, listeners: keys };
}

test('對話框列出唯讀資訊與有標籤的輸入框，邊填邊比較，通過檢查才交出下載內容', t => {
  const { body, press, listeners } = dom(t);
  const opener = new Element('button');
  body.append(opener);
  opener.focus();
  const storage = memory(), downloads = [], notices = [];
  let closed = 0;
  const open = () => openRecordDialog(idx, comboDraft, { storage, download: (name, text) => downloads.push({ name, text }),
    notify: text => notices.push(text), onClose: () => closed++ });
  const dialog = open();
  const box = body.children.at(-1).firstChild;
  assert.equal(body.children.at(-1).className, 'modal-bg');
  assert.deepEqual([box.attrs.role, box.attrs['aria-modal']], ['dialog', 'true']);
  const title = box.all(e => e.tag === 'h2')[0];
  assert.equal(box.attrs['aria-labelledby'], title.attrs.id);
  assert.match(title.textContent, /^記錄這場 ・ .+ ・ EXPERT Lv\.\d+$/);
  const facts = box.all(e => e.className === 'note record-facts')[0].textContent;
  for (const line of [...R.recordFacts(idx, comboDraft).members, 'MyGO!!!!! ・ 翡翠 ・ COMBO → COMBO → COMBO（手動指定）', '假設第 3 名']) assert.ok(facts.includes(line), line);
  // 每個輸入框都有 for 對得上的標籤，數字欄給手機數字鍵盤
  const inputs = box.all(e => e.tag === 'input'), labels = box.all(e => e.tag === 'label');
  assert.equal(inputs.length, R.actualFields(idx, comboDraft).flatMap(g => g.fields).length);
  assert.deepEqual(labels.map(l => l.attrs.for), inputs.map(i => i.attrs.id));
  assert.ok(labels.every(l => l.textContent.length > 0));
  for (const input of inputs) {
    if (input.attrs.type === 'number') assert.deepEqual([input.attrs.inputmode, input.attrs.step], ['numeric', '1'], input.attrs.id);
    else assert.equal(input.attrs.inputmode, undefined);
  }
  assert.deepEqual(inputs.slice(0, 3).map(i => i.attrs.id), ['play-record-totalScore', 'play-record-gekisouBonus', 'play-record-playedOn']);
  assert.deepEqual([dialog.inputs.get('rank0').attrs.min, dialog.inputs.get('rank0').attrs.max], ['1', '5']);
  assert.equal(dialog.inputs.get('playedOn').value, '2026-12-23');
  assert.equal(document.activeElement, dialog.inputs.get('totalScore'));
  // 一開始缺必填，不能下載
  const save = box.all(e => e.tag === 'button' && e.textContent === '下載 JSON')[0];
  const problems = box.all(e => e.className === 'record-problems')[0], compare = box.all(e => e.className === 'record-compare')[0];
  assert.equal(save.disabled, true);
  assert.match(problems.textContent, /還沒填：總分、激奏 BONUS/);
  assert.match(compare.textContent, /總分　模型 [\d,]+，尚未填實際值/);
  save.click();
  assert.equal(downloads.length, 0);
  // 邊填邊更新
  const type = (id, value) => { const input = dialog.inputs.get(id); input.value = String(value); input.on.input(); };
  const p = comboDraft.predicted;
  type('totalScore', p.total);
  type('gekisouBonus', p.total + 1);
  assert.match(problems.textContent, /激奏 BONUS 不會比總分高/);
  type('gekisouBonus', p.bonus);
  [1, 2, 3].forEach((rank, i) => type('rank' + i, rank));
  assert.equal(save.disabled, false);
  assert.match(compare.textContent, /總分　實際 [\d,]+ ÷ 模型 [\d,]+ ＝ 1\.000　相符/);
  assert.equal(problems.all(e => e.className === 'err').length, 0);
  assert.equal(problems.all(e => e.className === 'warn-inline').length, 1);
  type('rank0', 2);
  assert.match(compare.textContent, /激奏 BONUS（實際名次 2・2・3 名）/);
  type('rank0', 1);
  // 瀏覽器看不懂的數字讀出來是空字串：必填選填都要擋下，不能當成沒填
  const mine = dialog.inputs.get('myPoints0');
  mine.validity = { badInput: true };
  type('myPoints0', '');
  assert.equal(save.disabled, true);
  assert.match(problems.textContent, /第 1 區 COMBO的「我的最大激奏 COMBO」不是有效的數字/);
  mine.validity = { badInput: false };
  type('myPoints0', '');
  assert.equal(save.disabled, false);
  type('playedOn', '');
  assert.equal(save.disabled, true);
  assert.match(problems.textContent, /遊玩日期應為 YYYY-MM-DD/);
  type('playedOn', '2026-12-23');
  assert.equal(save.disabled, false);
  // 檢查結果沒變就保留原節點，螢幕閱讀器不會重念
  const shownProblem = problems.firstChild;
  type('totalScore', p.total);
  assert.ok(problems.firstChild === shownProblem);
  type('myPoints1', 77);
  type('notes', '第一場');
  // 下載：內容就是通過檢查的紀錄，同時進清單，焦點回到原本的按鈕
  save.click();
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].name, 'arena-2026-12-23-100001-1.json');
  const saved = R.parseRecord(downloads[0].text);
  assert.deepEqual(saved, { ...comboDraft, seq: 1, actual: { ...R.emptyActual(), totalScore: p.total, gekisouBonus: p.bonus, notes: '第一場',
    sections: [{ rank: 1, myPoints: null, bestPoints: null }, { rank: 2, myPoints: 77, bestPoints: null }, { rank: 3, myPoints: null, bestPoints: null }] } });
  assert.deepEqual(R.listRecords(storage), [saved]);
  assert.deepEqual(notices, ['已下載，並加入已記錄清單']);
  assert.equal(body.children.length, 1);
  assert.equal(document.activeElement, opener);
  assert.equal(listeners.size, 0);
  assert.equal(closed, 1);
  // Esc 關閉：不下載、不存，焦點一樣回去
  const again = open();
  again.inputs.get('totalScore').value = '5';
  assert.equal(body.children.length, 2);
  press('Escape');
  assert.equal(body.children.length, 1);
  assert.equal(document.activeElement, opener);
  assert.deepEqual([downloads.length, R.listRecords(storage).length, closed, listeners.size], [1, 1, 2, 0]);
  // 瀏覽器不能存時仍然下載，並說清楚清單裡沒有
  const third = openRecordDialog(idx, asPredicted(comboDraft), { storage: { getItem: () => null, setItem() { throw new Error('QuotaExceededError'); } },
    download: (name, text) => downloads.push({ name, text }), notify: text => notices.push(text) });
  for (const [id, value] of [['totalScore', p.total], ['gekisouBonus', p.bonus], ['rank0', 1], ['rank1', 1], ['rank2', 1]]) {
    third.inputs.get(id).value = String(value);
    third.inputs.get(id).on.input();
  }
  third.save.click();
  assert.equal(downloads.length, 2);
  assert.match(notices.at(-1), /瀏覽器儲存空間無法寫入/);
  assert.equal(body.children.length, 1);
});

test('已記錄清單列出存過的場次，可重新下載，刪除要按兩次', t => {
  dom(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const storage = memory(), downloads = [];
  const list = buildRecordList({ storage, download: (name, text) => downloads.push({ name, text }) });
  list.refresh();
  assert.equal(list.el.tag, 'details');
  assert.equal(list.el.firstChild.textContent, '已記錄 0 場');
  assert.equal(list.el.all(e => e.tag === 'button').length, 0);
  const first = R.saveRecord(storage, asPredicted(comboDraft)).record;
  const second = R.saveRecord(storage, { ...asPredicted(comboDraft), recordedAt: new Date(NOW + 60000).toISOString() }).record;
  list.refresh();
  assert.equal(list.el.firstChild.textContent, '已記錄 2 場');
  const rows = list.el.all(e => e.className === 'arena-row');
  assert.deepEqual(rows.map(r => r.firstChild.textContent), [R.recordLabel(second), R.recordLabel(first)]);
  const [download, remove] = rows[1].all(e => e.tag === 'button');
  download.click();
  assert.deepEqual(downloads, [{ name: 'arena-2026-12-23-100001-1.json', text: R.serializeRecord(first) }]);
  remove.click();
  assert.equal(remove.textContent, '確定刪除');
  assert.equal(R.listRecords(storage).length, 2, '第一下只是確認');
  t.mock.timers.tick(4000);
  assert.equal(remove.textContent, '刪除', '沒有接著按就還原，隔很久誤觸不會刪掉');
  remove.click();
  assert.equal(R.listRecords(storage).length, 2);
  remove.click();
  assert.deepEqual(R.listRecords(storage), [second]);
  assert.equal(list.el.firstChild.textContent, '已記錄 1 場');
  assert.equal(list.el.all(e => e.className === 'arena-row').length, 1);
  assert.equal(document.activeElement, list.el.firstChild, '刪除後焦點留在清單標題');
});

test('舞台頁記的是畫面上那批結果，條件改了還沒重算時先重算，不會把新條件和舊預估寫在一起', async t => {
  const { body, press } = dom(t);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: NOW }); // 排程依現在時間決定
  const jobs = [], blobs = [], storage = memory();
  globalThis.window = { scrollTo() {} };
  globalThis.localStorage = storage;
  // 和 web/gekisou-worker.js 同一段流程，由測試決定何時算完。訊息照真的 Worker 複製一份，之後改 A.state 不影響它。
  globalThis.Worker = class {
    constructor() { jobs.push(this); }
    postMessage(task) { this.task = structuredClone(task); }
    terminate() {}
    finish() {
      const { state, diff, ids: [id], opts } = this.task;
      this.onmessage({ data: structuredClone({ id, result: optimizeArenaRows(idx, state, idx.songs.get(id), pcOf(diff), opts) }) });
      this.onmessage({ data: { done: true } });
    }
  };
  t.after(() => { delete globalThis.window; delete globalThis.localStorage; delete globalThis.Worker; });
  t.mock.method(URL, 'createObjectURL', blob => 'blob:' + blobs.push(blob));
  const pcOf = diff => E.prepareChart(idx, read('data/' + song1.charts[diff].file));
  const A = { state: structuredClone(example), diff: 'expert', songId: song1.id, opts: { perfectRate: 0.97, life: 800 }, song: () => song1 };
  let chartLoaded;
  const stage = buildGekisou({ idx, A, renderTopbar() {}, loadChart: (song, diff) => new Promise(resolve => { chartLoaded = () => resolve(pcOf(diff)); }) });
  body.append(stage.el);
  const button = (text, root = stage.el) => root.all(e => e.tag === 'button' && e.textContent === text)[0];
  const opener = title => stage.el.querySelector('[data-record="' + title + '"]');
  const dialog = () => body.children.find(e => e.className === 'modal-bg');
  // 直接用 assert.equal 比節點，失敗時會印出整棵樹
  const focused = node => !!node && document.activeElement === node;
  const summary = () => stage.el.all(e => e.tag === 'summary' && e.textContent.startsWith('已記錄'))[0];
  async function recordFrom(title) {
    opener(title).click();
    for (const [id, value] of [['totalScore', 9000000], ['gekisouBonus', 4000000], ['rank0', 1], ['rank1', 1], ['rank2', 1]]) {
      const input = dialog().all(e => e.attrs.id === 'play-record-' + id)[0];
      input.value = String(value);
      input.on.input();
    }
    button('下載 JSON', dialog()).click();
    assert.ok(!dialog());
    const record = R.parseRecord(await blobs.at(-1).text());
    // 紀錄裡的難度、帳號、舞台條件與設定要能重算出同一份預估，任何一項寫錯都會不同
    assert.deepEqual(R.predictionOf(R.replayRecord(idx, record, pcOf(record.song.difficulty))), record.predicted);
    assert.equal(record.song.notes, song1.charts[A.diff].notes);
    assert.equal(record.accountFingerprint, E.stateFingerprint(A.state));
    return record;
  }

  // 當期排程
  const rule = E.arenaRuleAt(idx, 1, NOW);
  stage.button.click();
  jobs.at(-1).finish();
  const scheduled = await recordFrom('總分優先');
  assert.deepEqual([scheduled.stage.source, scheduled.stage.musicType, scheduled.stage.missions], ['schedule', rule.musicType, rule.missions]);
  assert.deepEqual(scheduled.settings, { perfectRate: 0.97, lifeAtActivation: 800, justRate: E.DEFAULT_JUST_RATE, ranksAssumed: [1, 1, 1] });
  // 沒有先取得焦點就點擊（Safari 點按鈕不會給焦點），關閉後焦點仍回到這顆按鈕
  assert.ok(focused(opener('總分優先')));
  // 手動指定另一種挑戰
  const other = [1, 2, 3].find(m => m !== rule.missions[0]);
  button(E.MISSION_NAMES[other]).click();
  jobs.at(-1).finish();
  const manual = await recordFrom('挑戰優先');
  assert.deepEqual([manual.stage.source, manual.stage.missions], ['manual', [other, other, other]]);
  // 這首歌的判定：屬性與三區挑戰都取自歌曲
  button('這首歌的判定').click();
  jobs.at(-1).finish();
  const own = await recordFrom('總分優先');
  assert.deepEqual([own.stage.source, own.stage.musicType, own.stage.missions], ['song', song1.musicType, song1.gekisouMissions]);

  // 換難度後譜面載入失敗、帳號編輯還在等候，舞台頁都不會收到通知，畫面停在舊條件的結果
  const cardId = own.team.slots[0].cardId;
  for (const change of [() => { A.diff = 'hard'; }, () => { A.state.cards[cardId].level = 1; }, () => { A.opts.perfectRate = 1; }]) {
    change();
    const asked = jobs.length, count = blobs.length;
    opener('總分優先').click();
    assert.ok(!dialog(), '條件不同就不開表單');
    assert.equal(document.querySelector('.toast').textContent, '條件已變更，重新計算後再記錄');
    assert.equal(jobs.length, asked + 1, '改用新條件重算');
    assert.deepEqual([jobs.at(-1).task.diff, jobs.at(-1).task.opts.perfectRate], [A.diff, A.opts.perfectRate]);
    assert.ok(!opener('總分優先'), '舊結果不留在畫面上');
    assert.ok(focused(summary()), '按鈕不在了，焦點不能掉到 body');
    jobs.at(-1).finish();
    const fresh = await recordFrom('總分優先');
    assert.deepEqual([fresh.song.difficulty, fresh.settings.perfectRate], [A.diff, A.opts.perfectRate]);
    assert.equal(blobs.length, count + 1);
  }

  // 手動換位重算中：畫面還是上一支隊伍的分數，按鈕停用，算完才能記
  stage.el.all(e => e.tag === 'article')[0].all(e => e.className === 'slot-no move-member')[0].click();
  assert.equal(opener('總分優先').disabled, true);
  opener('總分優先').click();
  assert.ok(!dialog());
  chartLoaded();
  await new Promise(setImmediate);
  assert.ok(!opener('總分優先').disabled);
  const swapped = await recordFrom('總分優先');
  assert.notDeepEqual(swapped.team, own.team);

  // 表單開著時背景開始重算，隊伍卡暫時消失：存下的仍是開啟當下的紀錄，焦點交給「已記錄」那一行
  opener('挑戰優先').click();
  A.diff = 'expert';
  stage.refresh();
  assert.ok(!opener('挑戰優先'));
  press('Escape');
  assert.ok(!dialog());
  assert.ok(focused(summary()));
  assert.equal(R.listRecords(storage).length, blobs.length);
});

// 排程過期的舞台頁，由測試決定何時算完。每首歌共用同一份結果，不重跑搜尋。
let arenaResult;
function manualStage(t, storage = memory()) {
  const { body } = dom(t), jobs = [];
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: Date.UTC(2026, 11, 30, 4) });
  assert.equal(E.arenaRuleAt(idx, 1), null, '測試用的時間不能有排程');
  globalThis.window = { scrollTo() {} };
  globalThis.localStorage = storage;
  globalThis.Worker = class { constructor() { jobs.push(this); } postMessage(task) { this.task = task; } terminate() { this.stopped = true; } };
  t.after(() => { for (const k of ['window', 'localStorage', 'Worker']) delete globalThis[k]; });
  arenaResult ??= optimizeArenaRows(idx, example, song1, pc1, { bandId: 1, mission: 3, musicType: 3, ranks: [1, 1, 1], challengeRanks: [1, 1, 1], justRate: 0.13, perfectRate: 1, lifeAtActivation: 1000 });
  const A = { state: example, diff: 'expert', songId: song1.id, opts: { perfectRate: 1, life: 1000 }, song: () => song1 };
  let loaded;
  const stage = buildGekisou({ idx, A, renderTopbar() {}, loadChart: () => new Promise(resolve => { loaded = () => resolve(pc1); }) });
  body.append(stage.el);
  stage.button.click();
  const at = key => stage.el.querySelector('[data-focus="' + key + '"]');
  const choose = (key, value) => { const s = at(key); s.value = value; s.on.change({ target: s }); };
  const send = id => jobs.at(-1).onmessage({ data: { id, result: structuredClone(arenaResult) } });
  return { stage, at, choose, send, jobs, storage, body, load: () => { loaded(); return new Promise(setImmediate); } };
}

test('沒有排程時說明還缺哪個條件，換團保留手動選的屬性和挑戰，JUST 率下次開啟仍在', t => {
  const p = manualStage(t);
  const empty = () => p.stage.el.all(e => e.className === 'panel arena-empty')[0]?.textContent;
  assert.match(empty(), /還沒選舞台屬性和挑戰/);
  p.choose('type', 3);
  assert.match(empty(), /還沒選挑戰/);
  p.at('mission-3').focus();
  p.at('mission-3').click();
  assert.equal(empty(), undefined);
  assert.ok(document.activeElement === p.at('mission-3'), '按完仍停在同一顆按鈕');
  p.at('band-2').click();
  assert.equal(p.at('type').value, 3);
  assert.equal(p.at('mission-3').attrs['aria-pressed'], 'true');
  assert.deepEqual([p.jobs.at(-1).task.opts.mission, p.jobs.at(-1).task.opts.musicType, p.jobs.at(-1).task.opts.bandId], [3, 3, 2]);
  p.choose('just', 30);
  assert.equal(p.storage.data.get('ournotes-optimizer:just-rate'), '30');
  const again = buildGekisou({ idx, A: { state: example, diff: 'expert', songId: song1.id, opts: { perfectRate: 1, life: 1000 }, song: () => song1 }, renderTopbar() {}, loadChart() {} });
  again.button.click();
  again.el.querySelector('[data-focus="type"]').value = 3;
  again.el.querySelector('[data-focus="type"]').on.change({ target: { value: 3 } });
  again.el.querySelector('[data-focus="mission-3"]').click();
  assert.equal(again.el.querySelector('[data-focus="just"]').value, 30);
});

test('比較全團途中不重畫控制項，手機按在卡片上不會拖動，按住標籤時延後重畫', async t => {
  const p = manualStage(t);
  p.choose('type', 3);
  p.at('mission-3').click();
  p.send(song1.id);
  p.jobs.at(-1).onmessage({ data: { done: true } });
  p.at('run').click();
  const [a, b, ...rest] = p.jobs.at(-1).task.ids;
  assert.ok(b);
  const song = p.at('song');
  p.send(a);
  t.mock.timers.tick(1000);
  assert.ok(p.at('song') === song, '開著的樂曲選單不能被換掉');
  assert.match(p.at('run').textContent, new RegExp('剩 ' + (rest.length + 1) + ' 首'));
  assert.ok(p.at('ranking-' + a));

  // 拖曳：觸控按在卡片上不接手，按在隊長標籤才接手
  const grid = p.stage.el.all(e => e.tag === 'div' && e.className === 'slots')[0], slots = grid.children;
  const leader = slots[2].all(e => e.className === 'badge leader lead-handle')[0];
  slots.forEach((s, i) => { s.getBoundingClientRect = () => ({ left: 0, right: 100, top: i * 100, bottom: i * 100 + 99 }); });
  for (const e of [leader, slots[0]]) { e.setPointerCapture = () => { e.captured = true; }; e.closest = () => slots[2]; }
  const down = (pointerType, hit) => grid.on.pointerdown({ isPrimary: true, button: 0, pointerType, pointerId: 1, clientX: 5, clientY: 250,
    target: { closest: selector => selector.split(', ').includes(hit) ? leader : null } });
  down('touch', '.cardbtn');
  assert.ok(!leader.captured);
  down('touch', '.lead-handle');
  assert.ok(leader.captured);
  for (const id of [b, ...rest]) p.send(id);
  p.jobs.at(-1).onmessage({ data: { done: true } });
  assert.ok(p.stage.el.contains(grid), '拖到一半不能重畫');
  grid.on.pointermove({ pointerId: 1, clientX: 5, clientY: 50 });
  grid.on.pointerup({ type: 'pointerup', pointerId: 1, clientX: 5, clientY: 50 });
  assert.ok(!p.stage.el.contains(grid), '放開後要換成最後結果');
  assert.match(p.at('run').textContent, /比較全團樂曲/);
  await p.load();
  assert.match(p.stage.el.textContent, /手動調整/);

  // 鍵盤按王冠：重算後焦點回到同一格
  p.at('challenge-lead-0').focus();
  p.at('challenge-lead-0').click();
  assert.ok(!p.at('challenge-lead-0'));
  await p.load();
  assert.ok(document.activeElement === p.at('challenge-lead-0'));
});

test('畫面程式不使用 innerHTML，紀錄模型不碰 DOM', () => {
  const source = file => fs.readFileSync(new URL('../web/' + file, import.meta.url), 'utf8');
  for (const file of ['ui-gekisou.js', 'play-record-model.js']) assert.doesNotMatch(source(file), /innerHTML|insertAdjacentHTML|outerHTML/);
  assert.doesNotMatch(source('play-record-model.js'), /\bdocument\.|\bwindow\.|localStorage\.|from '\.\/ui-/);
});

test('回放工具用紀錄裡的帳號資料重算，印出預估、重算與實打的對照，只有無效的檔才回傳非零', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ournotes-play-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const run = (...files) => spawnSync(process.execPath, ['tools/play-record.mjs', ...files], { cwd: ROOT, encoding: 'utf8' });
  const record = asPredicted(comboDraft);
  [3, 2, 1].forEach((rank, i) => { record.actual.sections[i].rank = rank; });
  const engine = R.replayRecord(idx, record, pc1, [3, 2, 1]).score;
  record.actual.totalScore = engine.total;
  record.actual.gekisouBonus = engine.bonus;
  const good = path.join(dir, R.recordFileName(record));
  fs.writeFileSync(good, R.serializeRecord(record));
  const before = fs.readFileSync(good, 'utf8');
  const ok = run(good);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /== .*arena-2026-12-23-100001-1\.json/);
  assert.match(ok.stdout, /MyGO!!!!! ・ 翡翠 ・ COMBO → COMBO → COMBO（手動指定）/);
  assert.match(ok.stdout, /當時的預估 → 目前引擎重算（假設名次 1・2・3）/);
  assert.equal(ok.stdout.match(/　相同$/gm).length, 10, '同一版引擎與資料：總分、演出分、BONUS、綜合力與三區的區間分、成績都相同');
  assert.match(ok.stdout, /與當時的預估完全相同/);
  assert.match(ok.stdout, /實際 ÷ 模型（目前引擎，實際名次 3・2・1）/);
  const fmt = n => n.toLocaleString('en-US');
  assert.ok(ok.stdout.includes('總分　實際 ' + fmt(engine.total) + ' ÷ 模型 ' + fmt(engine.total) + ' ＝ 1.000　相符'));
  assert.ok(ok.stdout.includes('激奏 BONUS　實際 ' + fmt(engine.bonus) + ' ÷ 模型 ' + fmt(engine.bonus) + ' ＝ 1.000　相符'));
  assert.match(ok.stdout, /第 1 區 最大激奏 COMBO　實際 .* ＝ 1\.000　相符.*第 3 名/);
  assert.match(ok.stdout, /1 份紀錄，全部可用/);
  // 當時的預估和現在不同（引擎或資料改過）會逐項標出來，檔案仍然有效
  const old = structuredClone(record);
  old.predicted.total += 1000;
  old.predicted.points[2] += 5;
  const drifted = path.join(dir, 'drifted.json');
  fs.writeFileSync(drifted, R.serializeRecord(old));
  const changed = run(drifted);
  assert.equal(changed.status, 0);
  assert.match(changed.stdout, /總分　[\d,]+ → [\d,]+　已變動 −1,000/);
  assert.match(changed.stdout, /第 3 區挑戰成績　[\d,]+ → [\d,]+　已變動 −5/);
  assert.match(changed.stdout, /有 2 項和當時不同/);
  // 無效的檔：格式不對、沒填實打成績、用到目前資料沒有的卡、檔案不存在
  const write = (name, content) => { const file = path.join(dir, name); fs.writeFileSync(file, content); return file; };
  const unknown = structuredClone(record);
  unknown.team.slots[0].cardId = 999999;
  const bad = run(write('other.json', '{"format":"ournotes-account"}'), write('blank.json', R.serializeRecord(comboDraft)),
    write('unknown.json', R.serializeRecord(unknown)), path.join(dir, 'missing.json'), good);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /other\.json\n無效：實打紀錄格式錯誤：不是 ournotes-play-record 檔/);
  assert.match(bad.stdout, /blank\.json\n(?:.*\n)*?  錯誤：還沒填：總分、激奏 BONUS.*\n(?:  提醒：.*\n)*無效：實打成績不完整或有誤/);
  assert.match(bad.stdout, /unknown\.json\n(?:.*\n)*?無效：目前的資料沒有卡片 999999/);
  assert.match(bad.stdout, /missing\.json\n無效：找不到檔案/);
  assert.match(bad.stdout, /5 份紀錄，4 份無效/);
  // 直接給資料夾：依檔名讀裡面的 .json，不需要命令列展開萬用字元
  fs.mkdirSync(path.join(dir, 'plays'));
  fs.copyFileSync(good, path.join(dir, 'plays', 'b.json'));
  fs.copyFileSync(good, path.join(dir, 'plays', 'a.json'));
  fs.writeFileSync(path.join(dir, 'plays', 'memo.txt'), 'x');
  const folder = run(path.join(dir, 'plays'));
  assert.equal(folder.status, 0);
  assert.deepEqual(folder.stdout.match(/^== .*$/gm).map(line => path.basename(line)), ['a.json', 'b.json']);
  assert.match(folder.stdout, /2 份紀錄，全部可用/);
  const help = run('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /用法：node tools\/play-record\.mjs/);
  const usage = run();
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /用法：node tools\/play-record\.mjs/);
  // 只讀：沒有多出檔案，原檔沒被改
  assert.deepEqual(fs.readdirSync(dir).sort(), ['arena-2026-12-23-100001-1.json', 'blank.json', 'drifted.json', 'other.json', 'plays', 'unknown.json']);
  assert.equal(fs.readFileSync(good, 'utf8'), before);
});
