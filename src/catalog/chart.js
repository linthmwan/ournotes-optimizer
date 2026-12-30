// Haneoka 公開譜面是 SS JSON。與離線轉檔共用時間軸、長押判定和權重修正。
import { generateComboTicks } from './combo-ticks.js?v=20261230-7';
import { applyWeightFixes } from './chart-weights.js?v=20261230-7';

export function convertChart({ score }, musicId, difficulty, expected) {
  const { bpm, sig, skill, fever } = score.events;
  const tickOK = t => Number.isFinite(t) && t >= 0 && t < 1e7;
  if (!bpm.length || bpm.some(b => !tickOK(b.t) || !Number.isFinite(b.bpm) || b.bpm < 1 || b.bpm > 10000) ||
      sig?.some(s => !tickOK(s.t) || s.sig.length !== 2 || !s.sig.every(n => Number.isInteger(n) && n > 0 && n <= 256)) ||
      skill.length !== 5 || !skill.every(tickOK) || fever.length !== 3 ||
      fever.some(p => p.length !== 2 || !p.every(tickOK) || p[0] >= p[1])) throw Error('譜面時間軸不完整');
  const doc = { timing: { bpm, signature: sig, tickConverter: { ppq: 480 } } };
  const segments = [...bpm].sort((a,b) => a.t-b.t);
  // 譜面原有節點從 BPM 變化點的整數毫秒起算。長押新增判定另用 float32 時間軸。
  const ms = tick => {
    if (!tickOK(tick)) throw Error('譜面時間異常');
    let time = 0;
    for (let i=0; i<segments.length; i++) {
      const { t, bpm } = segments[i];
      const next = segments[i+1]?.t;
      if (next == null || tick < next) return Math.round(time) + Math.floor((tick-t)*125/bpm + 1e-8);
      time += (next-t)*125/bpm;
    }
    return Math.floor(time + 1e-8);
  };
  const point = n => ({
    tick: n.t, timeMs: ms(n.t), type: n.type ?? 'tap', visible: n.visible !== false,
    positionAuto: n.pos === 'auto', position: n.pos === 'auto' ? null : n.pos,
    size: n.size ?? 6, critical: !!n.crit, direction: n.dir ?? 'up',
  });
  doc.notes = score.notes.map(n => n.node ? { type: n.type, container: true, node: n.node.map(point) } : point(n));
  const times = new Map();
  function add(t, full) {
    if (!Number.isSafeInteger(t) || t < 0) throw Error('譜面時間異常');
    if (!times.has(t)) times.set(t, [t, 0, 0]);
    const row = times.get(t);
    row[1]++;
    row[2] += full;
  }
  const seen = new Set();
  for (const n of doc.notes) for (const p of n.node ?? [n]) {
    const key = p.timeMs + ':' + p.position;
    const mid = n.node && p !== n.node[0] && p !== n.node.at(-1);
    if (!p.visible || (!mid && n.type === 'guide')) continue;
    if (!mid && seen.has(key)) continue;
    if (!mid) seen.add(key);
    add(p.timeMs, 1);
  }
  for (const t of generateComboTicks(doc).times) add(t, 0);
  const { groups, changed } = applyWeightFixes(doc, [...times.values()].sort((a,b) => a[0]-b[0]));
  const totalJudgements = groups.reduce((sum, row) => sum + row[1], 0);
  if (totalJudgements !== expected) throw Error('判定數不符 ' + totalJudgements + ' / ' + expected);
  return { musicId, difficulty, totalJudgements, groups, weightFixes: changed,
    skillTimesMs: skill.map(ms).sort((a,b) => a-b),
    feverMs: fever.map(pair => pair.map(ms)).sort((a,b) => a[0]-b[0]),
    durationMs: groups.at(-1)[0], confidence: { skill: 'CANDIDATE', fever: 'CANDIDATE' } };
}
