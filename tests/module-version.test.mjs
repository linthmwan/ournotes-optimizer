import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { versionedFiles, references, withVersion } from '../tools/bump-version.mjs';

const root = path.resolve(import.meta.dirname, '..');

// 版本不同的網址會被瀏覽器當成兩個模組：狀態各自一份，也可能混到舊快取。
test('網頁的模組、背景計算與樣式都用同一個版本（不一致時執行 node tools/bump-version.mjs）', () => {
  const seen = new Map();
  for (const file of versionedFiles(root)) {
    for (const ref of references(fs.readFileSync(path.join(root, file), 'utf8'))) {
      assert.ok(fs.existsSync(path.join(root, path.dirname(file), ref.file)), file + ' 引用的 ' + ref.file + ' 不存在');
      seen.set(ref.version, [...(seen.get(ref.version) ?? []), file + ' → ' + ref.file]);
    }
  }
  assert.equal(seen.size, 1, JSON.stringify(Object.fromEntries([...seen].map(([v, refs]) => [v, refs.slice(0, 3)])), null, 1));
  assert.ok(!seen.has(null));
});

test('改版本時涵蓋各種引用寫法，不動資料檔與外部網址', () => {
  const text = `import { a } from './a.js';\nexport { b } from "../src/b.js?v=1";\nimport('./c.js?v=1-2');\nimport './d.js';
new Worker(new URL('./w.js', import.meta.url));\nimport t from './data/song-titles.js';\nfetch('data/x.js');\n<link href="style.css">`;
  assert.equal(withVersion(text, '9-1'), `import { a } from './a.js?v=9-1';\nexport { b } from "../src/b.js?v=9-1";\nimport('./c.js?v=9-1');\nimport './d.js?v=9-1';
new Worker(new URL('./w.js?v=9-1', import.meta.url));\nimport t from './data/song-titles.js';\nfetch('data/x.js');\n<link href="style.css?v=9-1">`);
});

test('版本格式不對（例如 --help）就停下，不改任何檔案', () => {
  const read = () => versionedFiles(root).map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\0');
  const before = read();
  const r = spawnSync(process.execPath, [path.join(root, 'tools/bump-version.mjs'), '--help'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /沒有修改任何檔案/);
  assert.equal(read(), before);
});
