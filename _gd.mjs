import fs from 'node:fs';
const id = Number(process.argv[2] ?? 100027);
const c = JSON.parse(fs.readFileSync(`data/raw/1.2.0.100.b79e3879/chartdb/unpacked/charts/${id}/expert.json`, 'utf8'));
const at = {}; const tag = (t, s) => ((at[Math.round(t)] ||= []).push(s));
c.notes.forEach((n, ni) => { if (!n.container) { tag(n.timeMs, `${n.type}@${n.position}`); return; } n.node.forEach((x, i) => { const pos = i === 0 ? 'start' : i === n.node.length - 1 ? 'end' : 'mid'; tag(x.timeMs, `${n.type}#${ni}:${pos}${x.visible === false ? '(inv)' : ''}@${x.position ?? 'auto'}`); }); });
let linkedStart = 0, linkedEnd = 0;
c.notes.forEach((n, ni) => {
  if (n.type !== 'guide') return;
  const s = n.node[0], e = n.node[n.node.length - 1];
  const others = (t, self) => (at[Math.round(t)] || []).filter((x) => !x.startsWith(`guide#${ni}:`));
  const so = others(s.timeMs), eo = others(e.timeMs);
  if (so.some((x) => x.includes(':end'))) linkedStart++;
  if (eo.some((x) => x.includes(':start'))) linkedEnd++;
  if (id === 100027) console.log(`guide#${ni} nodes ${n.node.length} (vis ${n.node.filter((x) => x.visible !== false).length}) start ${s.timeMs}@${s.position} [${so.join(' ')}]  end ${e.timeMs}@${e.position} [${eo.join(' ')}]`);
});
console.log(id, 'guides', c.notes.filter((n) => n.type === 'guide').length, 'guide start on a long end', linkedStart, 'guide end on a long start', linkedEnd);
