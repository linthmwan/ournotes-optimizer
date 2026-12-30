// 匯入本機 OtoNote 快照，重算挑戰隊與兩份總表。用法見 docs/new-event.md。
import { readJSON, latestDownload, convertSnapshot, makePreset, verifyTables, publish } from './otonote.mjs';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eventAt, eventById, gameTimeMs } from '../src/engine/event.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const arg = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def;
};
const t0 = Date.now();
const mmss = (ms) => `${Math.floor(ms / 60000)} 分 ${Math.floor((ms % 60000) / 1000)} 秒`;

// 本機發佈目錄由 tools/serve.py 提供。web/presets 只存放版本庫的範例。
const presetDir = path.join(ROOT, 'import/local-presets');
const accountFile = path.join(ROOT, 'validation/otonote-account.json');
const skipAccount = flag('--skip-account') || flag('--skip-capture');
const accountOnly = flag('--account-only');
const noTables = flag('--no-tables');
const progress = stage => { if (flag('--sync-status')) console.log('@sync ' + stage); };
const eventArg = arg('event', null);
const eventArgs = eventArg ? ['--event', eventArg] : [];
/** 這次要算的活動（讀轉好的資料）與提醒 */
function eventNote() {
  const game = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/game.json'), 'utf8'));
  const idx = { game };
  const now = Date.now();
  const event = eventArg ? eventById(idx, Number(eventArg)) : eventAt(idx, now);
  if (!event) return { event: null, warn: eventArg ? `資料裡沒有活動 ${eventArg}（有的：${game.events.map((e) => e.id).join('、')}）。` : '資料裡沒有任何已開始的活動。' };
  const upcoming = game.events.filter((e) => gameTimeMs(e.startAt) > now);
  let warn = null;
  if (!eventArg && now > gameTimeMs(event.endAt)) warn = `資料裡最新的活動 ${event.id}〈${event.name}〉已經在 ${event.endAt} 結束，上面的編隊是照它的加成算的。要算下一期，請先在工作台「活動模式」按「更新活動」。`;
  else if (!eventArg && upcoming.length) warn = `下一期（活動 ${upcoming[0].id}〈${upcoming[0].name}〉，${upcoming[0].startAt} 開始）的資料已經有了。上面是現在這一期的；要先看下一期：node tools/refresh.mjs --skip-data --skip-account --event ${upcoming[0].id}`;
  else if (eventArg && !(gameTimeMs(event.startAt) <= now && now <= gameTimeMs(event.endAt))) warn = `上面是活動 ${event.id}〈${event.name}〉（${event.startAt} ～ ${event.endAt}）的編隊，不是現在進行中的。介面的活動模式只看現在的活動，會提示總表是別期的。`;
  return { event, warn };
}


let stage;
const p2 = n => String(n).padStart(2, '0');
function stageName() {
  const d = new Date();
  return `refresh-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}-`;
}

