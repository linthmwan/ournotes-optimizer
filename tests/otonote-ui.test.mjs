import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildWebImport } from '../web/otonote-link.js';
import { buildOtoNote } from '../web/ui-otonote.js';

class Element {
  constructor(tag) { this.tag = tag; this.children = []; }
  setAttribute(key, value) { this[key] = key === 'hidden' ? true : value; }
  addEventListener(key, action) { this[key] = action; }
  append(node) { this.children.push(node); }
}
function dom(t) {
  globalThis.Node = Element;
  globalThis.document = { createElement: tag => new Element(tag), createTextNode: text => text };
  t.after(() => { delete globalThis.Node; delete globalThis.document; });
}

test('網頁版只開啟獨立 OtoNote 分頁及選取 JSON，不連接本機服務', t => {
  dom(t);
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail());
  const selected = [];
  const { button, banner } = buildWebImport(file => selected.push(file));
  assert.ok(banner.hidden);
  button.click();
  assert.equal(banner.hidden, false);
  const links = banner.children.filter(c => c.tag === 'a');
  assert.equal(links.length, 1);
  assert.equal(links[0].href, 'https://ournotes.stonebg.cn/global/zh-CN/my-growth/');
  assert.equal(links[0].target, '_blank');
  assert.match(links[0].rel, /noopener/);
  const file = banner.children.find(c => c.type === 'file');
  file.files = [];
  file.change();
  assert.equal(selected.length, 0);
  const backup = { name: 'otonote-personal-growth.json' };
  file.files = [backup];
  file.change();
  assert.deepEqual(selected, [backup]);
  assert.ok(banner.hidden);
  assert.equal(network.mock.callCount(), 0);
});

test('本機帳號更新只呼叫同源服務並讀回卡庫', async t => {
  dom(t);
  const urls = [];
  const state = { version: 1 };
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    urls.push(url);
    if (url === '/api/token') return Response.json({ token: 'local-test' });
    if (url === '/api/otonote/start?mode=account') {
      assert.equal(opts.method, 'POST');
      assert.equal(opts.headers['X-Upload-Token'], 'local-test');
      assert.equal(opts.body, undefined);
      return Response.json({ job: 1, stage: 'done', accountOnly: true });
    }
    assert.equal(url, 'presets/my-account.json');
    return Response.json({ state });
  });
  let result;
  const { button, banner } = buildOtoNote(data => { result = data; return { unchanged: true }; });
  assert.equal(urls.length, 0);
  button.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(urls, ['/api/token', '/api/otonote/start?mode=account', 'presets/my-account.json']);
  assert.deepEqual(result, { state, accountOnly: true });
  assert.equal(button.disabled, false);
  assert.match(banner.children[1].textContent, /養成數值與工作台相同/);
});

test('首次安裝顯示進度並允許取消', async t => {
  dom(t);
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === '/api/token') return Response.json({ token: 'local-test' });
    return Response.json({ job: 1, stage: url.endsWith('/cancel') ? 'cancelled' : 'installing' });
  });
  const { button, banner } = buildOtoNote(() => assert.fail());
  button.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(banner.children[1].textContent, /正在安裝並驗證/);
  assert.equal(button.disabled, true);
  const cancel = banner.children[2];
  assert.equal(cancel.hidden, false);
  await cancel.onclick();
  assert.equal(button.disabled, false);
  assert.ok(banner.hidden);
});

test('相容回傳完整總表的本機服務', async t => {
  dom(t);
  const account = { state: { version: 1 } };
  const songs = { songs: [1] }, events = { songs: [2] };
  const fixtures = {
    '/api/token': { token: 'local-test' }, '/api/otonote/start?mode=account': { job: 1, stage: 'done' },
    'presets/my-account.json': account, 'presets/song-table.json': songs, 'presets/event-table.json': events,
  };
  t.mock.method(globalThis, 'fetch', async url => Response.json(fixtures[url]));
  let result;
  const { button } = buildOtoNote(data => { result = data; });
  button.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(result, { state: account.state, songs, events });
});

// 網站發布版會把這兩處改成 false／null。合併 gh-pages 回 main 時若沒還原，本機登入會直接消失。
test('本機網址使用 OtoNote 本機登入，公開網址使用網頁匯入', async t => {
  t.after(() => { delete globalThis.location; });
  for (const [hostname, expected] of [['127.0.0.1', true], ['localhost', true], ['example.github.io', false]]) {
    globalThis.location = { hostname };
    assert.equal((await import('../web/otonote-link.js?host=' + hostname)).local, expected, hostname);
  }
  const app = fs.readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.match(app, /local \? import\('\.\/ui-otonote\.js(\?v=[\w-]+)?'\) : null/);
});

test('更新活動期間按登入，顯示伺服器的原因，不把上次結果當成這次', async t => {
  dom(t);
  for (const stage of ['done', 'idle']) {
    t.mock.method(globalThis, 'fetch', async url => {
      if (url === '/api/token') return Response.json({ token: 'local-test' });
      assert.equal(url, '/api/otonote/start?mode=account');
      return Response.json({ error: '活動資料正在更新，請稍後再試。', job: 'old', stage, accountOnly: true }, { status: 409 });
    });
    const { button, banner } = buildOtoNote(() => assert.fail('不能套用上次的帳號'));
    button.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(banner.children[1].textContent, '活動資料正在更新，請稍後再試。', stage);
    assert.equal(button.disabled, false);
  }
});

test('網頁匯入把進度和失敗原因留在橫幅，成功也有結果', async t => {
  dom(t);
  let task;
  const { button, banner } = buildWebImport(() => task.promise);
  const file = banner.children.find(c => c.type === 'file');
  const status = banner.children.find(c => c.role === 'status');
  const select = banner.children.find(c => c.tag === 'button');
  const pick = () => { task = Promise.withResolvers(); file.files = [{}]; file.change(); };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  button.click();

  pick();
  assert.match(status.textContent, /正在核對/);
  assert.equal(select.disabled, true);
  button.click(); // 等待時收起橫幅
  assert.ok(banner.hidden);
  task.resolve({ ok: false, message: '卡表還沒有團員卡 #9' });
  await settle();
  assert.equal(banner.hidden, false);
  assert.match(status.textContent, /匯入失敗：卡表還沒有團員卡 #9/);
  assert.equal(select.disabled, false);

  pick();
  task.reject(new SyntaxError('Unexpected token'));
  await settle();
  assert.match(status.textContent, /匯入失敗：請選擇有效的 JSON 檔/);

  pick();
  task.resolve({ ok: true });
  await settle();
  assert.match(status.textContent, /匯入完成/);
  assert.equal(banner.hidden, false);
});
