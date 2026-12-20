// 公開版只需要換算等級的門檻，無需發佈原始主資料。
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export function writeProgress(version, load) {
  const tables = {};
  for (const kind of ['MemberCardLevel', 'SupportCardLevel', 'CharacterRank', 'Vip']) {
    const groups = tables[kind] = {};
    for (const r of load('Master' + kind)) {
      const group = groups[r._group ?? 'all'] ??= [];
      group.push([r._exp ?? r._point, r._level ?? r._rank ?? r._vipRank]);
    }
    for (const group of Object.values(groups)) group.sort((a, b) => b[0] - a[0]);
  }
  fs.writeFileSync(new URL('../web/data/account-progress.json', import.meta.url), JSON.stringify({ version, tables }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { meta } = JSON.parse(fs.readFileSync(new URL('../web/data/game.json', import.meta.url)));
  writeProgress(meta.rawVersion, name => JSON.parse(fs.readFileSync(
    new URL('../data/raw/' + meta.rawVersion + '/master/' + name + '.json', import.meta.url), 'utf8').replace(/^\uFEFF/, ''))._allData);
}