function refresh() {
  if (flag('--capture')) throw new Error('請改用 --account 指定 OtoNote JSON');
  if (flag('--account') && (skipAccount || !arg('account'))) throw new Error('請指定一份養成 JSON，且不要同時略過帳號');
  if (accountOnly && skipAccount) throw new Error('只更新帳號時需要 OtoNote 養成 JSON');
  const dir = path.join(ROOT, 'import');
  fs.mkdirSync(dir, { recursive: true });
  const targets = new Map();
  const run = (script, ...params) => {
    const p = spawnSync(process.execPath, [path.join(ROOT, 'tools', script + '.mjs'), ...params], {
      cwd: ROOT, stdio: 'inherit', env: { ...process.env, OURNOTES_PRESET_DIR: stage },
    });
    if (script === 'update-data' && p.status === 3 && flag('--ignore-event-warnings')) return;
    if (p.status !== 0) throw new Error(script + ' 執行失敗，請查看上方訊息。');
  };
  let input, fileTime;
  if (!skipAccount) {
    const file = flag('--account') ? path.resolve(arg('account')) : latestDownload();
    console.log('本次來源：' + path.basename(file));
    input = readJSON(file);
    fileTime = fs.statSync(file).mtime;
  }
  stage = fs.mkdtempSync(path.join(dir, stageName()));
  const write = (name, obj) => fs.writeFileSync(path.join(stage, name), JSON.stringify(obj, null, 2) + '\n', { flag: 'wx' });
  if (!accountOnly && !flag('--skip-data')) run('update-data');
  const localAccount = path.join(presetDir, 'my-account.json');
  const previous = readJSON(fs.existsSync(localAccount) ? localAccount : path.join(ROOT, 'web/presets/my-account.json'));
  const original = fs.existsSync(accountFile) ? fs.readFileSync(accountFile, 'utf8') : null;
  const saved = original === null ? previous : JSON.parse(original);
  let preset;
  if (skipAccount) {
    preset = saved.exportedAt ? makePreset(saved, previous) : previous;
  } else {
    const game = readJSON(path.join(ROOT, 'web/data/game.json'));
    const result = convertSnapshot(input, game, saved, fileTime);
    const { state, exportedAt, changes } = result;
    if (result.fileTimeUsed) console.log('這份網站備份沒有記錄匯出時間，已改用檔案時間核對新舊，並逐項檢查有沒有缺卡或等級倒退。');
    console.log((result.fileTimeUsed ? '檔案時間 ' : '匯出時間 ') + exportedAt + '，與上次相比 ' + changes.length + ' 項變動');
    for (const line of changes.slice(0, 30)) console.log('  ' + line);
    preset = makePreset(result, previous);
    write('otonote-account.json', { exportedAt, state });
    targets.set('otonote-account.json', accountFile);
  }
  const { cards, snaps, account } = preset.state;
  console.log('團員 ' + Object.keys(cards).length + ' 張，快照 ' + Object.keys(snaps).length + ' 張，T.G.W Rank ' + account.tgwCardRank);
  write('my-account.json', preset);
  let note;
  if (!accountOnly) {
    note = eventNote();
    if (!note.event) throw new Error(note.warn);
    progress('challenge');
    run('challenge-teams', ...eventArgs, '--cost', arg('cost', '1600'), '--perfect', arg('perfect', '0.98'));
  }
  if (!accountOnly && !noTables) {
    console.log('重算歌曲總表…');
    progress('songs');
    run('build-song-table');
    console.log('重算活動總表，可能需要幾分鐘…');
    progress('event');
    run('build-event-table', ...(eventArg ? [eventArg] : []));
    console.log('兩份總表帳號一致，共 ' + verifyTables(stage, preset.state) + ' 首歌');
    for (const name of ['song-table.json', 'event-table.json']) targets.set(name, path.join(presetDir, name));
  }
  if (original !== (fs.existsSync(accountFile) ? fs.readFileSync(accountFile, 'utf8') : null))
    throw new Error('其他更新程序已套用新帳號，本次停止，請確認目前結果');
  targets.set('my-account.json', localAccount);
  progress('publishing');
  fs.mkdirSync(presetDir, { recursive: true });
  publish(stage, targets);
  console.log('上版備份：' + path.relative(ROOT, path.join(stage, 'previous')));
  console.log('更新完成，共 ' + mmss(Date.now() - t0));
  if (note?.warn) console.log(note.warn);
  if (accountOnly || noTables) console.log('已略過總表，排行仍是舊版。');
  console.log('工作台請使用「帳號資料 → 載入我的帳號」套用最新養成。');
}

try { refresh(); } catch (error) {
  // 還沒套用就失敗時，暫存夾只剩沒用到的卡庫副本。有 previous/ 的是上版備份，一律保留。
  if (stage && !fs.existsSync(path.join(stage, 'previous'))) try { fs.rmSync(stage, { recursive: true, force: true }); } catch {}
  const message = error.syscall ? '本機檔案無法讀寫（' + error.code + '）。請關閉正在使用專案檔案的程式，並確認磁碟空間，再試一次。' : error.message;
  console.error('更新中止：' + message + (error.syscall ? '\n' + error.message : ''));
  // 只把本專案寫的訊息交給工作台顯示。程式錯誤（TypeError 等）留給伺服器的通用說明。
  if (flag('--sync-status') && error.constructor === Error) console.log('@error ' + JSON.stringify(message));
  process.exitCode = 1;
}
