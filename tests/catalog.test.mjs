import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { convertChart } from '../src/catalog/chart.js';
import { fetchHaneoka } from '../src/catalog/haneoka.js';
import { publishCatalog } from '../tools/update-catalog.mjs';
import { chartData } from '../web/chart-data.js';
import { upToDateText } from '../web/catalog.js';

const score = {
  events: { bpm:[{bpm:120,t:0}], skill:[0,480,960,1440,1920], fever:[[0,480],[960,1440],[1920,2400]] },
  notes: [{t:480,pos:1},{t:960,pos:2},{t:2400,pos:1}],
};
const chart = () => convertChart({score}, 100001, 'expert', 3);

test('靜態版轉檔使用同份內嵌譜面，時間軸或判定數不符時停止', async () => {
  const c = chart();
  assert.deepEqual(c.groups, [[500,1,1],[1000,1,1],[2500,1,1]]);
  assert.deepEqual(c.skillTimesMs, [0,500,1000,1500,2000]);
  assert.deepEqual(c.feverMs, [[0,500],[1000,1500],[2000,2500]]);
  assert.equal(await chartData({ inline:c }), c);
  assert.throws(() => convertChart({score},1,'hard',2), /判定數不符/);
  const bad = structuredClone(score);
  bad.events.fever[1].reverse();
  assert.throws(() => convertChart({score:bad},1,'hard',3), /時間軸/);
});

test('沒有新資料時，下一期已在手上就報開始時間，不說尚未公布', () => {
  const event = (id, startAt, endAt) => ({ id, name:'第' + id + '期', startAt, endAt });
  const game = { events:[event(1,'2026/12/19 14:00:00','2026/12/28 13:59:59'), event(2,'2026/12/29 14:00:00','2027/01/07 13:59:59')] };
  const at = text => Date.parse(text + '+08:00');
  assert.equal(upToDateText(game, at('2026-12-27T12:00:00')), '已是最新資料。');
  assert.equal(upToDateText(game, at('2026-12-28T18:00:00')), '已是最新資料。下一期〈第2期〉12/29 14:00 開始。');
  assert.match(upToDateText(game, at('2027-01-08T12:00:00')), /尚未公布下一期/);
});

test('缺一筆卡或中途斷線就拒絕整批資料', async () => {
  const entries = { 93:{}, 94:{} };
  await assert.rejects(fetchHaneoka(async url=>url.includes('?') ? {items:{93:{}}} : {entries}), /94/);
  await assert.rejects(fetchHaneoka(async url=>{
    if (url.includes('?')) throw Error('offline');
    return {entries};
  }), /offline/);
});

test('本機版先備份再切換版本，失敗時前一版的譜面仍可使用', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const dir = path.join(root,'web/data');
  fs.mkdirSync(dir,{recursive:true});
  const file = path.join(dir,'game.json'), song = path.join(dir,'charts/100001/expert.json');
  const update = () => ({game:{songs:[{id:100001,charts:{expert:{inline:chart()}}}]},charts:[chart()]});
  fs.writeFileSync(file,'old');
  publishCatalog(root,update());
  const stage = fs.readdirSync(path.join(root,'import'))[0];
  assert.equal(fs.readFileSync(path.join(root,'import',stage,'previous/game.json'),'utf8'),'old');
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).songs[0].charts.expert,{});
  assert.deepEqual(JSON.parse(fs.readFileSync(song)),chart());
  // 讓最後一步失敗以測試已替換的譜面能否還原。
  fs.writeFileSync(song,'previous');
  fs.unlinkSync(file);
  fs.mkdirSync(file);
  assert.throws(()=>publishCatalog(root, update()));
  assert.equal(fs.readFileSync(song,'utf8'),'previous');
});
