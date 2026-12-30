// 帳號預設檔放哪裡：
// - web/presets/：版本庫裡的「公開範例」（example: true）。會被推到公開倉庫，不能放個人卡庫。
// - import/local-presets/：本機登入或離線匯入產生的個人卡庫與總表，Git 忽略，每台電腦各自保存。
// 報表工具讀取時個人卡庫優先；讀寫會碰到 web/presets/ 的工具先用 inExampleDir＋assertExamplePreset 擋住個人資料。
import fs from 'node:fs';
import path from 'node:path';

export const LOCAL_PRESET_DIR = 'import/local-presets';
export const EXAMPLE_PRESET_DIR = 'web/presets';

/** 讀取用的帳號檔路徑：OURNOTES_PRESET_DIR → 本機個人卡庫 → 公開範例。 */
export function accountPresetPath(root, env = process.env) {
  if (env.OURNOTES_PRESET_DIR) return path.join(env.OURNOTES_PRESET_DIR, 'my-account.json');
  const local = path.join(root, LOCAL_PRESET_DIR, 'my-account.json');
  return fs.existsSync(local) ? local : path.join(root, EXAMPLE_PRESET_DIR, 'my-account.json');
}

/** 公開範例：帶 example: true，而且沒有 OtoNote 的匯出時間。 */
export const isExamplePreset = (preset) => preset?.example === true && !preset.exportedAt;

/** 給報表檔頭用的一句話。 */
export const presetLabel = (preset) => (isExamplePreset(preset) ? '公開範例帳號' : '本機個人卡庫');

/**
 * 路徑 p 是否落在 web/presets/（會進公開倉庫）裡。看實際位置，不看有沒有設 OURNOTES_PRESET_DIR。
 * 只做字面比對，不解析符號連結；最後一道防線是 tests/presets-hygiene.test.mjs 的指紋檢查。
 */
export function inExampleDir(root, p) {
  const rel = path.relative(path.resolve(root, EXAMPLE_PRESET_DIR), path.resolve(p));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** 要把結果寫進 web/presets/ 之前呼叫：輸入不是公開範例就停下來。 */
export function assertExamplePreset(preset, tool) {
  if (isExamplePreset(preset)) return;
  throw new Error(
    `${tool}：web/presets/my-account.json 不是公開範例（缺 example: true 或帶有匯出時間）。` +
    'web/presets/ 會進公開倉庫，個人卡庫請放 import/local-presets/（由本機登入或離線匯入產生）。' +
    '要還原範例（帳號與兩份總表一起）：git restore web/presets/');
}
