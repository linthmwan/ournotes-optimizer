// 斷連擊模型（src/engine/breaks.js）：GREAT／GOOD／BAD／MISS 數量 → 分數與範圍。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../src/engine/index.js';
import { estimateScoreForOrder, SKILL_ORDERS, liveSkillRates } from '../src/engine/score.js';
import { sampleWithMaxCombo } from '../src/engine/breaks.js';
import * as W from '../web/workbench-model.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const game = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/game.json'), 'utf8'));
const idx = E.createIndex(game);
const state = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/presets/my-account.json'), 'utf8')).state;
const chartOf = (id) => E.prepareChart(idx, JSON.parse(fs.readFileSync(path.join(ROOT, `web/data/charts/${id}/expert.json`), 'utf8')));

// 〈KiLLKiSS〉× 母雞卡 綜合力（第 10 筆實打的隊伍）
const kk = idx.songs.get(100027);
const pcK = chartOf(100027);
const hen = { leaderSlot: 2, slots: [[60, 26], [57, 72], [58, 55], [56, 49], [34, 56]].map(([cardId, snapId]) => ({ cardId, snapId })) };
const powerHen = E.computeTeamPower(idx, state, hen, kk);

test('master data：判定分數%、LIFE 扣血、LIFE 起始值', () => {
  assert.deepEqual(idx.scoring.judgementPercent, { 1: 0, 2: 0, 3: 50, 4: 80, 5: 100, 6: 230 });
  assert.deepEqual(idx.scoring.judgementDamage, { 1: 100, 2: 50, 3: 0, 4: 0, 5: 0, 6: 0 });
  assert.equal(idx.scoring.lifeBase, 1000);
});

test('沒有 BAD／MISS 時與原本的 PERFECT 率算法完全一樣', () => {
  const r = E.estimateWithJudgements(idx, state, hen, pcK, powerHen, { judgements: { great: 4 } });
  const old = E.estimateScore(idx, state, hen, pcK, powerHen, { perfectRate: (pcK.n - 4) / pcK.n, orderRange: true });
  assert.deepEqual([r.total, r.range.min, r.range.max], [old.total, old.range.min, old.range.max]);
  assert.deepEqual(r.noBreak, { total: old.total, min: old.range.min, max: old.range.max });
});

test('applyBreaks：斷點 0 分、之後的 COMBO 從 1 重新累計、加成照連擊表；原譜面不動', () => {
  const j = 300;
  const x = E.applyBreaks(pcK, [{ i: j, type: 'miss' }]);
  assert.equal(x.w[j], 0);
  assert.equal(x.wc[j], 0);
  for (let i = 0; i < j; i++) assert.equal(x.cb[i], pcK.cb[i]);
  for (let i = j + 1; i < pcK.n; i++) assert.equal(x.cb[i], pcK.cb[i - j - 1], `第 ${i} 個判定的 COMBO＝${i - j}`);
  assert.ok(Math.abs(x.wSum - (pcK.wSum - pcK.w[j])) < 1e-9);
  assert.ok(x.prefix[pcK.n] < pcK.prefix[pcK.n]);
  assert.equal(pcK.isBreak, undefined);
  assert.equal(E.applyBreaks(pcK, []), pcK);
});

