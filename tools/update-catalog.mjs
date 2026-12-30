// 本機工作台更新。只從固定公開來源讀取，全部核對後才以 game.json 切換版本。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { downloadCatalog } from '../src/catalog/update.js';
import { publish, readJSON } from './otonote.mjs';

export function publishCatalog(root, { game, charts }) {
  const out = path.join(root, 'web/data');
  const temp = path.join(root, 'import');
  fs.mkdirSync(temp, { recursive: true });
  const stage = fs.mkdtempSync(path.join(temp, 'catalog-'));
  const targets = new Map();
  for (const chart of charts) {
    const { musicId, difficulty } = chart;
    if (!Number.isSafeInteger(musicId) || !['easy','normal','hard','expert'].includes(difficulty)) throw Error('譜面路徑異常');
    const dir = path.join(out, 'charts', String(musicId));
    fs.mkdirSync(dir, { recursive: true });
    const name = musicId + '-' + difficulty + '.json';
    fs.writeFileSync(path.join(stage, name), JSON.stringify(chart));
    targets.set(name, path.join(dir, difficulty + '.json'));
    delete game.songs.find(s => s.id === musicId).charts[difficulty].inline;
  }
  fs.writeFileSync(path.join(stage, 'game.json'), JSON.stringify(game));
  targets.set('game.json', path.join(out, 'game.json'));
  publish(stage, targets);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const base = readJSON(path.join(root, 'web/data/game.json'));
  try {
    const result = await downloadCatalog(base);
    if (result) publishCatalog(root, result);
    console.log(JSON.stringify({ updated: !!result, version: (result?.game ?? base).meta.builtAt, message: result?.message }));
  } catch (error) {
    console.log(JSON.stringify({ error: error.code || error.message === 'fetch failed' ?
      '資料來源或本機檔案無法讀寫，請稍後重試。' : error.message }));
    process.exitCode = 1;
  }
}
