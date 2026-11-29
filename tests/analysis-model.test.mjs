// 技能時間軸、為什麼是這隊（web/analysis-model.js）與養成建議（web/growth-model.js）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../src/engine/index.js';
import * as W from '../web/workbench-model.js';
import * as X from '../web/analysis-model.js';
import * as G from '../web/growth-model.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const game = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/game.json'), 'utf8'));
const idx = E.createIndex(game);
const state = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/presets/my-account.json'), 'utf8')).state;
const chartOf = (id) => E.prepareChart(idx, JSON.parse(fs.readFileSync(path.join(ROOT, `web/data/charts/${id}/expert.json`), 'utf8')));
const song = idx.songs.get(100001);
const pc = chartOf(100001);
const rec = W.recommend(idx, state, song, pc);
const ev = W.evaluate(idx, state, rec.team, song, pc);

test('時間軸：每秒判定數加總＝總判定數；每格 5 個時段的期望貢獻加總＝技能分；最佳／最差順序＝120 種的最高／最低', () => {
  const tl = X.timelineData(idx, state, rec.team, pc, ev.power);
  assert.equal(tl.density.reduce((a, b) => a + b, 0), pc.n);
  assert.equal(tl.lanes.length, 5);
  for (const l of tl.lanes) {
    assert.equal(l.windows.length, 5);
    for (const w of l.windows) assert.ok(w.startMs <= w.baseEndMs && w.baseEndMs <= w.endMs);
  }
  const skillSum = tl.lanes.reduce((s, l) => s + l.expected, 0);
  assert.ok(Math.abs(skillSum - ev.score.parts.skills) <= 1, `${skillSum} vs ${ev.score.parts.skills}`);
  assert.equal(tl.orders.best.total, ev.score.range.max);
  assert.equal(tl.orders.worst.total, ev.score.range.min);
  // 指定順序：每格剛好一個時段，時間點互不重複
  const ws = X.windowsForOrder(tl, tl.orders.best.order);
  assert.equal(new Set(ws.map((w) => w.k)).size, 5);
  // 有快照延長的成員，延長部分 > 0
  assert.ok(tl.lanes.some((l) => l.windows.some((w) => w.endMs > w.baseEndMs)));
});

