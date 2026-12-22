// 工作台資料邏輯（web/workbench-model.js、web/songtable-model.js 的重算部分、src/engine/songtable.js）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../src/engine/index.js';
import * as W from '../web/workbench-model.js';
import * as M from '../web/songtable-model.js';
import { buildSongTableData } from '../src/engine/songtable.js';
import { buildAccountState } from '../tools/account-state.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const game = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/game.json'), 'utf8'));
const idx = E.createIndex(game);
const state = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/presets/my-account.json'), 'utf8')).state;
const chartOf = (id) => E.prepareChart(idx, JSON.parse(fs.readFileSync(path.join(ROOT, `web/data/charts/${id}/expert.json`), 'utf8')));
const song = idx.songs.get(100001);
const pc = chartOf(100001);

test('預估評價使用歌曲各自的門檻，缺分不顯示，活動依最可能評價', () => {
  for (const s of game.songs) {
    s.scoreRanks.forEach(([rank, need], i) => {
      assert.equal(W.predictedRank(idx, s.id, need).name, E.scoreRankName(idx, rank));
      if (i) assert.equal(W.predictedRank(idx, s.id, need - 1).name, E.scoreRankName(idx, s.scoreRanks[i - 1][0]));
    });
  }
  assert.equal(W.predictedRank(idx, song.id, null), null);
  const ranks = [[5, 0.25], [6, 0.75]];
  assert.deepEqual(W.predictedRank(idx, song.id, undefined, ranks), { name: 'S', probability: 0.75 });
  assert.deepEqual(W.predictedRank(idx, song.id, 0, ranks), { name: 'S', probability: 0.75 });
  assert.equal(ranks[0][0], 5);
});

test('總表快速編隊和完整搜尋一致，鎖定、條件或資料不符時交回搜尋', async () => {
  const table = await M.fetchSongTable(async url => ({ ok: true, json: () => JSON.parse(fs.readFileSync(path.join(ROOT, 'web', url))) }));
  const opts = { perfectRate: 1, lifeAtActivation: 1000 };
  const lookup = (changes = {}, diff = 'expert', locks = []) =>
    W.tableRecommendation(idx, state, song, pc, table, diff, { ...opts, ...changes }, locks);
  const rec = lookup();
  const direct = W.recommend(idx, state, song, pc, opts);
  const ranks = r => r.ranked.map(x => [x.team.slots[x.team.leaderSlot].cardId,
    x.team.slots.map(s => [s.cardId, s.snapId]).sort(), x.score.total]);
  assert.deepEqual(ranks(rec), ranks(direct));
  assert.equal(lookup({ perfectRate: 0.95 }), null);
  assert.equal(lookup({ lifeAtActivation: 800 }), null);
  assert.equal(lookup({}, 'hard'), null);
  assert.equal(lookup({}, 'expert', [{ cardId: 1 }]), null);
  assert.equal(W.tableRecommendation(idx, state, song, pc, { ...table, accountFingerprint: 'mismatch' }, 'expert', opts, []), null);
  const row = table.songs.find(r => r.id === song.id);
  row.mean++;
  assert.equal(lookup(), null);
});

test('推薦：迷星叫 EXPERT 的最佳隊與引擎一致（1,482,508／10,141,425／9,983,027～10,271,490；12-01 的帳號預設檔），第 2、3 名不比第 1 名高', () => {
  // 固定使用這組觀測值當天的卡庫，避免同步新卡片後改變測試輸入。
  const { state } = buildAccountState(game, ROOT, { asOf: '2026-12-01' });
  const r = W.recommend(idx, state, song, pc);
  const ev = W.evaluate(idx, state, r.team, song, pc);
  assert.deepEqual([ev.power.total, ev.score.total, ev.score.range.min, ev.score.range.max], [1482508, 10141425, 9983027, 10271490]);
  assert.equal(ev.score.range.scores.length, 120);
  assert.equal(r.ranked.length, 3);
  assert.ok(r.ranked.every((x, i) => i === 0 || x.score.total <= r.ranked[i - 1].score.total));
});

