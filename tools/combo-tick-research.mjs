// 研究用（2026-11-28～29；docs/combo-ticks.md）：長押中間 COMBO 判定（tick）規則的各種假說，用來和 master 的 fullComboCount 對照。
// 正式規則在 tools/combo-ticks.mjs（400／400，資料轉檔用它）；這個檔保留調查過程中的舊規則與變體，方便日後比較。
// - genTicks：依 chartdb 所用的 cassiopeia-plugin-our-notes（MPL-2.0）舊版 commit 46ac13fd 的「文字描述」自行重寫（沒有複製原始碼），
//   預設參數可 400／400 重現 chartdb 的 generatedComboCount 與 generatedComboSkipCount；autoBoundary: true → 295／400。
// - genTicksTick：拍格（tick 精確）版本，最好 278。
// - genTicksFloorCeil：Fable 2026-11-29 的變體（節點時間不取整、tick 時間 floor、1/4 拍門檻 ceil、嚴格 <），352／400。
// 用法：node tools/combo-tick-research.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const base = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/raw/1.2.0.100.b79e3879');
export const ms = Object.fromEntries(JSON.parse(fs.readFileSync(base + '/master/MasterLiveMusicScore.json', 'utf8'))._allData.map((r) => [r._id, r._fullComboCount]));

export function loadCharts() {
  const out = [];
  for (const dir of fs.readdirSync(base + '/chartdb/unpacked/charts')) for (const d of ['easy', 'normal', 'hard', 'expert']) {
    const f = `${base}/chartdb/unpacked/charts/${dir}/${d}.json`;
    if (!fs.existsSync(f)) continue;
    const c = JSON.parse(fs.readFileSync(f, 'utf8'));
    out.push({ key: `${dir}:${d}`, id: +dir, d, c, M: ms[c.identity.scoreId], v: c.metadata.validation });
  }
  return out;
}

const roundToEven = (x) => { const f = Math.floor(x); const r = x - f; if (r > 0.5) return f + 1; if (r < 0.5) return f; return f % 2 === 0 ? f : f + 1; };

/** bpm segments in ms: [{ms, bpm}] */
function bpmTable(c) {
  const ppq = c.timing.tickConverter.ppq;
  const list = c.timing.bpm.slice().sort((a, b) => a.t - b.t);
  const segs = [];
  let msAcc = 0, lastT = 0, lastBpm = list[0].bpm;
  for (const b of list) {
    msAcc += ((b.t - lastT) / ppq) * (60000 / lastBpm);
    segs.push({ ms: roundToEven(msAcc), bpm: b.bpm });
    lastT = b.t; lastBpm = b.bpm;
  }
  return segs;
}
const bpmAt = (segs, t) => { let b = segs[0].bpm; for (const s of segs) if (s.ms <= t) b = s.bpm; return b; };

/**
 * opts: { union: true, autoBoundary: false, skip3: 'before'|'none'|'both', skip45: true, skip1: true, guides: false, sixteenthDiv: 15000, intervalDiv: 30000, anchor: 'seg'|'path' }
 * returns { ticks, skipped }
 */
