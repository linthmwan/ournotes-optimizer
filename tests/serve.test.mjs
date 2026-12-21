// 本機伺服器 tools/serve.py：no-cache、只聽 127.0.0.1、Host／Origin／token 檢查、三重檔案類型檢查、大小與總量上限、檔名消毒、只寫不讀。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PY = ['python', 'py'].find((c) => spawnSync(c, ['--version']).status === 0);
const skip = PY ? false : '找不到 Python';
let proc;
let port;
let dir;

before(async () => {
  if (skip) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ournotes-import-'));
  proc = spawn(PY, [path.join(ROOT, 'tools/serve.py'), '--port', '0', '--import-dir', dir, '--max-file-mb', '0.01', '--max-total-mb', '0.025', '--quiet']);
  port = await new Promise((resolve, reject) => {
    let out = '';
    proc.stdout.on('data', (d) => { out += d; const m = out.match(/SERVING http:\/\/([\d.]+):(\d+)\//); if (m) resolve({ host: m[1], port: Number(m[2]) }); });
    proc.on('exit', (c) => reject(new Error('serve.py 結束：' + c)));
    setTimeout(() => reject(new Error('serve.py 沒有啟動')), 10000);
  });
});
after(() => { proc?.kill(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

function req(method, p, { headers = {}, body = null, host } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: port.port, method, path: p, headers: { Host: host ?? `127.0.0.1:${port.port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const t = Buffer.concat(chunks).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch { /* 不是 JSON */ } resolve({ status: res.statusCode, headers: res.headers, text: t, json: j }); });
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}
const origin = () => `http://127.0.0.1:${port.port}`;
const token = async () => (await req('GET', '/api/token')).json.token;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 2)]);
const up = async (name, body, type, extra = {}) => req('POST', '/api/upload', { headers: { Origin: origin(), 'X-Upload-Token': await token(), 'X-Filename': encodeURIComponent(name), 'Content-Type': type, 'Content-Length': body.length, ...extra }, body });
const files = () => fs.readdirSync(dir, { recursive: true }).filter((f) => !fs.statSync(path.join(dir, f)).isDirectory()).map(String);

test('只聽 127.0.0.1；靜態檔不快取；Host 不對一律拒絕（防 DNS rebinding）', { skip }, async () => {
  assert.equal(port.host, '127.0.0.1');
  const r = await req('GET', '/web/index.html');
  assert.equal(r.status, 200);
  assert.equal(r.headers['cache-control'], 'no-cache');
  assert.equal((await req('GET', '/web/index.html', { host: 'evil.example:80' })).status, 403);
  assert.equal((await req('GET', '/api/token', { host: `attacker.test:${port.port}` })).status, 403);
  assert.equal((await req('GET', '/web/index.html', { host: `localhost:${port.port}` })).status, 200);
});

test('上傳要 Origin＝本站與正確 token；不回應 CORS 預檢', { skip }, async () => {
  const t = await token();
  assert.ok(t && t.length >= 32);
  const base = { 'X-Filename': 'a.png', 'Content-Type': 'image/png', 'Content-Length': PNG.length };
  assert.equal((await req('POST', '/api/upload', { headers: { ...base, 'X-Upload-Token': t }, body: PNG })).status, 403, '沒有 Origin');
  assert.equal((await req('POST', '/api/upload', { headers: { ...base, Origin: 'https://evil.example', 'X-Upload-Token': t }, body: PNG })).status, 403, '別的 Origin');
  assert.equal((await req('POST', '/api/upload', { headers: { ...base, Origin: origin(), 'X-Upload-Token': 'wrong' }, body: PNG })).status, 403, 'token 不對');
  assert.equal((await req('GET', '/api/token', { headers: { Origin: 'https://evil.example' } })).status, 403);
  const pre = await req('OPTIONS', '/api/upload', { headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
  assert.equal(pre.status, 405);
  assert.equal(pre.headers['access-control-allow-origin'], undefined);
  assert.deepEqual(files(), []);
});

test('檔案類型：副檔名、Content-Type、檔頭三者都要對', { skip }, async () => {
  assert.equal((await up('shot.png', PNG, 'image/png')).status, 200);
  assert.equal((await up('shot.jpg', JPG, 'image/jpeg')).status, 200);
  assert.equal((await up('fake.png', JPG, 'image/png')).status, 415, '檔頭不符');
  assert.equal((await up('shot.png', PNG, 'image/jpeg')).status, 415, 'Content-Type 不符');
  assert.equal((await up('run.exe', PNG, 'application/octet-stream')).status, 415, '副檔名不允許');
  assert.equal((await up('page.html', Buffer.from('<script>'), 'text/html')).status, 415);
  assert.equal((await up('noext', PNG, 'image/png')).status, 400);
  assert.equal(files().length, 2);
  assert.ok(!files().some((f) => f.includes('.part-')), '失敗時不留暫存檔');
});

test('檔名消毒：去掉路徑與危險字元、不覆蓋、寫在 import 資料夾裡', { skip }, async () => {
  const r = await up('..\\..\\..\\windows/evil<>:"|?*name.PNG', PNG, 'image/png');
  assert.equal(r.status, 200);
  const r2 = await up('..\\..\\..\\windows/evil<>:"|?*name.PNG', PNG, 'image/png');
  assert.equal(r2.status, 200);
  const saved = files();
  const evil = saved.filter((f) => f.includes('evil'));
  assert.equal(evil.length, 2, '同名不覆蓋');
  for (const f of evil) {
    assert.match(path.basename(f), /^\d{6}_evil_+name(-\d+)?\.png$/);
    assert.ok(path.resolve(dir, f).startsWith(path.resolve(dir)));
  }
  assert.ok(!fs.existsSync(path.join(ROOT, 'windows')));
});

test('大小上限與 import/ 總量上限', { skip }, async () => {
  const big = Buffer.concat([PNG, Buffer.alloc(11 * 1024, 3)]); // 單檔上限 10 KB
  assert.equal((await up('big.png', big, 'image/png')).status, 413);
  // 總量上限 25 KB：塞到超過為止
  const mid = Buffer.concat([PNG, Buffer.alloc(9 * 1024, 4)]);
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await up(`m${i}.png`, mid, 'image/png')).status);
  assert.ok(codes.includes(507), JSON.stringify(codes));
  const total = files().reduce((s, f) => s + fs.statSync(path.join(dir, f)).size, 0);
  assert.ok(total <= 0.025 * 1024 * 1024);
});

test('只寫不讀：不能從伺服器讀取或列出 import/', { skip }, async () => {
  assert.equal((await req('GET', '/import/')).status, 404);
  assert.equal((await req('GET', '/import/x.png')).status, 404);
  assert.equal((await req('GET', '/IMPORT/')).status, 404);
  assert.equal((await req('PUT', '/import/x.png')).status, 405);
  assert.equal((await req('DELETE', '/web/index.html')).status, 405);
  assert.equal((await req('POST', '/web/index.html', { headers: { Origin: origin() } })).status, 404);
});

test('OtoNote 只允許本機工作台帶 token 操作，不接受跨站請求或帳密內容', { skip }, async () => {
  const base = '/api/otonote';
  assert.equal((await req('GET', base)).json.stage, 'idle');
  assert.equal((await req('GET', '/web/index.html')).headers['x-frame-options'], 'DENY');
  assert.equal((await req('GET', '/web/otonote-bridge.html')).status, 404);
  const headers = { Origin: origin(), 'X-Upload-Token': await token() };
  for (const action of ['/start', '/start?mode=account', '/cancel']) {
    const post = options => req('POST', base + action, options);
    assert.equal((await post({ headers: { Origin: origin() } })).status, 403);
    assert.equal((await post({ headers: { ...headers, Origin: 'https://linthmwan.github.io' } })).status, 403);
    assert.equal((await post({ headers: { ...headers, 'Content-Length': 2 }, body: '{}' })).status, 400);
  }
  assert.equal((await req('POST', base + '/cancel', { headers })).status, 409);
  assert.equal((await req('GET', base)).json.stage, 'idle');
});
