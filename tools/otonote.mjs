import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { previewAccount } from './account-preview.mjs';
import { stateFingerprint } from '../src/engine/fingerprint.js';

export function readJSON(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
  catch { throw new Error('無法讀取 ' + path.basename(file) + '，請確認檔案已下載完成且格式正確'); }
}

// 桌面匯出工具與 OtoNote 網站的檔名。瀏覽器重複下載時會加上 (1)。
const EXPORT_NAME = /^(?:ournotes-growth|otonote-personal-growth)(?:\s*\(\d+\)|[-_]\d[\d_-]*)?\.json$/i;

export function latestDownload(dir = path.join(os.homedir(), 'Downloads')) {
  if (!fs.existsSync(dir)) throw new Error('找不到下載資料夾，請將 JSON 拖到 import-otonote.bat');
  const files = fs.readdirSync(dir, { withFileTypes: true })
    .filter(f => f.isFile() && EXPORT_NAME.test(f.name))
    .map(f => path.join(dir, f.name))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs || b.localeCompare(a, 'en', { numeric: true }));
  if (!files.length) throw new Error('下載資料夾找不到 otonote-personal-growth.json 或 ournotes-growth.json。請先從 OtoNote 匯出，或將改名後的養成 JSON 拖到 import-otonote.bat');
  // 最新一份若有錯就停止，不能默默套用舊檔。
  return files[0];
}

/**
 * fileTime：檔案的修改時間。網站備份（otonote-personal-growth）沒有記錄匯出時間與讀取範圍，
 * 新舊只能看檔案時間，複製或重新下載的舊檔擋不住，要靠下面逐項比對缺卡和等級倒退。
 */
export function convertSnapshot(data, game, previous, fileTime) {
  const personal = data?.format === 'otonote-personal-growth';
  if (!personal && data?.format !== 'ournotes-growth-snapshot')
    throw new Error('請選 OtoNote 匯出的養成 JSON（otonote-personal-growth.json 或 ournotes-growth.json）');
  // 檔案時間若在未來，之後的正常匯出都會被當成舊檔，所以不超過現在。
  const exportedAt = personal && typeof data.exportedAt !== 'string' && fileTime ? new Date(Math.min(fileTime, Date.now())).toISOString() : data.exportedAt;
  const time = Date.parse(exportedAt);
  if (typeof exportedAt !== 'string' || !Number.isFinite(time)) throw new Error('缺少有效的匯出時間，請重新匯出養成資料');
  if (previous.exportedAt && time < Date.parse(previous.exportedAt)) throw new Error('這份養成 JSON 比上次匯入的還舊，請到 OtoNote 重新匯出');
  if (!personal) for (const key of ['memberCards', 'supportCards', 'bandItems', 'characterRanks', 'tgw']) {
    if (data.coverage?.[key] !== 'observed') throw new Error('未讀取 ' + key + '，請重新匯出完整養成資料');
  }
  // 公開版附的是展示帳號，首次匯入時不可把範例持卡當成使用者的進度下限。
  const baseline = previous.example === true
    ? { cards: {}, snaps: {}, account: { characterRanks: {}, bandItemLevels: {} } }
    : previous.state;
  let result;
  try { result = previewAccount(data, game, baseline); }
  catch (error) {
    throw error.unknownCard ? new Error(error.message + '請在工作台的「活動模式」按「更新活動」，再重新匯入。若仍出現這個訊息，表示公開圖鑑還沒收錄，請過幾小時再試。') : error;
  }
  if (!result.bundle || result.warnings.length) {
    const lines = [...result.problems, ...result.warnings];
    throw new Error('資料未通過比對，共 ' + lines.length + ' 項。請確認是同一個帳號，並重新匯出完整養成。\n' + lines.slice(0, 12).join('\n'));
  }
  const state = result.bundle.state;
  if (previous.exportedAt && time === Date.parse(previous.exportedAt) && !isDeepStrictEqual(previous.state, state))
    throw new Error('同一匯出時間有不同的養成資料，請重新匯出');
  // 僅留計分用欄位及時間，不複製原始回應。
  return { state, exportedAt: new Date(time).toISOString(), changes: result.changes, fileTimeUsed: exportedAt !== data.exportedAt };
}

export function makePreset({ state, exportedAt }, previous) {
  const team = previous.team?.slots?.every(s => state.cards[s.cardId]?.owned && state.snaps[s.snapId]?.owned)
    ? previous.team : undefined;
  return { _about: 'OtoNote 台港澳服養成快照，匯出時間 ' + exportedAt, exportedAt, state,
    ...(team ? { team } : {}), options: previous.options ?? {} };
}

export function verifyTables(dir, state) {
  const fp = stateFingerprint(state);
  const tables = ['song-table.json', 'event-table.json'].map(name => readJSON(path.join(dir, name)));
  for (const table of tables) {
    if (table.accountFingerprint !== fp || !table.songs?.length) throw new Error('總表與這次匯入的帳號不符');
  }
  const ids = table => table.songs.map(row => row.id).sort((a, b) => a - b);
  if (!isDeepStrictEqual(ids(tables[0]), ids(tables[1]))) throw new Error('兩份總表的曲目不一致');
  return tables[0].songs.length;
}

// 保留上版，發佈中途發生例外時還原已替換的檔案。
export function publish(stage, targets) {
  const backup = path.join(stage, 'previous');
  fs.mkdirSync(backup);
  const done = [];
  let temp;
  try {
    for (const [name, target] of targets) {
      const prev = path.join(backup, name);
      if (fs.existsSync(target)) fs.copyFileSync(target, prev, fs.constants.COPYFILE_EXCL);
      // import/ 可能是連到別顆磁碟的連結，不能直接改名過去。先複製到目標旁邊再換名，讀取端也不會讀到寫一半的檔。
      temp = target + '.new';
      fs.copyFileSync(path.join(stage, name), temp);
      fs.renameSync(temp, target);
      done.push([prev, target]);
    }
  } catch (error) {
    for (const [prev, target] of done.reverse()) {
      if (fs.existsSync(prev)) fs.copyFileSync(prev, target);
      else fs.unlinkSync(target);
    }
    if (temp) try { fs.rmSync(temp, { force: true }); } catch {}
    throw error;
  }
  // 已全部套用，暫存檔清不掉也不算失敗。
  for (const [name] of targets) try { fs.rmSync(path.join(stage, name), { force: true }); } catch {}
}
