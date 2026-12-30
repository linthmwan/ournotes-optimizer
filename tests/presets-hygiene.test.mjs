// 公開倉庫衛生：web/presets/ 只能放公開範例，個人卡庫與個人匯出檔不能進版本庫。
// 這個檔失敗時，其他讀 web/presets/my-account.json 的測試（總表過期、推薦隊不符…）多半也會跟著失敗，先修這裡。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { accountPresetPath, isExamplePreset, assertExamplePreset, presetLabel, inExampleDir } from '../tools/preset-path.mjs';
import { stateFingerprint } from '../src/engine/fingerprint.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

test('web/presets/my-account.json 是公開範例，不是個人匯出', () => {
  const preset = read('web/presets/my-account.json');
  const fix = '這個檔會進公開倉庫。個人卡庫請放 import/local-presets/（本機登入或離線匯入會自動產生），再執行 git restore web/presets/ 還原範例（帳號與兩份總表一起）。';
  assert.equal(preset.example, true, 'web/presets/my-account.json 缺少 example: true。' + fix);
  assert.equal(preset.exportedAt, undefined, 'web/presets/my-account.json 帶有 OtoNote 匯出時間，是個人卡庫。' + fix);
  assert.ok(isExamplePreset(preset));
});

// 12-22 以前的匯入流程會把三個檔都寫進 web/presets/；event-table.json 沒有別的測試會讀，所以在這裡看守。
// 只比指紋，失敗訊息不會印出持有資料。
test('web/presets 的兩份總表是用公開範例算的', () => {
  const fp = stateFingerprint(read('web/presets/my-account.json').state);
  for (const name of ['song-table.json', 'event-table.json']) {
    assert.equal(read('web/presets/' + name).accountFingerprint, fp,
      `web/presets/${name} 的帳號指紋和公開範例不同，可能是個人卡庫算的。還原：git restore web/presets/`);
  }
});

test('個人匯出檔與本機報表都被 .gitignore 擋住', (t) => {
  // noIndex＝只看 .gitignore 的樣式；不加時，已經被追蹤的檔案會回報「沒被忽略」（＝抓得到有人 git add -f）
  const ignored = (rel, noIndex = false) => {
    try {
      execFileSync('git', ['check-ignore', '-q', ...(noIndex ? ['--no-index'] : []), rel], { cwd: ROOT, stdio: 'ignore' });
      return true;
    } catch (e) {
      if (e.status === 1) return false;
      throw e; // 128：不是 Git 工作目錄，或沒有 git
    }
  };
  try { ignored('README.md'); } catch { return t.skip('不是 Git 工作目錄，或找不到 git'); }
  for (const rel of [
    'import/local-presets/my-account.json', // 本機個人卡庫
    'import/local-presets/song-table.json',
    'validation/otonote-account.json', // 本機 OtoNote 快照
    'otonote-personal-growth.json', // OtoNote 網頁版匯出
    'ournotes-growth.json', // OtoNote 匯出工具的下載檔名
    'ournotes-growth (1).json', // 瀏覽器重複下載時自動加的編號
    'ournotes-account.json', // 工作台「匯出 JSON」
    'docs/gekisou-teams.md', // tools/gekisou-teams.mjs 的本機報表
  ]) assert.ok(ignored(rel), `${rel} 應該被 .gitignore 忽略，而且不能已經被 Git 追蹤`);
  for (const rel of ['web/presets/my-account.json', 'docs/gekisou.md', 'validation/2026-11-28-gekisou.json']) {
    assert.ok(!ignored(rel, true), `${rel} 不該被忽略`);
  }
});

test('報表工具讀帳號：指定目錄 → 本機個人卡庫 → 公開範例', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ournotes-preset-'));
  try {
    const example = path.join(tmp, 'web/presets/my-account.json');
    const local = path.join(tmp, 'import/local-presets/my-account.json');
    assert.equal(accountPresetPath(tmp, {}), example, '沒有本機卡庫時用範例');
    fs.mkdirSync(path.dirname(local), { recursive: true });
    fs.writeFileSync(local, '{}');
    assert.equal(accountPresetPath(tmp, {}), local, '有本機卡庫時優先');
    assert.equal(accountPresetPath(tmp, { OURNOTES_PRESET_DIR: '/x/stage' }), path.join('/x/stage', 'my-account.json'), '明確指定的目錄最優先');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('寫進 web/presets 的工具只接受公開範例', () => {
  // 看實際位置：OURNOTES_PRESET_DIR 或 --out 指回 web/presets/ 也要擋
  assert.ok(inExampleDir('/r', '/r/web/presets'));
  assert.ok(inExampleDir('/r', '/r/web/presets/event-table.json'));
  assert.ok(inExampleDir('/r', '/r/web/../web/presets/'));
  assert.ok(!inExampleDir('/r', '/r/import/refresh-abc'));
  assert.ok(!inExampleDir('/r', '/r/web/presets-other/x.json'));
  assert.ok(!inExampleDir('/r', '/r/web'));
  assert.doesNotThrow(() => assertExamplePreset({ example: true, state: {} }, 't'));
  assert.throws(() => assertExamplePreset({ state: {} }, 't'), /不是公開範例/);
  assert.throws(() => assertExamplePreset({ example: true, exportedAt: '2026-01-01T00:00:00.000Z', state: {} }, 't'), /不是公開範例/);
  assert.equal(presetLabel({ example: true }), '公開範例帳號');
  assert.equal(presetLabel({ exportedAt: '2026-01-01T00:00:00.000Z' }), '本機個人卡庫');
});
