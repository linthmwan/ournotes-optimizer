// 發布網頁版前執行：把 web/ 與 src/ 之間所有模組、背景計算與樣式的 ?v= 換成同一個版本。
// GitHub Pages 會快取檔案。版本不一致時，瀏覽器可能把新程式和舊模組混在一起，或把同一個模組載入兩份。
// 用法：node tools/bump-version.mjs [版本]（省略時用今天日期加序號，例如 20261230-4）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// data/ 由轉檔工具產生，更新活動時另外處理，不加版本。
const REFS = /((?:from\s*|import\s*\(?\s*|new URL\(\s*)['"]|(?:href|src)=")(?!(?:\.\/)?data\/)(\.{0,2}\/?[\w./-]+\.(?:js|css))(?:\?v=([\w-]+))?(?=['"])/g;

export function versionedFiles(root = ROOT) {
  const js = dir => fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.js')).map(f => dir + '/' + f);
  return ['web/index.html', ...js('web'), ...js('src/engine'), ...js('src/catalog')];
}
/** 列出一段程式裡的本機模組與版本。 */
export const references = text => [...text.matchAll(REFS)].map(m => ({ file: m[2], version: m[3] ?? null }));
export const withVersion = (text, version) => text.replace(REFS, (_, open, file) => open + file + '?v=' + version);

function nextVersion(current) {
  const today = new Date().toLocaleDateString('sv', { timeZone: 'Asia/Taipei' }).replaceAll('-', '');
  const last = current.filter(v => v?.startsWith(today + '-')).map(v => Number(v.split('-')[1])).filter(Number.isInteger);
  return today + '-' + (Math.max(0, ...last) + 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const texts = versionedFiles().map(file => [file, fs.readFileSync(path.join(ROOT, file), 'utf8')]);
  const version = process.argv[2] ?? nextVersion(texts.flatMap(([, text]) => references(text).map(r => r.version)));
  if (!/^\d{8}-\d+$/.test(version)) {
    console.error('沒有修改任何檔案：版本要寫成「日期-序號」，例如 20261230-4；省略時會自動產生。');
    process.exit(1);
  }
  let changed = 0;
  for (const [file, text] of texts) {
    const next = withVersion(text, version);
    if (next === text) continue;
    fs.writeFileSync(path.join(ROOT, file), next);
    changed++;
  }
  console.log(`已把 ${changed} 個檔案的模組版本改成 ${version}。`);
}