test('單一順序：五種代表的分數＝range.scores 對應百分位；排名；各段加分加總＝該順序的技能分；截斷秒數；隨機抽樣；矩陣與單一順序一致', () => {
  const tl = X.timelineData(idx, state, rec.team, pc, ev.power);
  const xs = ev.score.range.scores; // 由低到高
  assert.equal(tl.orders.all.length, 120);
  assert.deepEqual(tl.orders.sorted.map((o) => o.total), xs);
  assert.equal(tl.mean, ev.score.total);
  const reps = X.representativeOrders(tl);
  assert.deepEqual(reps.map((r) => r.key), ['max', 'p90', 'mid', 'p10', 'min']);
  const by = Object.fromEntries(reps.map((r) => [r.key, r]));
  assert.equal(by.max.total, xs[119]);
  assert.equal(by.min.total, xs[0]);
  assert.equal(by.p90.total, xs[Math.round(0.9 * 119)]);
  assert.equal(by.p10.total, xs[Math.round(0.1 * 119)]);
  const closest = Math.min(...xs.map((x) => Math.abs(x - ev.score.total)));
  assert.equal(Math.abs(by.mid.total - ev.score.total), closest);
  for (const r of reps) {
    assert.equal(r.rank, 1 + xs.filter((x) => x > r.total).length);
    assert.ok(Math.abs(r.beatPct - (xs.filter((x) => x < r.total).length / 120) * 100) < 1e-9);
  }
  assert.equal(by.max.rank, 1);
  assert.equal(by.min.beatPct, 0);
  const noSkill = ev.score.parts.base + ev.score.parts.combo;
  for (const { order } of tl.orders.all) {
    const one = X.singleOrderTimeline(tl, order);
    const direct = E.estimateScore(idx, state, rec.team, pc, ev.power, { skillOrder: order });
    assert.equal(one.total, direct.total);
    assert.ok(Math.abs(one.skillSum - direct.parts.skills) <= 1, `${one.skillSum} vs ${direct.parts.skills}`);
    assert.ok(Math.abs(noSkill + one.skillSum - one.total) <= 2);
    assert.deepEqual(one.segments.map((g) => g.slot), order);
    for (const g of one.segments) {
      assert.ok(g.startMs <= g.baseEndMs && g.baseEndMs <= g.endMs && g.endMs <= g.nominalEndMs + 1e-6);
      assert.ok(Math.abs(g.cutSec - (g.nominalEndMs - g.endMs) / 1000) < 1e-9);
      assert.ok(Math.abs(g.cutExtendSec + g.cutBaseSec - g.cutSec) < 1e-6);
      if (g.k === 4) assert.equal(g.cutSec, 0); // 最後一個技能後面沒有技能
    }
  }
  // 截斷：迷星叫的技能點間隔都夠長，沒有截斷；〈ドラマツルギー〉前 4 個技能點只隔 6.4 秒，技能＋快照延長超過就會被截
  assert.ok(tl.orders.all.every(({ order }) => X.singleOrderTimeline(tl, order).segments.every((g) => g.cutSec === 0)));
  {
    const s2 = idx.songs.get(100077);
    const pc2 = chartOf(100077);
    const r2 = W.recommend(idx, state, s2, pc2);
    const ev2 = W.evaluate(idx, state, r2.team, s2, pc2);
    const tl2 = X.timelineData(idx, state, r2.team, pc2, ev2.power);
    const cut = tl2.orders.all.flatMap(({ order }) => X.singleOrderTimeline(tl2, order).segments).filter((g) => g.cutSec > 0);
    assert.ok(cut.length > 0);
    for (const g of cut) {
      assert.equal(g.endMs, pc2.skillTimesMs[g.k + 1], '截斷點＝下一個技能的開始');
      assert.ok(Math.abs(g.cutExtendSec + g.cutBaseSec - g.cutSec) < 1e-6);
    }
  }
  // 隨機抽樣：一定落在 120 種之內；rng 決定結果
  const keys = new Set(tl.orders.all.map((o) => o.order.join('')));
  for (let i = 0; i < 200; i++) assert.ok(keys.has(X.randomOrder(tl).join('')));
  assert.deepEqual(X.randomOrder(tl, () => 0), tl.orders.all[0].order);
  assert.deepEqual(X.randomOrder(tl, () => 0.999999), tl.orders.all[119].order);
  // 對調兩個位置仍是有效順序，排名查得到
  const sw = X.swapPositions(by.mid.order, 0, 4);
  assert.equal(X.orderRank(tl, sw).total, E.estimateScore(idx, state, rec.team, pc, ev.power, { skillOrder: sw }).total);
  // 直方圖連動：每條的順序數＝直方圖計數
  const hg = W.histogram(xs, 24);
  const counts = hg.bins.map((b, i) => X.ordersInRange(tl, b.lo, b.hi, i === hg.bins.length - 1).length);
  assert.equal(counts.reduce((a, b) => a + b, 0), 120);
  assert.deepEqual(counts, hg.bins.map((b) => b.count));
  // 矩陣：格子＝單一順序那段的加分；每欄最大者正確
  const mx = X.positionMatrix(tl);
  const one = X.singleOrderTimeline(tl, by.p90.order);
  for (const g of one.segments) assert.equal(mx.rows[g.slot].cells[g.k], g.extra);
  for (let k = 0; k < 5; k++) assert.equal(mx.rows[mx.colBest[k]].cells[k], Math.max(...mx.rows.map((r) => r.cells[k])));
  // 每列平均＝該成員的期望貢獻
  for (const r of mx.rows) assert.ok(Math.abs(r.cells.reduce((a, b) => a + b, 0) / 5 - tl.lanes[r.slot].expected) < 1e-6);
});