export function genTicks(c, opts = {}) {
  const o = { union: true, autoBoundary: false, invBoundary: false, invWindow: false, skip3: 'before', skip45: true, skip1: true, guides: false, sixteenthDiv: 15000, intervalDiv: 30000, anchor: 'seg', ...opts };
  const segs = bpmTable(c);
  const lines = c.notes.filter((n) => n.container && (n.type === 'long' || (o.guides && n.type === 'guide')));
  // identify begin notes by (tick,pos)
  const keyOf = (x) => `${x.tick}:${x.position}`;
  const judgedNodes = (n) => n.node.filter((x, i) => i > 0 && x.visible !== false); // authored.slice(1) judged (visible)
  const viewByBegin = new Map();
  for (const n of lines) { const k = keyOf(n.node[0]); viewByBegin.set(k, [...(viewByBegin.get(k) || []), ...judgedNodes(n)]); }
  const seenPair = new Set();
  let ticks = 0, skipped = 0;
  for (const n of lines) {
    const begin = n.node[0], end = n.node[n.node.length - 1];
    const pair = keyOf(begin) + '>' + keyOf(end);
    if (seenPair.has(pair)) continue;
    seenPair.add(pair);
    if (end.timeMs <= begin.timeMs) continue;
    const pool = o.union ? viewByBegin.get(keyOf(begin)) : judgedNodes(n);
    const checkpoints = pool.filter((x) => x.timeMs < end.timeMs && x !== end && !(x.tick === end.tick && x.position === end.position));
    const mids = checkpoints.filter((x) => o.autoBoundary || !x.positionAuto).sort((a, b) => a.timeMs - b.timeMs);
    const invs = o.invBoundary ? n.node.slice(1, -1).filter((x) => x.visible === false && x.timeMs > begin.timeMs && x.timeMs < end.timeMs) : [];
    const bounds = [begin, ...[...mids, ...invs].sort((a, b) => a.timeMs - b.timeMs).filter((x, i, arr) => i === 0 || x.timeMs !== arr[i - 1].timeMs), end];
    const windowMids = o.invWindow ? [...mids, ...invs] : mids;
    const judgedTimes = new Set([...checkpoints.map((x) => x.timeMs), end.timeMs]);
    const cands = [];
    const segList = o.anchor === 'path' ? [[begin, end]] : bounds.slice(1).map((t, i) => [bounds[i], t]);
    for (const [head, tail] of segList) {
      const F = o.f32 ? Math.fround : (x) => x;
      const R = o.round === 'trunc' ? Math.trunc : o.round === 'floor' ? Math.floor : o.round === 'ceil' ? Math.ceil : o.round === 'round' ? Math.round : o.round === 'none' ? (x) => x : roundToEven;
      let cur = F(o.startExact ? head.timeMs : Math.trunc(head.timeMs));
      while (true) {
        cur = F(cur + F(o.intervalDiv / bpmAt(segs, Math.trunc(cur))));
        const t = R(cur);
        if (t >= tail.timeMs) break;
        cands.push(t);
      }
    }
    cands.forEach((t, i) => {
      const bpmT = bpmAt(segs, t);
      const six = o.f32 ? Math.fround(o.sixteenthDiv / bpmT) : o.sixteenthDiv / bpmT;
      let th3 = (o.th3 ?? o.sixteenthDiv) / bpmT, th4 = (o.th4 ?? o.sixteenthDiv) / bpmT, th5 = (o.th5 ?? o.sixteenthDiv) / bpmT;
      if (o.fixedMs) { th3 = th4 = th5 = o.fixedMs; }
      if (o.fixed3 != null) th3 = o.fixed3; if (o.fixed4 != null) th4 = o.fixed4; if (o.fixed5 != null) th5 = o.fixed5;
      let why = null;
      if (o.skip1 && judgedTimes.has(t)) why = 's1';
      if (!why && o.skip3 !== 'none' && th3 > 0) for (const m of windowMids) { if (m.timeMs - th3 <= t && t < m.timeMs) why = 's3'; if (o.skip3 === 'both' && m.timeMs < t && t <= m.timeMs + th3) why = 's3'; }
      if (!why && o.skip45 && th4 > 0 && i === 0 && t - begin.timeMs < th4) why = 's4';
      if (!why && o.skip45 && th5 > 0 && i === cands.length - 1 && (o.le5 ? end.timeMs - t <= th5 : end.timeMs - t < th5)) why = 's5';
      if (why) { skipped++; if (o.why) o.why[why] = (o.why[why] || 0) + 1; } else ticks++;
    });
  }
  return { ticks, skipped };
}

/** 拍格版本：候選在 head.tick + step×k（ppq 480，半拍＝240），比較都用 tick。opts 同 genTicks 的子集。 */
export function genTicksTick(c, opts = {}) {
  const o = { autoBoundary: true, union: true, step: 240, near: 120, skip3: true, skip45: true, guides: false, invBoundary: false, ...opts };
  const lines = c.notes.filter((n) => n.container && (n.type === 'long' || (o.guides && n.type === 'guide')));
  const keyOf = (x) => `${x.tick}:${x.position}`;
  const judgedNodes = (n) => n.node.filter((x, i) => i > 0 && x.visible !== false);
  const viewByBegin = new Map();
  for (const n of lines) { const k = keyOf(n.node[0]); viewByBegin.set(k, [...(viewByBegin.get(k) || []), ...judgedNodes(n)]); }
  const seenPair = new Set();
  let ticks = 0, skipped = 0;
  for (const n of lines) {
    const begin = n.node[0], end = n.node[n.node.length - 1];
    const pair = keyOf(begin) + '>' + keyOf(end);
    if (seenPair.has(pair)) continue;
    seenPair.add(pair);
    if (end.tick <= begin.tick) continue;
    const pool = o.union ? viewByBegin.get(keyOf(begin)) : judgedNodes(n);
    const checkpoints = pool.filter((x) => x.tick < end.tick && x !== end && !(x.tick === end.tick && x.position === end.position));
    const mids = checkpoints.filter((x) => o.autoBoundary || !x.positionAuto).sort((a, b) => a.tick - b.tick);
    const invs = o.invBoundary ? n.node.slice(1, -1).filter((x) => x.visible === false && x.tick > begin.tick && x.tick < end.tick) : [];
    const bounds = [begin, ...[...mids, ...invs].sort((a, b) => a.tick - b.tick).filter((x, i, a) => i === 0 || x.tick !== a[i - 1].tick), end];
    const jt = new Set([...checkpoints.map((x) => x.tick), end.tick]);
    const cands = [];
    for (let s = 1; s < bounds.length; s++) for (let t = bounds[s - 1].tick + o.step; t < bounds[s].tick; t += o.step) cands.push(t);
    cands.forEach((t, i) => {
      let skip = jt.has(t);
      if (!skip && o.skip3) for (const m of mids) if ((o.s3le ? m.tick - t <= o.near : m.tick - t < o.near) && t < m.tick) skip = true;
      if (!skip && o.skip45 && i === 0 && (o.s4le ? t - begin.tick <= o.near : t - begin.tick < o.near)) skip = true;
      if (!skip && o.skip45 && i === cands.length - 1 && (o.s5le ? end.tick - t <= o.near : end.tick - t < o.near)) skip = true;
      if (skip) skipped++; else ticks++;
    });
  }
  return { ticks, skipped };
}