test('鎖定：同一格的卡與快照都鎖 → 綁在一起；鎖定後重新編隊仍滿足鎖定，分數不高於不鎖', () => {
  const r = W.recommend(idx, state, song, pc);
  const team = r.team;
  const s0 = team.slots[0];
  const s3 = team.slots[3];
  const locks = W.enginelocks(team, new Set([s0.cardId, s3.cardId]), new Set([s0.snapId, team.slots[1].snapId]));
  assert.deepEqual(locks, [{ cardId: s0.cardId, snapId: s0.snapId }, { cardId: s3.cardId }, { snapId: team.slots[1].snapId }]);
  // 鎖一張平常不會選的卡（初華）與一張平常不會選的快照
  const uika = 73;
  const weak = Object.keys(state.snaps).map(Number).find((id) => idx.snaps.get(id).rarity === 'R');
  const r2 = W.recommend(idx, state, song, pc, {}, [{ cardId: uika }, { snapId: weak }]);
  assert.ok(r2.team.slots.some((s) => s.cardId === uika));
  assert.ok(r2.team.slots.some((s) => s.snapId === weak));
  assert.ok(r2.proven);
  assert.ok(W.evaluate(idx, state, r2.team, song, pc).score.total <= W.evaluate(idx, state, team, song, pc).score.total);
});

test('換卡／換快照：已在隊伍的會交換、同角色不允許；最佳隊的任何單一替換都不會更高', () => {
  const team = W.recommend(idx, state, song, pc).team;
  const swapped = W.applyCard(idx, team, 0, team.slots[4].cardId);
  assert.equal(swapped.slots[0].cardId, team.slots[4].cardId);
  assert.equal(swapped.slots[4].cardId, team.slots[0].cardId);
  assert.equal(swapped.slots[0].snapId, team.slots[0].snapId, '快照留在原格');
  const sameChar = game.cards.find((c) => c.characterId === idx.cards.get(team.slots[4].cardId).characterId && c.id !== team.slots[4].cardId);
  assert.equal(W.applyCard(idx, team, 0, sameChar.id), null);
  const ss = W.applySnap(team, 0, team.slots[2].snapId);
  assert.equal(ss.slots[0].snapId, team.slots[2].snapId);
  assert.equal(ss.slots[2].snapId, team.slots[0].snapId);
  assert.equal(W.applySnap(team, 1, null).slots[1].snapId, null);
  for (let slot = 0; slot < 5; slot++) {
    const cc = W.cardChoices(idx, state, team, slot, song, pc);
    assert.ok(cc.filter((x) => x.delta != null).every((x) => x.delta <= 0), `第 ${slot + 1} 格換卡`);
    assert.ok(cc.some((x) => x.current && x.delta === 0));
    const sc = W.snapChoices(idx, state, team, slot, song, pc);
    assert.ok(sc.every((x) => x.delta <= 0), `第 ${slot + 1} 格換快照`);
    assert.ok(sc.some((x) => x.snapId === null));
  }
  const filtered = W.cardChoices(idx, state, team, 0, song, pc, {}, { band: 2 });
  assert.ok(filtered.length > 0 && filtered.every((x) => idx.cards.get(x.cardId).bandId === 2));
});

test('直方圖與達標機率：120 個分數全數入格，機率就是 ≥ 目標的順序比例', () => {
  const team = W.recommend(idx, state, song, pc).team;
  const xs = W.evaluate(idx, state, team, song, pc).score.range.scores;
  const hg = W.histogram(xs, 24);
  assert.equal(hg.bins.reduce((s, b) => s + b.count, 0), 120);
  assert.equal(hg.lo, xs[0]);
  assert.equal(hg.hi, xs[119]);
  assert.equal(W.probAtLeast(xs, xs[0]), 1);
  assert.equal(W.probAtLeast(xs, xs[119] + 1), 0);
  assert.equal(W.probAtLeast(xs, xs[60]), xs.filter((x) => x >= xs[60]).length / 120);
});