test('為什麼是這隊：成員貢獻加總＝預估平均；三塊佔比加總 100%；九項明細加總＝綜合力；替代隊伍的差距與差異格', () => {
  const why = X.whyThisTeam(idx, state, rec.team, pc, ev, rec.ranked);
  const sum = why.members.reduce((s, m) => s + m.total, 0);
  assert.ok(Math.abs(sum - ev.score.total) <= 2, `${sum} vs ${ev.score.total}`);
  assert.ok(Math.abs(why.parts.reduce((s, p) => s + p.pct, 0) - 100) < 0.01);
  assert.equal(why.breakdown.reduce((s, b) => s + b.value, 0), ev.power.total);
  assert.equal(why.alternatives.length, 2); // 第 1 名就是目前隊伍
  for (const a of why.alternatives) {
    assert.ok(a.diffPct <= 0);
    assert.equal(a.same, Math.abs(a.diffPct) < 2);
    assert.ok(a.cardsIn.length + a.snapChanges.length + (a.leaderChange ? 1 : 0) > 0, '一定有不同的地方');
    assert.equal(a.cardsIn.length, a.cardsOut.length);
  }
});

// 小帳號：8 張卡、6 張快照（其餘未持有），試算才跑得快
const small = JSON.parse(JSON.stringify(state));
small.defaults = { cardsOwned: false, snapsOwned: false };
const keepCards = [54, 52, 72, 53, 68, 51, 73, 60];
const keepSnaps = [56, 55, 51, 53, 59, 76];
small.cards = Object.fromEntries(keepCards.map((id) => [id, { ...state.cards[id], owned: true }]));
small.snaps = Object.fromEntries(keepSnaps.map((id) => [id, { ...state.snaps[id], owned: true }]));

test('養成建議（小帳號）：每個單步升級的增益＝直接改帳號後重新編隊的分數差，且不會是負的', async () => {
  const cands = G.upgradeCandidates(idx, small);
  assert.ok(cands.length > 0);
  assert.ok(cands.every((c) => typeof c.apply === 'function'));
  const kinds = new Set(cands.map((c) => c.kind));
  for (const k of ['演出技能', '樂團道具', '角色等級']) assert.ok(kinds.has(k), k);
  const r = await G.growthForSong(idx, small, song, pc);
  const base = E.optimizeTeam(idx, small, song, pc).score.total;
  assert.equal(r.base, base);
  for (const it of r.items) {
    assert.ok(it.gain >= 0);
    const direct = E.optimizeTeam(idx, it.cand.apply(small), song, pc).score.total;
    assert.equal(it.gain, Math.max(0, direct - base), `${it.cand.kind} ${it.cand.label} ${it.cand.detail}`);
  }
  assert.ok(r.items[0].gain > 0);
  assert.ok(r.items.every((x, i) => i === 0 || r.items[i - 1].gain >= x.gain));
});

test('養成建議（小帳號）：全曲目平均增益＝各首增益比例的平均；可取消', async () => {
  const songs = [100001, 100027].map((id) => ({ song: idx.songs.get(id), pc: chartOf(id) }));
  const cands = G.upgradeCandidates(idx, small).filter((c) => c.kind === '演出技能');
  const all = await G.growthAllSongs(idx, small, songs, {}, { cands });
  for (const row of all.slice(0, 3)) {
    let s = 0;
    for (const { song: sg, pc: p } of songs) {
      const b = E.optimizeTeam(idx, small, sg, p).score.total;
      s += Math.max(0, E.optimizeTeam(idx, row.cand.apply(small), sg, p).score.total - b) / b;
    }
    assert.ok(Math.abs(row.avgGainPct - (s / songs.length) * 100) < 1e-9);
  }
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(G.growthAllSongs(idx, small, songs, {}, { cands, signal: ac.signal }), /已取消/);
});

test('養成建議：全曲目的預設範圍只留總表前 3 名隊伍用到的卡、快照與其樂團道具、角色等級', () => {
  const table = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/presets/song-table.json'), 'utf8'));
  const all = G.upgradeCandidates(idx, state);
  const sub = G.relevantCandidates(idx, all, table);
  assert.ok(sub.length > 0 && sub.length < all.length);
  const used = new Set(Object.values(table.teams).flatMap((t) => t.slots.map((s) => s.cardId)));
  assert.ok(sub.filter((c) => c.cardId != null).every((c) => used.has(c.cardId)));
  assert.equal(G.relevantCandidates(idx, all, null).length, all.length);
});