test('第 10 筆的隊伍：1 個 MISS 在每個位置都不會比沒有 MISS 高；最後一個音符損失最小、中段損失最大；範圍包住所有位置', () => {
  const r = E.estimateWithJudgements(idx, state, hen, pcK, powerHen, { judgements: { great: 4, miss: 1 } });
  assert.equal(r.positions.known, false);
  assert.equal(r.positions.exact, true);
  assert.equal(r.positions.count, pcK.n);
  const pp = r.perPosition;
  assert.equal(pp.length, pcK.n);
  assert.ok(pp.every((v) => v <= r.noBreak.total));
  assert.ok(Math.abs(r.total - pp.reduce((a, b) => a + b, 0) / pp.length) <= 1);
  // 損失最小的位置在頭或尾（連擊加成用「之前」的 COMBO 數查表後，第一個音符的 MISS 幾乎不影響連擊）
  assert.ok([0, pcK.n - 1].includes(r.positions.best.at[0]), `最小損失位置 ${r.positions.best.at[0]}`);
  assert.ok((r.noBreak.total - r.positions.best.total) / r.noBreak.total < 0.002);
  const worstAt = r.positions.worst.at[0];
  assert.ok(worstAt > pcK.n * 0.3 && worstAt < pcK.n * 0.7, `最差位置 ${worstAt}`);
  assert.ok(r.range.min <= Math.min(...pp) && r.range.max >= Math.max(...pp));
  assert.ok(r.range.max <= r.noBreak.max);
  // 指定位置：與 evaluateBreaks 直接算的一致，且 5 種輪轉的 25 格與逐一呼叫引擎相同
  const at = E.estimateWithJudgements(idx, state, hen, pcK, powerHen, { judgements: { great: 4, miss: 1 }, breakAt: [worstAt] });
  assert.equal(at.total, r.positions.worst.total);
  const ev = E.evaluateBreaks(idx, state, hen, pcK, powerHen, { judgeMix: E.judgeMixOf(pcK.n, { great: 4, miss: 1 }) }, [{ i: worstAt, type: 'miss' }]);
  const pcX = E.applyBreaks(pcK, [{ i: worstAt, type: 'miss' }]);
  for (const [n, order] of SKILL_ORDERS.all.entries()) {
    if (n % 17) continue; // 抽 8 種
    const d = estimateScoreForOrder(idx, state, hen, pcX, powerHen, { judgeMix: E.judgeMixOf(pcK.n, { great: 4, miss: 1 }), lifeAtSkill: E.lifeAtSkills(idx, pcK, [{ i: worstAt, type: 'miss' }]), releaseAt: [worstAt] }, order);
    assert.equal(ev.totals[n], d.total);
  }
});

test('最大 COMBO：1 個斷連擊時只剩 1～2 個位置；不可能的值會報錯', () => {
  const n = pcK.n;
  const r = E.estimateWithJudgements(idx, state, hen, pcK, powerHen, { judgements: { great: 4, miss: 1 }, maxCombo: 612 });
  assert.equal(r.positions.count, 2);
  assert.ok(r.range.max - r.range.min < 0.03 * r.total);
  assert.throws(() => E.estimateWithJudgements(idx, state, hen, pcK, powerHen, { judgements: { miss: 1 }, maxCombo: Math.floor((n - 1) / 2) - 1 }), /不相容/);
  assert.throws(() => E.estimateWithJudgements(idx, state, hen, pcK, powerHen, { judgements: { great: n + 1 } }), /超過/);
  assert.equal(E.longestRun(10, [3]), 6);
  assert.equal(E.longestRun(10, [0, 9]), 8);
});

test('LIFE：發動前的 MISS／BAD 扣血（100／50），LIFE 條件技能依發動時的 LIFE 判斷（≥ 門檻）', () => {
  const T = pcK.skillTimesMs;
  const before1 = E.lifeAtSkills(idx, pcK, [{ i: 0, type: 'miss' }, { i: 1, type: 'miss' }, { i: 2, type: 'bad' }]);
  assert.deepEqual(before1, [750, 750, 750, 750, 750]);
  const late = pcK.n - 1;
  assert.deepEqual(E.lifeAtSkills(idx, pcK, [{ i: late, type: 'miss' }]), T.map((t) => (pcK.t[late] < t ? 900 : 1000)));
  // 三角初華［永無止境的渴望］（LIFE 型，≥900 與 ≥700 兩段）：900 仍是最高段，800 掉一段
  const hatsuka = [...idx.cards.values()].find((c) => c.title === '永無止境的渴望');
  const rc = E.resolveCard(idx, state, hatsuka.id);
  const at = (life) => { const r = liveSkillRates(idx, rc, { lifeAtActivation: life }); return r.all + r.perfect; };
  assert.equal(at(900), at(1000));
  assert.ok(at(800) < at(900));
  // lifeAtSkill 每個時段都給 800 ＝ lifeAtActivation 800
  const rec = W.recommend(idx, state, kk, pcK);
  const pw = E.computeTeamPower(idx, state, rec.team, kk);
  const a = estimateScoreForOrder(idx, state, rec.team, pcK, pw, { lifeAtSkill: [800, 800, 800, 800, 800] }, [0, 1, 2, 3, 4]);
  const b = estimateScoreForOrder(idx, state, rec.team, pcK, pw, { lifeAtActivation: 800 }, [0, 1, 2, 3, 4]);
  assert.equal(a.total, b.total);
});

