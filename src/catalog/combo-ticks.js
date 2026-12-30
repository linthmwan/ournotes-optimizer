// 長押中間 COMBO 判定（tick）的產生規則（2026-11-29；docs/combo-ticks.md、docs/decisions.md D19）。
//
// 依開源專案 haneoka-gakuen/cassiopeia-plugin-our-notes（MPL-2.0）較新版本 src/core/chart.ts 的「文字描述」自行重寫（D10：只讀來理解演算法）。
// chartdb 釘的是舊版（commit 46ac13fd，255／400 張相符）；新版的規則在 400 張譜面上與 master fullComboCount 全部相符。
//
// 規則摘要：
//   1. 只有長押產生 tick（guide 不產生）。路徑以「整條節點的結構」去重（同起終點但中間點不同的路徑各自保留）。
//   2. 每條路徑各自切段：起點、已判定的中間點（pos:auto 的點即使不可見也算判定；其他不可見點不算）、終點。
//   3. 每段從段頭的小節位置起，每次加「八分音符」的小節比例（1 ／ (每小節拍數 × 2)）；位置的小數部分存成 float32。
//   4. 時間：從前一個 BPM／拍號變化點起算，秒數用 float32 計算，再 ×1000、float32、無條件捨去成整數毫秒。
//      時間 ≥ 段尾就停（段尾不含）。
//   5. 略過：
//      a. 與已判定的中間點或終點同一個小節位置（容差 1e-6）→ 整個不產生；
//      b. 在中間點之前 1/4 拍內（下界含、上界不含）、路徑第一個候選距起點不到 1/4 拍、路徑最後一個候選距終點不到 1/4 拍
//         → 不判定。1/4 拍＝15000／當下 BPM 毫秒；「第一個／最後一個」以整條路徑的候選順序算（含 a 被拿掉的）。

const F = Math.fround;

/** 譜面的時間軸：小節位置 ↔ 毫秒（float32＋無條件捨去）。opts.f32=false／opts.msRound 供研究工具比較用。 */
export function timeline(c, opts = {}) {
  const P = opts.f32 === false ? (x) => x : F;
  const toMs = opts.msRound === 'round' ? Math.round : Math.floor;
  const ppq = c.timing.tickConverter.ppq;
  const sigs = (c.timing.signature?.length ? c.timing.signature : [{ sig: [4, 4], t: 0 }]).slice().sort((a, b) => a.t - b.t);
  const barStarts = [];
  for (let i = 0; i < sigs.length; i++) {
    const s = sigs[i];
    let bar = 0;
    if (i > 0) {
      const prev = barStarts[barStarts.length - 1];
      bar = prev.bar + Math.round((s.t - prev.t) / prev.len);
    }
    barStarts.push({ t: s.t, bar, len: (ppq * s.sig[0] * 4) / s.sig[1], beats: (s.sig[0] * 4) / s.sig[1] });
  }
  const tickToBar = (tick) => {
    let b = barStarts[0];
    for (const x of barStarts) if (x.t <= tick) b = x;
    const rel = (tick - b.t) / b.len;
    const whole = Math.floor(rel + 1e-12);
    return { bar: b.bar + whole, progress: rel - whole };
  };
  const beatsAtBar = (bar) => {
    let v = 4;
    for (const x of barStarts) if (x.bar <= bar) v = x.beats;
    return v;
  };
  const before = (a, b) => a.bar < b.bar || (a.bar === b.bar && a.progress < b.progress);
  const pts = [];
  for (const s of sigs) pts.push({ kind: 'sig', t: s.t, pos: tickToBar(s.t), beats: (s.sig[0] * 4) / s.sig[1] });
  for (const b of c.timing.bpm) pts.push({ kind: 'bpm', t: b.t, pos: tickToBar(b.t), bpm: b.bpm });
  pts.sort((a, b) => a.t - b.t || (a.kind === 'sig' ? -1 : 1));
  function timeAt(pos, upto = pts.length) {
    let anchor = null;
    let beats = 4;
    let bpm = 160;
    for (let i = 0; i < upto; i++) {
      const p = pts[i];
      if (!before(p.pos, pos)) continue;
      if (!anchor || p.timeMs >= anchor.timeMs) anchor = p;
      if (p.kind === 'sig') beats = p.beats;
      else bpm = p.bpm;
    }
    if (!anchor) return 0;
    const spb = P(P(beats * 60) / bpm);
    const sec = P(P(spb * P(pos.bar - anchor.pos.bar)) + P(spb * P(pos.progress - anchor.pos.progress)));
    return anchor.timeMs + toMs(P(sec * 1000));
  }
  for (let i = 0; i < pts.length; i++) pts[i].timeMs = timeAt(pts[i].pos, i);
  const bpmAtMs = (ms) => {
    let v = c.timing.bpm[0].bpm;
    for (const p of pts) if (p.kind === 'bpm' && p.timeMs <= ms) v = p.bpm;
    return v;
  };
  return { timeAt, tickToBar, beatsAtBar, bpmAtMs };
}

