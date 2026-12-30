// 長押中間 COMBO 判定的產生規則（tools/combo-ticks.mjs、D19）：每張譜面的判定數逐張＝master fullComboCount。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateComboTicks } from '../tools/combo-ticks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, 'data/raw');
// 原始檔移出 Git 後可能留下空資料夾，要確認真的有檔案才跑。
const NEEDED = ['master/MasterLiveMusicScore.json', 'chartdb/unpacked/charts/100074/easy.json'];
const version = fs.existsSync(RAW) ? fs.readdirSync(RAW).filter((d) => NEEDED.every((f) => fs.existsSync(path.join(RAW, d, f)))).sort().pop() : null;

test('產生規則：chartdb 原始譜面＋自己產生的 COMBO 判定＝master fullComboCount', { skip: version ? false : '沒有 data/raw 的 chartdb 原始檔' }, () => {
  const base = path.join(RAW, version);
  const fc = new Map(JSON.parse(fs.readFileSync(path.join(base, 'master/MasterLiveMusicScore.json'), 'utf8'))._allData.map((r) => [r._id, r._fullComboCount]));
  const bad = [];
  let n = 0;
  for (const dir of fs.readdirSync(path.join(base, 'chartdb/unpacked/charts'))) for (const d of ['easy', 'normal', 'hard', 'expert']) {
    const f = path.join(base, 'chartdb/unpacked/charts', dir, `${d}.json`);
    if (!fs.existsSync(f)) continue;
    const c = JSON.parse(fs.readFileSync(f, 'utf8'));
    const total = c.metadata.validation.authoredJudgedCount + generateComboTicks(c).times.length;
    if (total !== fc.get(c.identity.scoreId)) bad.push(`${dir}:${d} ${total}≠${fc.get(c.identity.scoreId)}`);
    n++;
  }
  assert.ok(n >= 400, `只找到 ${n} 張譜面`);
  assert.deepEqual(bad, []);
});

test('Pretender EASY：兩條平行長押最後一個 tick 剛好在終點前 1/4 拍，遊戲略過（174＝master；chartdb 舊規則 176）', { skip: version ? false : '沒有 data/raw' }, () => {
  const base = path.join(RAW, version);
  const c = JSON.parse(fs.readFileSync(path.join(base, 'chartdb/unpacked/charts/100074/easy.json'), 'utf8'));
  assert.equal(c.metadata.validation.authoredJudgedCount + generateComboTicks(c).times.length, 174);
  assert.equal(c.metadata.validation.calculatedComboCount, 176);
});
