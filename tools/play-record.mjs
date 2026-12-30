// node tools/play-record.mjs <實打紀錄.json 或資料夾…>
// 用目前的引擎與 web/data 重算每份實打紀錄（工作台「記錄這場」下載的檔），對照當時的預估與實打成績。
// 隊伍的養成資料在紀錄裡，不讀任何帳號檔。只讀不寫。檔案無效時結束代碼為 1。格式見 docs/play-records.md。
import fs from 'node:fs';
import path from 'node:path';
import * as E from '../src/engine/index.js';
import * as R from '../web/play-record-model.js';

const read = file => JSON.parse(fs.readFileSync(new URL('../web/' + file, import.meta.url), 'utf8'));
const args = process.argv.slice(2), usage = '用法：node tools/play-record.mjs <實打紀錄.json 或資料夾…>';
if (args.includes('--help') || args.includes('-h')) {
  console.log(usage);
  process.exit(0);
}
if (!args.length) {
  console.error(usage);
  process.exit(2);
}
// Windows 的命令列不會展開 *.json，所以可以直接給資料夾。
const files = args.flatMap(arg => fs.statSync(arg, { throwIfNoEntry: false })?.isDirectory() ?
  fs.readdirSync(arg).filter(name => name.endsWith('.json')).sort().map(name => path.join(arg, name)) : [arg]);
const game = read('data/game.json');
const idx = E.createIndex(game);
const fmt = n => Number.isInteger(n) ? n.toLocaleString('en-US') : n.toLocaleString('en-US', { maximumFractionDigits: 2 });

// 當時的預估與現在重算的結果逐項對照，引擎或主資料改過就會在這裡看到。
function drift(label, before, now) {
  const d = now - before;
  const pct = before ? Math.abs(d / before * 100) : 0;
  const text = Math.abs(d) < 1e-9 ? '相同' : '已變動 ' + (d > 0 ? '+' : '−') + fmt(Math.abs(d)) + (pct >= 0.01 ? '（' + pct.toFixed(2) + '%）' : '');
  console.log('  ' + label + '　' + fmt(before) + ' → ' + fmt(now) + '　' + text);
  return Math.abs(d) >= 1e-9;
}

function report(record) {
  const facts = R.recordFacts(idx, record);
  console.log(record.playedOn + '　' + facts.title + '　' + facts.stage);
  for (const line of facts.members) console.log('  ' + line);
  const { rawVersion } = record.data;
  console.log('資料版本 ' + rawVersion + (rawVersion === game.meta.rawVersion ? '（與目前相同）' : '，目前是 ' + game.meta.rawVersion) +
    '　帳號指紋 ' + record.accountFingerprint);

  const song = idx.songs.get(record.song.id), chart = song?.charts[record.song.difficulty];
  if (!chart?.file) throw new Error('目前的資料沒有這首歌的 ' + record.song.difficulty + ' 譜面');
  const pc = E.prepareChart(idx, read('data/' + chart.file));
  const assumed = record.settings.ranksAssumed, stored = record.predicted;
  const again = R.predictionOf(R.replayRecord(idx, record, pc));
  console.log('當時的預估 → 目前引擎重算（假設名次 ' + assumed.join('・') + '）');
  let changed = 0;
  for (const [label, key] of [['總分', 'total'], ['演出分', 'play'], ['激奏 BONUS', 'bonus'], ['綜合力', 'power']]) {
    changed += drift(label, stored[key], again[key]);
  }
  for (let i = 0; i < 3; i++) {
    changed += drift('第 ' + (i + 1) + ' 區區間分', stored.sectionScores[i], again.sectionScores[i]);
    changed += drift('第 ' + (i + 1) + ' 區挑戰成績', stored.points[i], again.points[i]);
  }
  console.log(changed ? '  → 有 ' + changed + ' 項和當時不同：引擎或主資料已更新，下面以目前的重算為準。' : '  → 與當時的預估完全相同。');

  const issues = R.validateActual(record);
  const ranks = record.actual.sections.map(s => s.rank);
  const ranked = ranks.every(r => Number.isInteger(r) && r >= 1 && r <= 5);
  // 名次是實打的結果，不是模型要猜的東西：有填就用實際名次重算，BONUS 才能直接比。
  const model = ranked ? R.predictionOf(R.replayRecord(idx, record, pc, ranks)) : again;
  console.log('實際 ÷ 模型（目前引擎，' + (ranked ? '實際名次 ' + ranks.join('・') : '缺名次，沿用假設名次') + '）');
  for (const line of R.comparisonLines(R.compareRecord(record, { predicted: model, ranks: ranked ? ranks : assumed }))) {
    console.log('  ' + line.label + '　' + line.text);
  }
  for (const w of model.warnings) console.log('  模型提醒：' + w);
  for (const p of issues) console.log('  ' + (p.level === 'error' ? '錯誤' : '提醒') + '：' + p.text);
  if (issues.some(p => p.level === 'error')) throw new Error('實打成績不完整或有誤，不能當驗證樣本');
}

let invalid = 0;
for (const file of files) {
  console.log('\n== ' + file);
  try {
    report(R.parseRecord(fs.readFileSync(file, 'utf8')));
  } catch (e) {
    invalid++;
    console.log('無效：' + (e.code === 'ENOENT' ? '找不到檔案' : e.message));
  }
}
console.log(files.length ? '\n' + files.length + ' 份紀錄' + (invalid ? '，' + invalid + ' 份無效' : '，全部可用') : '資料夾裡沒有 .json 檔');
process.exitCode = invalid ? 1 : 0;
