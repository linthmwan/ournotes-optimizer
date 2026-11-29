import fs from 'node:fs';
const id = Number(process.argv[2] ?? 100027);
const c = JSON.parse(fs.readFileSync(`data/raw/1.2.0.100.b79e3879/chartdb/unpacked/charts/${id}/expert.json`, 'utf8'));
// my judgement list from visible nodes
const items = [];
for (const n of c.notes) {
  if (!n.container) { items.push({ t: n.timeMs, cat: 'single:' + n.type + (n.critical ? '*' : '') }); continue; }
  n.node.forEach((x, i) => { if (x.visible === false) return; const pos = i === 0 ? 'start' : i === n.node.length - 1 ? 'end' : 'mid'; items.push({ t: x.timeMs, cat: `${n.type}:${pos}` }); });
}
// chartdb full per time
const fullAt = new Map(); const totAt = new Map();
for (const [t, tot, full] of c.judgements.groups) { fullAt.set(t, (fullAt.get(t) || 0) + full); totAt.set(t, (totAt.get(t) || 0) + tot); }
const mineAt = new Map(); for (const it of items) { const k = Math.round(it.t); mineAt.set(k, [...(mineAt.get(k) || []), it.cat]); }
let diffs = [];
const times = new Set([...fullAt.keys(), ...mineAt.keys()].map(Math.round));
for (const t of [...times].sort((a, b) => a - b)) { const f = fullAt.get(t) || 0; const m = (mineAt.get(t) || []).length; if (f !== m) diffs.push(`${t}ms chartdb full ${f} (tot ${totAt.get(t) || 0}) vs visible nodes ${m} [${(mineAt.get(t) || []).join(',')}]`); }
console.log(id, 'visible nodes', items.length, 'chartdb full', [...fullAt.values()].reduce((a, b) => a + b, 0));
console.log(diffs.slice(0, 20).join('\n'), diffs.length > 20 ? `\n… ${diffs.length} diffs` : '');
