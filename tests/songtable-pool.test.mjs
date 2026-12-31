import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import * as E from '../src/engine/index.js';
import { buildSongTableData } from '../src/engine/songtable.js';
import { songPool, tableWorkerCount, PoolUnavailable } from '../web/songtable-pool.js';

const root = path.resolve(import.meta.dirname, '..');
const read = file => JSON.parse(fs.readFileSync(path.join(root, 'web', file), 'utf8'));
const game = read('data/game.json'), idx = E.createIndex(game), state = read('presets/my-account.json').state;
const songs = game.songs.filter(s => s.charts.expert?.file).slice(0, 6)
  .map(s => ({ song: idx.songs.get(s.id), pc: E.prepareChart(idx, read('data/' + s.charts.expert.file)) }));

/** 用真的執行緒跑瀏覽器的分工檔，只補上瀏覽器才有的 self。 */
function browserWorker(file = 'songtable-part-worker.js') {
  const w = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    globalThis.self = { postMessage: m => parentPort.postMessage(m) };
    const ready = import(workerData);
    parentPort.on('message', async data => { await ready; self.onmessage({ data }); });
  `, { eval: true, workerData: pathToFileURL(path.join(root, 'web', file)).href });
  const api = { postMessage: m => w.postMessage(m), terminate: () => { api.exited = w.terminate(); } };
  w.on('message', data => api.onmessage?.({ data }));
  w.on('error', e => api.onerror?.(e));
  return api;
}
const plain = ({ generatedAt, stats: { ms, ...stats }, ...table }) => ({ ...table, stats });

test('最多用一半的核心，上限 4 個，至少 1 個', () => {
  assert.deepEqual([undefined, 1, 2, 4, 6, 8, 12, 32].map(tableWorkerCount), [1, 1, 1, 2, 3, 4, 4, 4]);
});

test('多個執行緒算出的總表和逐首計算完全相同，進度不倒退', async t => {
  const workers = [];
  const pool = songPool(3, () => { const w = browserWorker(); workers.push(w); return w; }, { game, state }, songs);
  t.after(() => { pool.stop(); return Promise.all(workers.map(w => w.exited)); });
  const steps = [];
  const [parallel, serial] = await Promise.all([
    buildSongTableData(idx, state, songs, { runSongs: pool.run, onProgress: (done, total) => steps.push([done, total]) }),
    buildSongTableData(idx, state, songs),
  ]);
  assert.equal(workers.length, 3);
  assert.deepEqual(plain(parallel), plain(serial));
  assert.deepEqual(steps.slice(0, -1), Array.from({ length: songs.length * 3 }, (_, i) => [i + 1, songs.length * 3]));
});

test('總表執行緒：開不了分工時改用單一執行緒算完；計算本身出錯則照實回報', async t => {
  const small = { ...game, songs: game.songs.filter(s => s.charts.expert?.file).slice(0, 2) };
  const keep = { fetch: globalThis.fetch, Worker: globalThis.Worker, navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator') };
  let messages = [], reply = w => w.onerror({}), opened = 0, stopped = 0;
  globalThis.self = { postMessage: m => messages.push(m) };
  globalThis.fetch = async file => ({ ok: true, json: async () => read(file) });
  Object.defineProperty(globalThis, 'navigator', { value: { hardwareConcurrency: 8 }, configurable: true });
  globalThis.Worker = class {
    constructor() { opened++; }
    postMessage(m) { if (m.kind) queueMicrotask(() => reply(this)); }
    terminate() { stopped++; }
  };
  t.after(() => {
    delete globalThis.self;
    globalThis.fetch = keep.fetch;
    globalThis.Worker = keep.Worker;
    Object.defineProperty(globalThis, 'navigator', keep.navigator);
  });
  await import('../web/songtable-worker.js');
  await self.onmessage({ data: { game: small, state } });
  assert.equal(opened, 2);
  assert.ok(stopped >= 2);
  assert.deepEqual(plain(messages.at(-1).table).songs, plain(await buildSongTableData(E.createIndex(small), state, songs.slice(0, 2))).songs);
  messages = [];
  reply = w => w.onmessage({ data: { error: '資料有誤' } });
  await self.onmessage({ data: { game: small, state } });
  assert.equal(messages.at(-1).error, '資料有誤');
});

test('歌曲比執行緒少時不多開；完成順序不影響結果，任何一首失敗就回報', async () => {
  const fakes = [];
  const create = () => { const w = { sent: [], postMessage(m) { this.sent.push(m); }, terminate() { this.ended = true; } }; fakes.push(w); return w; };
  const pool = songPool(4, create, { game: 1, state: 2 }, songs.slice(0, 2));
  assert.equal(fakes.length, 2);
  const got = [];
  const first = pool.run('best', undefined, (j, v) => got.push([j, v]));
  fakes[1].onmessage({ data: { j: 1, value: 'b' } });
  fakes[0].onmessage({ data: { j: 0, value: 'a' } });
  await first;
  assert.deepEqual(got, [[1, 'b'], [0, 'a']]);
  assert.deepEqual(fakes[0].sent.map(m => m.songId), [undefined, songs[0].song.id]);
  const second = pool.run('best', undefined, () => {});
  fakes[0].onmessage({ data: { error: '算不出來' } });
  await assert.rejects(second, /算不出來/);
  const third = pool.run('best', undefined, () => {});
  fakes[1].onerror({});
  await assert.rejects(third, PoolUnavailable);
  pool.stop();
  assert.ok(fakes.every(w => w.ended));
});

test('第二個 Worker 建構時被擋，先關閉已開的 Worker 再逐首算完', async t => {
  const small = { ...game, songs: songs.slice(0, 2).map(s => s.song) };
  const messages = [];
  let opened = 0, stopped = 0;
  for (const [key, value] of Object.entries({
    self: { postMessage: m => messages.push(m) },
    navigator: { hardwareConcurrency: 8 },
    Worker: class {
      constructor() { if (++opened === 2) throw new DOMException('blocked', 'SecurityError'); }
      postMessage() {}
      terminate() { stopped++; }
    },
  })) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => before ? Object.defineProperty(globalThis, key, before) : delete globalThis[key]);
  }
  t.mock.method(globalThis, 'fetch', async file => Response.json(read(file)));
  await import('../web/songtable-worker.js?blocked');
  await self.onmessage({ data: { game: small, state } });
  assert.equal(opened, 2);
  assert.equal(stopped, 1);
  const serial = await buildSongTableData(E.createIndex(small), state, songs.slice(0, 2));
  assert.deepEqual(messages.at(-1).table.songs, serial.songs);
});