/**
 * Fable 的變體（2026-11-29，352／400）：節點時間由 tick 精確換算（不取整）、從段頭精確時間累加半拍、tick 時間 floor、
 * 1/4 拍門檻 ceil(15000／BPM)、三條略過條件都用嚴格 <；中間點全部切段（含 pos:auto）、同起點共用中間點。
 */
export function genTicksFloorCeil(c) {
  const ppq = c.timing.tickConverter.ppq;
  const bpm = c.timing.bpm.slice().sort((a, b) => a.t - b.t);
  const segs = [];
  let acc = 0, lt = 0, lb = bpm[0].bpm;
  for (const b of bpm) { acc += ((b.t - lt) / ppq) * (60000 / lb); segs.push({ t: b.t, time: acc, bpm: b.bpm }); lt = b.t; lb = b.bpm; }
  const T = (tick) => { let s = segs[0]; for (const x of segs) if (x.t <= tick) s = x; return s.time + ((tick - s.t) / ppq) * (60000 / s.bpm); };
  const bpmAt = (time) => { let b = segs[0].bpm; for (const x of segs) if (x.time <= time) b = x.bpm; return b; };
  const keyOf = (x) => `${x.tick}:${x.position}`;
  const lines = c.notes.filter((n) => n.container && n.type === 'long');
  const judged = (n) => n.node.filter((x, i) => i > 0 && x.visible !== false);
  const vb = new Map();
  for (const n of lines) { const k = keyOf(n.node[0]); vb.set(k, [...(vb.get(k) || []), ...judged(n)]); }
  const seen = new Set();
  let ticks = 0;
  for (const n of lines) {
    const b = n.node[0], e = n.node[n.node.length - 1];
    const pair = keyOf(b) + '>' + keyOf(e);
    if (seen.has(pair) || e.tick <= b.tick) continue;
    seen.add(pair);
    const mt = [...new Set(vb.get(keyOf(b)).filter((x) => x.tick < e.tick && !(x.tick === e.tick && x.position === e.position)).map((x) => x.tick))].sort((x, y) => x - y);
    const tb = T(b.tick), te = T(e.tick), tm = mt.map(T);
    const bounds = [tb, ...tm, te];
    const cands = [];
    for (let s = 1; s < bounds.length; s++) { let cur = bounds[s - 1]; for (;;) { cur += 30000 / bpmAt(Math.trunc(cur)); const t = Math.floor(cur); if (t >= bounds[s]) break; cands.push(t); } }
    cands.forEach((t, i) => {
      const th = Math.ceil(15000 / bpmAt(t));
      let skip = t === te;
      for (const m of tm) { if (t === m) skip = true; if (t < m && m - t < th) skip = true; }
      if (!skip && i === 0 && t - tb < th) skip = true;
      if (!skip && i === cands.length - 1 && te - t < th) skip = true;
      if (!skip) ticks++;
    });
  }
  return { ticks };
}

if (process.argv[1] && process.argv[1].endsWith('combo-tick-research.mjs')) {
  const { generateComboTicks } = await import('./combo-ticks.mjs');
  const charts = loadCharts();
  for (const [label, f] of [
    ['chartdb 舊規則（重現）', (c) => genTicks(c).ticks],
    ['舊規則＋auto 中間點也切段', (c) => genTicks(c, { autoBoundary: true }).ticks],
    ['拍格（精確）＋終點 ≤1/4 拍略過', (c) => genTicksTick(c, { s5le: true }).ticks],
    ['Fable 變體（floor／ceil）', (c) => genTicksFloorCeil(c).ticks],
    ['正式規則（tools/combo-ticks.mjs）', (c) => generateComboTicks(c).times.length],
  ]) {
    let hit = 0; for (const ch of charts) if (ch.v.authoredJudgedCount + f(ch.c) === ch.M) hit++;
    console.log(`${label}：${hit}／${charts.length} 張與 master fullComboCount 相符`);
  }
}