test('【判定】「出現 GOOD 以下前」：窗內的 MISS 從那裡起拿掉額外加成；在窗的開頭＝整段失效；窗外不影響', () => {
  const song = idx.songs.get(100001);
  const pc = chartOf(100001);
  const rec = W.recommend(idx, state, song, pc);
  const slot = rec.team.slots.findIndex((s) => s.cardId === 72); // 椎名立希［今晚，為魔法所囚］
  assert.ok(slot >= 0, '迷星叫的推薦隊有立希');
  const pw = E.computeTeamPower(idx, state, rec.team, song);
  const mix = E.judgeMixOf(pc.n, { miss: 1 });
  const k = 2;
  const order = [0, 1, 2, 3, 4];
  order[order.indexOf(slot)] = order[k];
  order[k] = slot;
  const w0 = estimateScoreForOrder(idx, state, rec.team, pc, pw, { judgeMix: mix }, order).windows[k];
  const win = E.windowRange(pc, k, w0.durationSec); // 立希的快照延長 5 秒 → 10 秒
  const mid = Math.floor((win.i0 + win.i1) / 2);
  const run = (bi, extra = {}, release = true) => {
    const bks = bi == null ? [] : [{ i: bi, type: 'miss' }];
    return estimateScoreForOrder(idx, state, rec.team, E.applyBreaks(pc, bks), pw, { judgeMix: mix, releaseAt: release ? bks.map((b) => b.i) : undefined, ...extra }, order).windows[k].extra;
  };
  // 同一個 MISS 位置，比「有／沒有拿掉額外加成」（連擊加成的損失兩邊一樣）
  const midRel = run(mid);
  const midNoRel = run(mid, {}, false);
  const midAllOff = run(mid, { goodOrWorseOccurs: true }, false);
  assert.ok(midAllOff < midRel && midRel < midNoRel, `${midAllOff} < ${midRel} < ${midNoRel}`);
  // 在窗的開頭：整段失效（開頭那個判定本身是 0 分）
  assert.ok(Math.abs(run(win.i0) - run(win.i0, { goodOrWorseOccurs: true }, false)) < 1e-6);
  // 窗外（窗開始前一個判定）：額外加成不受影響
  assert.equal(run(win.i0 - 1), run(win.i0 - 1, {}, false));
  assert.ok(run(null) > midNoRel, 'MISS 本身（0 分＋連擊重置）也會讓這段變少');
});

test('BAD＋MISS ≥ 2：近似（抽樣＋極端排法），範圍包住平均、不超過沒有斷連擊的最高分；可重現', () => {
  const o = { judgements: { great: 10, good: 3, bad: 1, miss: 2 }, samples: 60 };
  const r = E.estimateWithJudgements(idx, state, hen, pcK, powerHen, o);
  assert.equal(r.positions.exact, false);
  assert.ok(r.range.min <= r.total && r.total <= r.range.max);
  assert.ok(r.range.max <= r.noBreak.max);
  assert.ok(r.total < r.noBreak.total);
  assert.deepEqual(E.estimateWithJudgements(idx, state, hen, pcK, powerHen, o), r);
  assert.ok(r.notes.some((s) => s.includes('近似')));
});

