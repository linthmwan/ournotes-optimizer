// 全曲目總表的資料／查詢模組（web/songtable-model.js，不碰 DOM）與產生的資料檔是否一致。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../src/engine/index.js';
import * as M from '../web/songtable-model.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const game = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/game.json'), 'utf8'));
const idx = E.createIndex(game);
const preset = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/presets/my-account.json'), 'utf8'));
const fakeFetch = async (url) => {
  const p = path.join(ROOT, 'web', url);
  return fs.existsSync(p) ? { ok: true, json: async () => JSON.parse(fs.readFileSync(p, 'utf8')) } : { ok: false };
};

test('總表：讀得到、與目前的預設帳號一致（不過期）；改一個等級就判定過期', async () => {
  const t = await M.fetchSongTable(fakeFetch);
  assert.equal(M.isStale(t, preset.state), false, '總表過期：請重跑 node tools/build-song-table.mjs');
  const changed = structuredClone(preset.state);
  changed.snaps[Object.keys(changed.snaps)[0]].level -= 1;
  assert.equal(M.isStale(t, changed), true);
  await assert.rejects(M.fetchSongTable(fakeFetch, 'presets/nope.json'));
});

test('總表查詢：搜尋、樂團篩選、排序、存隊欄位', async () => {
  const t = await M.fetchSongTable(fakeFetch);
  const all = M.querySongs(t);
  assert.equal(all.length, t.songs.length);
  assert.ok(all.every((r, i) => i === 0 || all[i - 1].mean >= r.mean), '預設依預估分數由高到低');
  const asc = M.querySongs(t, { sort: 'mean-asc' });
  assert.ok(asc.every((r, i) => i === 0 || asc[i - 1].mean <= r.mean));
  const kk = M.querySongs(t, { q: 'KILL' });
  assert.ok(kk.some(r => r.title === 'KiLLKiSS'));
  for (const term of ['黑色生日','黒のバースデイ','Black Birthday']) {
    assert.deepEqual(M.querySongs(t,{q:term}).map(r=>r.title).sort(),['黒のバースデイ','黒のバースデイ(MyGO!!!!! ver.)']);
  }
  assert.equal(M.querySongs(t,{q:'新人類會夢見'})[0].title,'新人類は仮想世界の夢を見るか？');
  const ave = M.querySongs(t, { band: '2' });
  assert.ok(ave.length > 0 && ave.every((r) => r.bandIds.includes(2)));
  assert.equal(M.querySongs(t, { band: 2, q: '迷星叫' }).length, 0);
  // 存隊：每首都有、編號在 1..k、損失與 k 隊分析一致
  for (const o of M.kOptions(t)) {
    const rows = M.querySongs(t, { k: o.k });
    assert.ok(rows.every((r) => r.saved && r.saved.n >= 1 && r.saved.n <= o.k));
    const maxLoss = Math.max(...rows.map((r) => r.saved.lossPct));
    assert.ok(Math.abs(maxLoss - o.maxLossPct) < 0.011, `k=${o.k}`);
    assert.equal(M.savedSelection(t, o.k).teams.reduce((s, x) => s + x.songs, 0), t.songs.length);
  }
  assert.ok(M.kOptions(t).some((o) => o.isRecommended));
});

test('總表的每一列：隊伍用引擎重算，綜合力與預估平均和資料檔相同（抽 10 首）', async () => {
  const t = await M.fetchSongTable(fakeFetch);
  const rows = M.querySongs(t, { sort: 'title' });
  for (const r of rows.filter((_, i) => i % 10 === 0)) {
    const pc = E.prepareChart(idx, JSON.parse(fs.readFileSync(path.join(ROOT, `web/data/charts/${r.id}/expert.json`), 'utf8')));
    const ev = E.evaluateTeam(idx, preset.state, r.team, idx.songs.get(r.id), pc, { orderRange: true });
    assert.equal(ev.power.total, r.power, r.title);
    assert.equal(ev.score.total, r.mean, r.title);
    assert.deepEqual([ev.score.range.min, ev.score.range.max], [r.min, r.max], r.title);
    const members = M.describeTeam(idx, r.team);
    assert.equal(members.length, 5);
    assert.equal(members.filter((m) => m.isLeader).length, 1);
  }
});

test('存隊數：第一次匯入還沒選過 k 時用建議值，不會是 null；選過的有效值保留', () => {
  const table = { saved: { strict: [{}, {}, {}, {}], recommendedK: 3 } };
  assert.equal(M.validK(table, null), 3);
  assert.equal(M.validK(table, undefined), 3);
  assert.equal(M.validK(table, 2), 2);
  assert.equal(M.validK(table, 9), 3);
});