const sameBarPosition = (a, b) => {
  if (a.bar !== b.bar) return false;
  const l = F(a.progress);
  const r = F(b.progress);
  return Math.abs(l - r) < Math.max(F(1e-6) * Math.max(Math.abs(l), Math.abs(r)), 1e-45 * 8);
};

/**
 * 產生譜面的長押中間 COMBO 判定。
 * @param c chartdb 的譜面文件（chartdoc/1）
 * @param opts 研究用開關（預設＝正式規則）：f32、msRound、autoJudged（pos:auto 的不可見點算判定）、dedup（'shape'｜'endpoints'）、sharedMids（同起點共用中間點）
 * @returns {{ times: number[], skipped: number, dropped: number }} times＝判定的時間（整數毫秒，未排序）
 */
export function generateComboTicks(c, opts = {}) {
  const o = { autoJudged: true, dedup: 'shape', sharedMids: false, ...opts };
  const T = timeline(c, o);
  const lines = c.notes.filter((n) => n.container && n.type === 'long');
  const isJudgedMid = (x) => x.visible !== false || (o.autoJudged && x.positionAuto);
  const seen = new Set();
  const paths = [];
  for (const n of lines) {
    const authored = n.node
      .map((x, i) => ({ x, i, pos: T.tickToBar(x.tick) }))
      .map((a) => ({ ...a, ms: T.timeAt(a.pos) }))
      .sort((a, b) => a.ms - b.ms || a.i - b.i);
    if (authored.length < 2) continue;
    const key =
      o.dedup === 'endpoints'
        ? JSON.stringify([authored[0], authored[authored.length - 1]].map((a) => [a.x.tick, a.x.position]))
        : JSON.stringify(authored.map((a) => [a.x.tick, a.x.position, a.x.size, a.x.type, a.x.critical, a.x.direction, a.x.visible, a.x.positionAuto]));
    if (seen.has(key)) continue;
    seen.add(key);
    paths.push(authored);
  }
  const midsByBegin = new Map();
  if (o.sharedMids) for (const p of paths) {
    const k = `${p[0].x.tick}:${p[0].x.position}`;
    midsByBegin.set(k, [...(midsByBegin.get(k) || []), ...p.slice(1)]);
  }
  const times = [];
  let skipped = 0;
  let dropped = 0;
  for (const authored of paths) {
    const begin = authored[0];
    const end = authored[authored.length - 1];
    if (end.ms <= begin.ms) continue;
    const pool = o.sharedMids ? midsByBegin.get(`${begin.x.tick}:${begin.x.position}`) : authored.slice(1);
    const mids = pool
      .filter((a) => a !== end && a.ms < end.ms && isJudgedMid(a.x))
      .sort((a, b) => a.pos.bar - b.pos.bar || a.pos.progress - b.pos.progress || a.ms - b.ms);
    const judgedPositions = [...mids, end].map((a) => a.pos);
    const bounds = [begin, ...mids, end];
    const combos = [];
    for (let s = 1; s < bounds.length; s++) {
      const head = bounds[s - 1];
      const tail = bounds[s];
      if (tail.ms <= head.ms) continue;
      let bar = head.pos.bar;
      let progress = head.pos.progress;
      let step = 1 / (T.beatsAtBar(bar) * 2);
      for (;;) {
        progress += step;
        if (progress >= 1) {
          bar += 1;
          progress -= 1;
          step = 1 / (T.beatsAtBar(bar) * 2);
        }
        const pos = { bar, progress: F(progress) };
        const ms = T.timeAt(pos);
        if (ms >= tail.ms) break;
        combos.push({ ms, pos });
      }
    }
    combos.forEach((cb, idx) => {
      if (judgedPositions.some((p) => sameBarPosition(p, cb.pos))) {
        dropped++;
        return;
      }
      const quarter = 15000 / T.bpmAtMs(cb.ms);
      const tooClose =
        mids.some((m) => m.ms - quarter <= cb.ms && cb.ms < m.ms) ||
        (idx === 0 && cb.ms - begin.ms < quarter) ||
        (idx === combos.length - 1 && end.ms - cb.ms < quarter);
      if (tooClose) skipped++;
      else times.push(cb.ms);
    });
  }
  return { times, skipped, dropped };
}