test('對照假設 B（comboReset:false）：那個判定 0 分、COMBO 照算；2 個斷連擊＋最大 COMBO 直接列舉全部位置', () => {
  const x = E.applyBreaks(pcK, [{ i: 300, type: 'miss' }], { keepCombo: true });
  assert.equal(x.w[300], 0);
  for (let i = 0; i < pcK.n; i++) if (i !== 300) assert.equal(x.cb[i], pcK.cb[i]);
  const a = E.estimateWithJudgements(idx, state, hen, pcK, powerHen, { judgements: { miss: 1 }, breakAt: [300] });
  const b = E.estimateWithJudgements(idx, state, hen, pcK, powerHen, { judgements: { miss: 1 }, breakAt: [300], comboReset: false });
  assert.ok(b.total > a.total, 'COMBO 不歸零時損失較小');
  // 749 個判定、2 個 MISS、最大 COMBO 722：最長那段在前／中／後 × 另外兩段合計 25 → 26 × 3 = 78 種
  const r = E.estimateWithJudgements(idx, state, hen, pcK, powerHen, { judgements: { great: 4, miss: 2 }, maxCombo: 722 });
  assert.equal(r.positions.count, 78);
  assert.equal(r.positions.exact, true);
  // 兩個 MISS 都在開頭 27 個或結尾 27 個判定內（索引 0～26、722～748）：例如最長那段在前時，第一個 MISS 是索引 722
  const sets = [];
  for (let i = 0; i < pcK.n; i++) for (let k = i + 1; k < pcK.n; k++) if (Math.max(i, k - i - 1, pcK.n - 1 - k) === 722) sets.push([i, k]);
  assert.equal(sets.length, 78);
  assert.ok(sets.every((p) => p.every((i) => i <= 26 || i >= pcK.n - 27)));
  assert.ok(sets.some((p) => p.includes(26)) && sets.some((p) => p.includes(722)));
  assert.throws(() => E.estimateWithJudgements(idx, state, hen, pcK, powerHen, { judgements: { miss: 2 }, maxCombo: 200 }), /不相容/);
});

test('最大 COMBO＋3 個以上斷連擊：每種符合的排法抽到的機會相同', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const [n, nb, count] = [10, 3, 40000];
  for (const maxCombo of [2, 3, 5, 7]) {
    const valid = new Map();
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) if (E.longestRun(n, [a, b, c]) === maxCombo) valid.set(`${a},${b},${c}`, 0);
    for (const at of sampleWithMaxCombo(n, nb, maxCombo, count, rnd)) {
      assert.ok(valid.has(String(at)), `${at} 的最大 COMBO 不是 ${maxCombo}`);
      valid.set(String(at), valid.get(String(at)) + 1);
    }
    const mean = count / valid.size;
    for (const [at, times] of valid) assert.ok(Math.abs(times - mean) < 5 * Math.sqrt(mean), `最大 COMBO ${maxCombo}、${at}：${times} 次，平均 ${mean}`);
  }
});

test('最大 COMBO＋3 個以上斷連擊：只用符合的位置估分，接近下限也算得出來，不可能的值會報錯', () => {
  const n = pcK.n;
  const run = (miss, maxCombo) => E.estimateWithJudgements(idx, state, hen, pcK, powerHen, { judgements: { miss }, maxCombo, samples: 60 });
  const free = run(3);
  for (const [miss, maxCombo] of [[3, 700], [3, Math.ceil((n - 3) / 4)], [10, 90], [3, n - 3]]) {
    const r = run(miss, maxCombo);
    for (const x of [r.positions.worst, r.positions.best]) assert.equal(E.longestRun(n, x.at), maxCombo);
    assert.ok(r.range.min <= r.total && r.total <= r.range.max);
    assert.ok(r.notes.some((s) => s.includes(`依最大 COMBO ${maxCombo} 篩選`)));
    assert.deepEqual(run(miss, maxCombo), r);
  }
  assert.ok(run(3, 700).total > free.total * 1.02, '幾乎全接的場次要比位置未知時高');
  for (const maxCombo of [5, Math.ceil((n - 3) / 4) - 1, n - 2]) assert.throws(() => run(3, maxCombo), /不相容/);
});
