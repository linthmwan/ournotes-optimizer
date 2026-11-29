// 〈KiLLKiSS〉第 9～12 筆的蒙地卡羅分析（2026-11-28；docs/next-steps.md「KiLLKiSS 偏低」、tests/validation.test.mjs 用；不是產品功能）。
// 每一場的隨機性一起抽：技能順序（120 種等機率）、GREAT 落在哪些判定（在不斷連擊的判定裡等機率）、MISS 位置（符合最大 COMBO 的位置等機率）。
// GREAT：該判定 80% 且不吃【判定】型的 PERFECT 以上加成；落在有「GREAT→PERFECT」快照的成員時段內（每段最多 limit 次）就轉成 PERFECT。
// 假設 A＝MISS 讓 COMBO 歸零（引擎採用），B＝MISS 只少那一顆、COMBO 不歸零。
// 以第 12 筆（FC）為基準看第 10、11 筆「相對少多少」：三場各自獨立抽樣取比值，這首歌若有共同的倍率偏差會被消掉。
// 用法：node tools/killkiss-mc.mjs [抽樣數，預設 20000]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../src/engine/index.js';
import { estimateScoreForOrder, SKILL_ORDERS, snapLiveEffects } from '../src/engine/score.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const R = 10000;

function mulberry(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** 準備資料：第 9～12 筆的隊伍、實際分數、判定數、可能的 MISS 位置。state 預設用 web/presets/my-account.json。 */
export function loadKillkissPlays(state) {
  const game = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/game.json'), 'utf8'));
  const idx = E.createIndex(game);
  const st = state ?? JSON.parse(fs.readFileSync(path.join(ROOT, 'web/presets/my-account.json'), 'utf8')).state;
  const song = idx.songs.get(100027);
  const pc = E.prepareChart(idx, JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/charts/100027/expert.json'), 'utf8')));
  const p9 = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation/2026-11-28-scores.json'), 'utf8')).plays.find((p) => p.ownTest && p.song.id === 100027);
  const findCard = (ch, title) => [...idx.cards.values()].find((c) => c.title === title && (idx.characters.get(c.characterId)?.name ?? '').includes(ch));
  const findSnap = (title) => [...idx.snaps.values()].find((s) => s.title === title);
  const team9 = { leaderSlot: Math.max(0, p9.teamSlots.findIndex((s) => s.leader)), slots: p9.teamSlots.map((s) => ({ cardId: findCard(s.character, s.title)?.id, snapId: findSnap(s.snap)?.id })) };
  if (team9.slots.some((s) => s.cardId == null)) throw new Error('第 9 筆的隊伍對不到卡');
  const plays = [
    { no: '#9', team: team9, actual: p9.result.score, greats: 0, miss: 0, maxCombo: pc.n },
    ...['killkiss-expert-avemujica-power-1.json', 'killkiss-expert-avemujica-power-2.json', 'killkiss-expert-avemujica-power-3.json'].map((f, k) => {
      const p = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation/2026-11-28-normal', f), 'utf8'));
      return { no: `#${10 + k}`, team: { leaderSlot: p.team.slots.findIndex((s) => s.leader), slots: p.team.slots.map((s) => ({ cardId: s.cardId, snapId: s.snapId })) }, actual: p.result.score, greats: p.result.judgements.great, miss: p.result.judgements.miss, maxCombo: p.result.maxCombo };
    }),
  ];
  const n = pc.n;
  for (const p of plays) {
    if (p.miss === 0) p.sets = [[]];
    else if (p.miss === 1) p.sets = Array.from({ length: n }, (_, i) => [i]).filter(([i]) => p.maxCombo == null || Math.max(i, n - 1 - i) === p.maxCombo);
    else { p.sets = []; for (let i = 0; i < n; i++) for (let k = i + 1; k < n; k++) if (p.maxCombo == null || Math.max(i, k - i - 1, n - 1 - k) === p.maxCombo) p.sets.push([i, k]); }
  }
  return { idx, state: st, song, pc, plays };
}

function makeSampler(ctx, team, rnd) {
  const { idx, state, song, pc } = ctx;
  const power = E.computeTeamPower(idx, state, team, song);
  const convertSlots = team.slots.map((s) => {
    if (!s.cardId || !s.snapId) return 0;
    const rc = E.resolveCard(idx, state, s.cardId);
    return snapLiveEffects(idx, E.resolveSnap(idx, state, s.snapId), rc.card).convert.reduce((a, c) => a + c.limit, 0);
  });
  return function sample(missAt, greats, keepCombo) {
    const order = SKILL_ORDERS.all[Math.floor(rnd() * 120)];
    const bks = missAt.map((i) => ({ i, type: 'miss' }));
    const pcX = E.applyBreaks(pc, bks, { keepCombo });
    const r = estimateScoreForOrder(idx, state, team, pcX, power, { lifeAtSkill: bks.length ? E.lifeAtSkills(idx, pc, bks) : undefined }, order);
    const base = r.perJudgementBase;
    const missSet = new Set(missAt);
    const gset = new Set();
    while (gset.size < greats) { const i = Math.floor(rnd() * pc.n); if (!missSet.has(i)) gset.add(i); }
    const used = new Array(5).fill(0);
    let loss = 0;
    for (const i of [...gset].sort((a, b) => a - b)) {
      const t = pc.t[i];
      const w = r.windows.find((x) => x.cardId && t >= x.startMs && t < x.endMs);
      if (w && convertSlots[w.slot] > used[w.k]) { used[w.k] += 1; continue; }
      const all = w ? (w.rateAll ?? 0) / R : 0;
      const perf = w ? (w.ratePerfect ?? 0) / R : 0;
      loss += base * pcX.wc[i] * (0.2 + 0.2 * all + perf);
    }
    return r.rawTotal - loss;
  };
}

const quant = (xs, q) => xs[Math.min(xs.length - 1, Math.floor(q * xs.length))];
const pctBelow = (xs, v) => (xs.filter((x) => x <= v).length / xs.length) * 100;

/**
 * 跑分析。回傳 { abs: { 'A#10': { mean, p5, p95, min, max, pct } ... }, rel: { 'A#10/#12': { obs, median, p5, p95, pct } ... } }
 * pct＝實際值在模擬分布裡的百分位（≤ 實際的比例 %）。
 */
export function runKillkiss({ N = 20000, seed = 20261128, state } = {}) {
  const ctx = loadKillkissPlays(state);
  const rnd = mulberry(seed);
  const dist = {};
  const abs = {};
  for (const H of ['A', 'B']) {
    for (const p of ctx.plays) {
      const s = makeSampler(ctx, p.team, rnd);
      const xs = [];
      for (let q = 0; q < N; q++) xs.push(s(p.sets[Math.floor(rnd() * p.sets.length)], p.greats, H === 'B'));
      xs.sort((a, b) => a - b);
      dist[H + p.no] = xs;
      abs[H + p.no] = { actual: p.actual, mean: xs.reduce((a, b) => a + b, 0) / N, p5: quant(xs, 0.05), p95: quant(xs, 0.95), min: xs[0], max: xs[N - 1], pct: pctBelow(xs, p.actual) };
    }
  }
  const rel = {};
  const fc = ctx.plays.find((p) => p.no === '#12');
  for (const p of ctx.plays.filter((x) => x.no === '#10' || x.no === '#11')) {
    const obs = p.actual / fc.actual - 1;
    for (const H of ['A', 'B']) {
      const a = dist[H + p.no];
      const b = dist['A#12'];
      const ratios = [];
      for (let q = 0; q < N; q++) ratios.push(a[Math.floor(rnd() * N)] / b[Math.floor(rnd() * N)] - 1);
      ratios.sort((x, y) => x - y);
      rel[`${H}${p.no}/#12`] = { obs, median: quant(ratios, 0.5), p5: quant(ratios, 0.05), p95: quant(ratios, 0.95), min: ratios[0], pct: pctBelow(ratios, obs) };
    }
  }
  return { abs, rel, plays: ctx.plays.map(({ no, actual, greats, miss, maxCombo, sets }) => ({ no, actual, greats, miss, maxCombo, positions: sets.length })) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const N = Number(process.argv[2] ?? 20000);
  const r = runKillkiss({ N });
  const f = (x) => Math.round(x).toLocaleString('en-US');
  const pct = (x) => (x * 100).toFixed(2) + '%';
  console.log(`抽樣 ${N} 次／每筆（A＝MISS 讓 COMBO 歸零，B＝MISS 只少那一顆）`);
  for (const [k, v] of Object.entries(r.abs)) {
    if (k.startsWith('B') && (k === 'B#9' || k === 'B#12')) continue;
    console.log(`${k}：實際 ${f(v.actual)}；模型 平均 ${f(v.mean)}、5%～95% ${f(v.p5)}～${f(v.p95)}、最低～最高 ${f(v.min)}～${f(v.max)}；實際的百分位 ${v.pct.toFixed(2)}%（與平均差 ${pct(v.actual / v.mean - 1)}）`);
  }
  for (const [k, v] of Object.entries(r.rel)) console.log(`${k}：實際 ${pct(v.obs)}；模型 中位數 ${pct(v.median)}、5%～95% ${pct(v.p5)}～${pct(v.p95)}；實際的百分位 ${v.pct.toFixed(2)}%`);
}
