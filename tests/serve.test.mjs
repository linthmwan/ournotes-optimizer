// 本機伺服器 tools/serve.py：no-cache、只聽 127.0.0.1、Host／Origin／token 檢查、三重檔案類型檢查、大小與總量上限、檔名消毒、只寫不讀（靜態檔白名單）。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Mac／Linux 通常只有 python3；Windows 是 python 或 py。
const PY = ['python3', 'python', 'py'].find((c) => spawnSync(c, ['--version']).status === 0);
const skip = PY ? false : '找不到 Python';
// CI 上找不到 Python 等於整個檔沒測，要失敗而不是安靜跳過；本機沒裝 Python 的人仍可跑其他測試。
if (skip && process.env.CI) test('CI 必須有 Python', () => assert.fail('找不到 python3／python／py，tools/serve.py 的測試全部沒跑'));
const procs = [];
let port; // 真正的專案根目錄：一般功能與公開的靜態檔
let fake; // 假專案根目錄的伺服器：繞道與本機卡庫只打這一台，測試不讀真正的 import/
let dir;
let fakeRoot;
const PRESET_NAMES = ['my-account', 'song-table', 'event-table'];

function start(script, args) {
  // -B：不在 tools/ 留下 __pycache__
  const proc = spawn(PY, ['-B', script, '--port', '0', '--quiet', ...args]);
  procs.push(proc);
  let timer;
  return new Promise((resolve, reject) => {
    let out = '';
    proc.stdout.on('data', (d) => { out += d; const m = out.match(/SERVING http:\/\/([\d.]+):(\d+)\//); if (m) resolve({ host: m[1], port: Number(m[2]) }); });
    proc.on('exit', (c) => reject(new Error('serve.py 結束：' + c)));
    timer = setTimeout(() => reject(new Error('serve.py 沒有啟動')), 10000);
  }).finally(() => clearTimeout(timer)); // 不清掉的話，測試跑完還要空等 10 秒
}
const put = (rel, text) => { const f = path.join(fakeRoot, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };

before(async () => {
  if (skip) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ournotes-import-'));
  port = await start(path.join(ROOT, 'tools/serve.py'), ['--import-dir', dir, '--max-file-mb', '0.01', '--max-total-mb', '0.025']);
  // serve.py 以自己的位置決定專案根目錄，所以把它複製到暫存資料夾就得到一個全是假資料的專案。
  fakeRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ournotes-root-')));
  fs.mkdirSync(path.join(fakeRoot, 'tools'));
  for (const f of fs.readdirSync(path.join(ROOT, 'tools')).filter((n) => n.endsWith('.py'))) fs.copyFileSync(path.join(ROOT, 'tools', f), path.join(fakeRoot, 'tools', f));
  put('index.html', 'ROOT-INDEX');
  put('web/index.html', 'WEB-INDEX');
  put('web/app.js', 'WEB-APP');
  put('web/data/game.json', '{}');
  put('src/engine/index.js', 'SRC-ENGINE');
  for (const name of PRESET_NAMES) put(`web/presets/${name}.json`, `EXAMPLE-${name}`);
  put('import/x.txt', 'SECRET-IMPORT');
  put('import/local-presets/my-account.json', 'SECRET-PERSONAL-my-account');
  put('import/local-presets/other.json', 'SECRET-OTHER');
  put('.git/config', 'SECRET-GIT');
  put('validation/v.json', 'SECRET-VALIDATION');
  fake = await start(path.join(fakeRoot, 'tools/serve.py'), []);
});
after(() => { for (const p of procs) p.kill(); for (const d of [dir, fakeRoot]) if (d) fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }); });

function req(method, p, { headers = {}, body = null, host, to = port } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: to.port, method, path: p, headers: { Host: host ?? `127.0.0.1:${to.port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const t = Buffer.concat(chunks).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch { /* 不是 JSON */ } resolve({ status: res.statusCode, headers: res.headers, text: t, json: j }); });
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}
// 不經 Node 的 HTTP 用戶端：路徑原樣送出，也看得到 HEAD 回應後面有沒有多送內容、連線有沒有被直接切斷。預設打假專案。
function raw(method, p, to = fake) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const s = net.connect(to.port, '127.0.0.1', () => s.write(`${method} ${p} HTTP/1.1\r\nHost: 127.0.0.1:${to.port}\r\nConnection: close\r\n\r\n`));
    s.setTimeout(5000, () => s.destroy(new Error(`${method} ${p} 逾時`)));
    s.on('data', (c) => chunks.push(c));
    s.on('error', reject);
    s.on('close', () => {
      const all = Buffer.concat(chunks);
      const cut = all.indexOf('\r\n\r\n');
      const head = all.subarray(0, cut < 0 ? all.length : cut).toString('latin1');
      resolve({ status: Number(head.match(/^HTTP\/1\.[01] (\d{3})/)?.[1] ?? 0), head, body: cut < 0 ? '' : all.subarray(cut + 4).toString('utf8') });
    });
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
  // HEAD 與 GET 走同一個判斷；被擋下的 HEAD 不能帶內容（Node 的用戶端會間歇報 HPE_CLOSED_CONNECTION）
  for (const u of ['/import/', '/import/x.png', '/.git/config', '/tools/serve.py', '/README.md']) {
    assert.equal((await req('GET', u)).status, 404, u);
    assert.equal((await req('HEAD', u)).status, 404, u);
    const head = await raw('HEAD', u, port);
    assert.equal(head.status, 404, u);
    assert.equal(head.body, '', u);
  }
});

test('白名單：工作台實際載入的檔案照常提供，GET 與 HEAD 一致', { skip }, async () => {
  for (const u of ['/', '/index.html', '/web/', '/web/?load=my-account', '/web/index.html', '/web/app.js', '/web/app.js?v=1', '/web/style.css', '/src/engine/index.js', '/web/data/game.json']) {
    for (const m of ['GET', 'HEAD']) assert.equal((await req(m, u)).status, 200, `${m} ${u}`);
  }
  const dir301 = await req('GET', '/web'); // 少了結尾的 / 要轉址，否則頁面裡的相對路徑會錯
  assert.equal(dir301.status, 301);
  assert.equal(dir301.headers.location, '/web/');
  assert.equal((await req('GET', '/web/app.js/')).status, 404);
});

// 以下只打假專案根目錄（fake）：目標檔都是這個測試自己寫的假資料。
test('繞道寫法讀不到 import/ 與 .git/：GET、HEAD 都是 404', { skip }, async () => {
  // 舊的檢查只看網址字串的第一段，這些寫法在解開 %xx 與 ../ 之後都指向受保護的資料夾。
  const detours = (t) => [`/${t}`, `//${t}`, `/./${t}`, `/.//${t}`, `/./${t.toUpperCase()}`, `/%2e/${t}`, `/.%2f${t}`, `/../${t}`, `/%2e%2e/${t}`, `/web/../${t}`, `/web/..%2f${t}`,
    `/web/%2e%2e/${t}`, `/web/%2E%2E/${t}`, `/web%2f..%2f${t}`, `/web/presets/../../${t}`, `/src/../${t}`, `/nope/../${t}`, `/index.html/../${t}`];
  for (const t of ['import/x.txt', 'import/', 'import/local-presets/my-account.json', 'import/local-presets/other.json', '.git/config', '.git/']) {
    assert.ok(fs.existsSync(path.join(fakeRoot, t)), t + ' 要真的存在：404 才代表被擋下');
    for (const u of detours(t)) {
      for (const m of ['GET', 'HEAD']) {
        const r = await raw(m, u);
        assert.equal(r.status, 404, `${m} ${u}`);
        assert.doesNotMatch(r.body, /SECRET|Directory listing/, `${m} ${u}`);
        if (m === 'HEAD') assert.equal(r.body, '', `HEAD ${u} 不能帶內容`);
      }
      assert.equal((await req('HEAD', u, { to: fake })).status, 404, `HEAD ${u}（Node 用戶端）`);
    }
  }
});

test('本機卡庫只能經三個固定網址讀到：有個人檔就用個人檔，沒有就用範例', { skip }, async () => {
  const get = async (u) => { const r = await raw('GET', u); return [r.status, r.body]; };
  assert.deepEqual(await get('/web/presets/my-account.json'), [200, 'SECRET-PERSONAL-my-account']);
  for (const name of PRESET_NAMES.slice(1)) {
    const u = `/web/presets/${name}.json`;
    assert.deepEqual(await get(u), [200, `EXAMPLE-${name}`]);
    put(`import/local-presets/${name}.json`, `SECRET-PERSONAL-${name}`);
    assert.deepEqual(await get(u + '?v=1'), [200, `SECRET-PERSONAL-${name}`]);
  }
  for (const name of PRESET_NAMES) {
    const head = await req('HEAD', `/web/presets/${name}.json`, { to: fake });
    assert.equal(head.status, 200, name);
    assert.equal(Number(head.headers['content-length']), `SECRET-PERSONAL-${name}`.length, name);
  }
  // 網址差一個字就不是例外：最多讀到 web/presets/ 裡公開的範例
  assert.deepEqual(await get('/web/./presets/my-account.json'), [200, 'EXAMPLE-my-account']);
  assert.deepEqual(await get('/web/presets/%6dy-account.json'), [200, 'EXAMPLE-my-account']);
  assert.equal((await get('/web/presets/other.json'))[0], 404);
});

test('不列目錄；白名單以外或無法開啟的路徑回 404，連線不會被切斷', { skip }, async () => {
  assert.equal((await raw('GET', '/')).body, 'ROOT-INDEX');
  assert.equal((await raw('GET', '/web/')).body, 'WEB-INDEX'); // 有 index.html 的資料夾照常
  assert.equal((await raw('GET', '/src/engine/index.js')).body, 'SRC-ENGINE');
  const blocked = ['/web/presets/', '/web/data/', '/src/', '/src/engine/', '/tools/', '/tools', '/tools/serve.py', '/validation/', '/validation/v.json', '/WEB/index.html',
    '/a%00b', '/web/a%00b']; // 最後兩個：空字元原本會讓連線直接中斷
  for (const u of blocked) {
    for (const m of ['GET', 'HEAD']) {
      const r = await raw(m, u);
      assert.equal(r.status, 404, `${m} ${u}`);
      assert.match(r.head, /Content-Type: application\/json/i, `${m} ${u}`);
      assert.equal(r.body, m === 'HEAD' ? '' : '{"error": "找不到"}', `${m} ${u}`);
    }
  }
  // 無法編碼成檔名的字元（落單的 surrogate）：Mac／Linux 原本也會斷線。Windows 的檔名容得下它，所以只要求 404，不限定是哪一種 404。
  for (const m of ['GET', 'HEAD']) assert.equal((await raw(m, '/web/%ED%A0%80')).status, 404, m);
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

test('更新活動僅接受同源、有 token 且不帶帳號的 POST', {skip}, async () => {
  const url = '/api/catalog/update';
  const token = (await req('GET','/api/token',{to:fake})).json.token;
  const headers = { Origin: 'http://127.0.0.1:' + fake.port, 'X-Upload-Token': token };
  const post = (h, body) => req('POST', url, {to:fake, headers:h, body});
  put('tools/update-catalog.mjs', 'console.log(JSON.stringify({updated:false,version:"original"}))');
  assert.equal((await post({Origin: headers.Origin})).status, 403);
  assert.equal((await post({...headers, Origin:'https://example.invalid'})).status, 403);
  assert.equal((await post(headers, '{}')).status, 400);
  assert.deepEqual((await post(headers)).json, {updated:false, version:'original'});
  put('tools/update-catalog.mjs', 'console.log(JSON.stringify({error:"offline"})); process.exitCode=1');
  assert.equal((await post(headers)).status, 502);
});
