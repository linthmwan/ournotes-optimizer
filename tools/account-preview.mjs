// Haneoka 與 OtoNote 的唯讀預覽。預設只比對，不寫入帳號正本。
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { previewAccount as preview } from '../web/account-preview.js';

const readJSON = url => {
  try { return JSON.parse(fs.readFileSync(url, 'utf8').replace(/^\uFEFF/, '')); }
  catch { throw new Error('無法讀取 JSON，請確認路徑和格式'); }
};

export async function readTeamData(token, request = fetch) {
  if (!token?.startsWith('hnk_') || /\s/.test(token)) throw new Error('請在本機設定 HANEOKA_TOKEN（team:read）');
  let res;
  try {
    res = await request('https://haneoka.org/api/v1/team-data/intl', {
      headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(15000),
    });
  } catch { throw new Error('無法連線到 Haneoka'); }
  if (!res.ok) throw new Error('Haneoka HTTP ' + res.status + '，請確認服務狀態與 team:read 權限');
  try { return await res.json(); } catch { throw new Error('Haneoka 回應格式錯誤'); }
}

export function previewAccount(data, game, baseline) {
  const levels = readJSON(new URL('../web/data/account-progress.json', import.meta.url));
  return preview(data, game, baseline, levels);
}

async function main([source, option, ...rest]) {
  if (!source || (option && option !== '--export') || rest.length)
    throw new Error('用法 node tools/account-preview.mjs <檔案.json 或 --online> [--export]');
  const game = readJSON(new URL('../web/data/game.json', import.meta.url));
  const local = new URL('../import/local-presets/my-account.json', import.meta.url);
  const baseline = readJSON(fs.existsSync(local) ? local : new URL('../web/presets/my-account.json', import.meta.url)).state;
  const data = source === '--online' ? await readTeamData(process.env.HANEOKA_TOKEN) : readJSON(source);
  const { counts, changes, problems, warnings, bundle } = previewAccount(data, game, baseline);
  console.log('來源有 %d 張卡、%d 張快照。與本機預設帳號相比，%d 個欄位不同，%d 項待確認。', ...counts, changes.length, problems.length);
  for (const line of [...problems, ...warnings, ...changes].slice(0, 30)) console.log(line);
  if (!bundle) { console.log('資料不完整或有倒退，未產生檔案。'); process.exitCode = 2; return; }
  if (option === '--export') {
    const dir = new URL('../import/', import.meta.url);
    fs.mkdirSync(dir, { recursive: true });
    const file = 'account-preview-' + Date.now() + '.json';
    fs.writeFileSync(new URL(file, dir), JSON.stringify(bundle, null, 2), { flag: 'wx' });
    console.log('已另存 import/' + file + '。請確認來源帳號及新增卡片是否齊全再匯入。');
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; });
}
