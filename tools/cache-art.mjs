// Optional offline artwork for the workbench. Uses public catalogue paths only.
import fs from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { HANEOKA } from './haneoka.mjs';
const game = JSON.parse(fs.readFileSync(new URL('../web/data/game.json', import.meta.url)));
const dir = new URL('../web/art/', import.meta.url);
fs.mkdirSync(dir, {recursive:true});
async function get(url, attempt = 0) {
  const res = await fetch(url, {signal: AbortSignal.timeout(20000)});
  if ((res.status === 429 || res.status >= 500) && attempt < 3) {
    await wait(1000 * (Number(res.headers.get('retry-after')) || 3 * (attempt+1)));
    return get(url, attempt+1);
  }
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res;
}
for (const [name, resource, key, image] of [
  ['band','bands','bands',x=>x.logo],
  ['song','songs','songs',x=>x.jacketThumbUrl || x.jacketUrl],
  ['card','cards','cards',x=>x.images?.thumbnail],
  ['snap','support-cards','snaps',x=>x.images?.thumbnail],
]) {
  const path = id => new URL(name + '-' + id + '.png',dir);
  const ids = game[key].map(x=>x.id).filter(id=>Number.isInteger(id) && !fs.existsSync(path(id)));
  for (let i=0; i<ids.length; i+=20) {
    const batch = ids.slice(i,i+20);
    const url = HANEOKA + resource + '?server=intl&' + batch.map(id=>'id='+id).join('&');
    const {items} = await (await get(url)).json();
    if (!items) throw Error('Missing catalogue for '+resource);
    for (const id of batch) {
      try {
        const src = items[id] && image(items[id]);
        if (!src?.startsWith('/assets/intl/')) throw Error('Unavailable');
        const b = Buffer.from(await (await get(new URL(src,HANEOKA))).arrayBuffer());
        if (b.readUInt32BE(0)!==0x89504e47 || b.toString('ascii',b.length-8,b.length-4)!=='IEND') throw Error('Invalid PNG');
        fs.writeFileSync(path(id), b);
      } catch(e) { console.warn(name,id,e.message); process.exitCode=1; }
      await wait(110);
    }
    console.log(name, i+batch.length, '/', ids.length);
  }
}
