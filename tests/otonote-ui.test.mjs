import { test } from 'node:test';
import assert from 'node:assert/strict';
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