test('隊伍顯示資料：5 格、隊長在中間、快照效果文字與屬性連結', () => {
  const team = W.recommend(idx, state, song, pc).team;
  const d = W.slotDetails(idx, state, team);
  assert.equal(d.length, 5);
  assert.equal(d.findIndex((x) => x.isLeader), 2);
  assert.ok(d[2].leaderText);
  assert.ok(d.every((x) => x.skillText && x.snap && x.snap.effects.length > 0));
  assert.ok(d.every((x) => x.snap.typeLink === (x.snap.type === x.type)));
  for (const { snap } of d) {
    const def = idx.snaps.get(snap.id);
    assert.equal(snap.typeName, idx.types.get(def.type).name);
    const levels = idx.curves.snapRank[def.rankGroup][snap.rank].skillLevels;
    assert.deepEqual(snap.skillLevels, [...new Set(levels.slice(0, def.skillIds.length))]);
  }
});

test('總表重算（3 首）：每首的最佳隊等於單獨跑自動編隊；可取消；選表時優先用與持有資料相符的那份', async () => {
  const ids = [100001, 100027, 100042];
  const list = ids.map((id) => ({ song: idx.songs.get(id), pc: chartOf(id) }));
  let calls = 0;
  const t = await buildSongTableData(idx, state, list, { cardSet: false, onProgress: () => calls++ });
  assert.ok(calls >= 6);
  for (const [j, id] of ids.entries()) {
    const r = E.optimizeTeam(idx, state, idx.songs.get(id), list[j].pc);
    assert.equal(t.songs[j].mean, r.score.total);
  }
  assert.equal(M.isStale(t, state), false);
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(buildSongTableData(idx, state, list, { signal: ac.signal }), /已取消/);
  const old = { ...t, accountFingerprint: 'x', generatedAt: '2000-01-01' };
  assert.equal(M.pickTable(old, t, state).source, 'browser');
  assert.equal(M.pickTable(t, old, state).source, 'file');
  assert.equal(M.pickTable(old, null, state).table, old);
});

test('重新編隊後保留站位：卡片留在原來的格子、隊長格不動、分數不變', () => {
  const best = W.recommend(idx, state, song, pc).team;
  // 舊隊伍：把最佳隊的第 0、4 格對調，再把第 3 格換成初華
  const old = W.applyCard(idx, W.applyCard(idx, best, 0, best.slots[4].cardId), 3, 73);
  const st = W.stabilizeOrder(best, old);
  assert.equal(st.slots[0].cardId, old.slots[0].cardId);
  assert.equal(st.slots[4].cardId, old.slots[4].cardId);
  assert.equal(st.slots[2].cardId, best.slots[2].cardId);
  assert.deepEqual(st.slots.map((s) => s.cardId).sort(), best.slots.map((s) => s.cardId).sort());
  assert.equal(W.evaluate(idx, state, st, song, pc).score.total, W.evaluate(idx, state, best, song, pc).score.total);
});

