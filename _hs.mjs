import fs from 'node:fs';
const id = Number(process.argv[2]);
const c = JSON.parse(fs.readFileSync(`data/raw/1.2.0.100.b79e3879/chartdb/unpacked/charts/${id}/expert.json`, 'utf8'));
const cat = {}; const add = (k) => (cat[k] = (cat[k] || 0) + 1);
const at = {}; const tag = (t, s) => ((at[Math.round(t)] ||= []).push(s));
c.notes.forEach((n, ni) => { if (!n.container) { add('single:' + n.type + (n.critical ? '*' : '')); tag(n.timeMs, n.type + '@' + n.position); return; }
  n.node.forEach((x, i) => { const pos = i === 0 ? 'start' : i === n.node.length - 1 ? 'end' : 'mid'; add(`${n.type}:${pos}:${x.visible === false ? 'inv' : 'vis'}${x.type === 'flick' ? ':flick' : ''}`); tag(x.timeMs, `${n.type}#${ni}:${pos}${x.visible === false ? '(inv)' : ''}@${x.position ?? 'auto'}`); }); });
const v = c.metadata.validation;
console.log(id, 'total', c.judgements.totalCount, 'full', c.judgements.groups.reduce((a, g) => a + g[2], 0), 'gen', v.generatedComboCount, 'skip', v.generatedComboSkipCount, 'bpm', JSON.stringify(c.timing.bpm.slice(0,3)), 'sig', JSON.stringify(c.timing.signature.map(s=>s.sig)));
console.log(JSON.stringify(cat));
// guides: what's at start/end
const gs = c.notes.map((n, ni) => [n, ni]).filter(([n]) => n.type === 'guide');
let shown = 0;
for (const [g, gi] of gs) { if (shown++ > 8) break; const s = g.node[0], e = g.node[g.node.length - 1]; console.log(`guide#${gi} n${g.node.length} vis${g.node.filter(x=>x.visible!==false).length} start ${s.timeMs}@${s.position}${s.visible===false?'(inv)':''} [${(at[Math.round(s.timeMs)]||[]).filter(x=>!x.startsWith('guide#'+gi+':')).join(' ')}] end ${e.timeMs}@${e.position}${e.visible===false?'(inv)':''} [${(at[Math.round(e.timeMs)]||[]).filter(x=>!x.startsWith('guide#'+gi+':')).join(' ')}]`); }