test('目標分數線：位置↔分數換算（橫軸、縱軸倒過來），拖出圖外夾在 min～max；取整不超出範圍；刻度與縱軸範圍', () => {
  const lo = 9377354, hi = 9639739;
  const x = W.makeScale(lo, hi, 8, 408); // 分布圖：橫軸
  assert.equal(x.toPx(lo), 8);
  assert.equal(x.toPx(hi), 408);
  for (const v of [lo, 9500000, hi]) assert.ok(Math.abs(x.toValue(x.toPx(v)) - v) < 1e-6);
  assert.equal(x.toValue(-500), lo, '拖到左邊外面＝最低分');
  assert.equal(x.toValue(9999), hi, '拖到右邊外面＝最高分');
  const y = W.makeScale(lo, hi, 190, 10); // 逐一圖：縱軸，下面是低分
  assert.equal(y.toPx(lo), 190);
  assert.equal(y.toPx(hi), 10);
  assert.ok(y.toValue(100) > lo && y.toValue(100) < hi);
  assert.equal(y.toValue(500), lo, '拖到下面外面＝最低分');
  assert.equal(y.toValue(-50), hi, '拖到上面外面＝最高分');
  assert.ok(Math.abs(y.toValue(y.toPx(9512345)) - 9512345) < 1e-6);
  // 只有一種分數時不會除以 0
  const z = W.makeScale(100, 100, 0, 50);
  assert.equal(z.toPx(100), 25);
  assert.equal(z.toValue(40), 100);
  // 取整到 1000 但不超出 [lo, hi]
  // 兩端剛好是最低／最高分（拖到最左＝100%）；中間取整到 1000 但不超出 [lo, hi]
  assert.equal(W.clampTarget(9639739, lo, hi), hi);
  assert.equal(W.clampTarget(1e9, lo, hi), hi);
  assert.equal(W.clampTarget(0, lo, hi), lo);
  assert.equal(W.clampTarget(x.toValue(-500), lo, hi), lo);
  assert.equal(W.probAtLeast([lo, 9500000, hi], W.clampTarget(-1, lo, hi)), 1);
  assert.equal(W.clampTarget(9512499, lo, hi), 9512000);
  assert.equal(W.clampTarget(9377600, lo, hi), 9378000);
  assert.equal(W.clampTarget(9639600, lo, hi), 9639000, '取整後超過最高分 → 往下取');
  assert.equal(W.clampTarget(9377400, lo, hi), 9378000, '取整後低於最低分 → 往上取');
  // 縱軸不從 0 起，且包住全部分數；刻度落在範圍內、等距、由小到大
  const d = W.scoreDomain(lo, hi);
  assert.ok(d.lo < lo && d.lo > 0.9 * lo && d.hi > hi);
  const t = W.niceTicks(d.lo, d.hi, 4);
  assert.ok(t.length >= 3 && t.length <= 8, JSON.stringify(t));
  assert.ok(t.every((v, i) => v >= d.lo && v <= d.hi && (i === 0 || v > t[i - 1])));
  assert.ok(t.every((v, i) => i < 2 || Math.abs((v - t[i - 1]) - (t[1] - t[0])) < 1e-6));
  assert.deepEqual(W.niceTicks(5, 5), [5]);
});

test('判定數：轉檔後每一張譜面＝master fullComboCount（D19，自己產生長押 COMBO 判定）；遊戲畫面的實際判定數＝master（第 9～14 筆、激奏畫面）', () => {
  const ke = idx.songs.get(100027).charts.expert; // KiLLKiSS 749
  assert.equal(ke.chartJudgements, 749);
  assert.equal(W.chartMismatch(ke), null);
  const am = idx.songs.get(100026).charts.expert; // Ave Mujica：遊戲 1018（第 14 筆 FC 1018、激奏第 3 場 noteSum 1018）；chartdb 舊規則 1026
  assert.deepEqual([am.chartJudgements, am.notes, am.chartdbJudgements], [1018, 1018, 1026]);
  assert.equal(idx.songs.get(100107).charts.expert.chartJudgements, 960); // Abracadabra：遊戲 960（chartdb 963）
  assert.equal(idx.songs.get(100026).charts.hard.chartJudgements, 766); // 激奏第 3 場 HARD noteSum 766
  assert.equal(W.chartMismatch(null), null);
  // 標示邏輯本身照舊：資料與遊戲不同時才標
  assert.deepEqual(W.chartMismatch({ chartJudgements: 1026, notes: 1018 }).delta, 8);
  let n = 0, old = 0;
  for (const s of idx.songs.values()) for (const c of Object.values(s.charts)) if (c.available) {
    if (W.chartMismatch(c)) n++;
    if (c.chartdbJudgements !== c.notes) old++;
  }
  assert.equal(n, 0, '全部相符');
  assert.equal(old, 147, 'chartdb 原本 147 張不符（對照用；2026-12-10 加〈葉有燈〉145→146，2026-12-19 加兩首新歌→147）');
});

test('每張譜面檔的判定總數＝master fullComboCount（D19；鎖住轉檔規則）', () => {
  let checked = 0;
  for (const s of idx.songs.values()) for (const c of Object.values(s.charts)) if (c.available) {
    const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data', c.file), 'utf8'));
    assert.equal(doc.groups.reduce((a, g) => a + g[1], 0), c.notes, `${s.id} ${c.file}`);
    assert.equal(doc.totalJudgements, c.notes);
    checked++;
  }
  assert.equal(checked, idx.songs.size * 4, '每首歌四個難度');
  assert.ok(checked >= 404);
});
