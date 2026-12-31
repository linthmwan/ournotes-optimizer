// 走實際 boot、帳號抽屜、更新活動和 pagehide，使用合成卡庫與記憶體儲存。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { emptyState } from '../src/engine/index.js';

const read = file => JSON.parse(readFileSync(new URL('../web/' + file, import.meta.url)));
const game = read('data/game.json');
game.songs = [game.songs.find(s => s.charts.expert?.file)];
const cards = [...new Map(game.cards.map(c => [c.characterId, c.id])).values()];
const BUNDLE = 'ournotes-optimizer:bundle', HISTORY = 'ournotes-optimizer:account-backups';
function account(offset) {
  const state = emptyState();
  state.defaults = { cardsOwned: false, snapsOwned: false };
  const slots = cards.slice(offset, offset + 5).map((cardId, i) => {
    const snapId = game.snaps[offset + i].id;
    state.cards[cardId] = state.snaps[snapId] = { owned: true };
    return { cardId, snapId };
  });
  return { state, team: { slots, leaderSlot: 2 },
    options: { lockCards: [slots[0].cardId], lockSnaps: [slots[0].snapId] } };
}
const old = account(0), next = account(5);

class Element {
  children = []; dataset = {}; style = {}; classList = { toggle() {} };
  constructor(tag) { this.tag = tag; }
  setAttribute(k, v) { if (k !== 'style') this[k] = k === 'hidden' ? true : v; }
  getAttribute(k) { return this[k]; }
  addEventListener(k, fn) { this[k] = fn; }
  append(...nodes) { this.children.push(...nodes); }
  prepend(...nodes) { this.children.unshift(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  getClientRects() { return []; }
  contains() { return false; }
  closest() { return { open: false }; }
  focus() {}
}

async function workbench(t, { load = false, initial = old, history = [], blockWorker = false } = {}) {
  const data = new Map([[BUNDLE, JSON.stringify(initial)], [HISTORY, JSON.stringify(history)]]);
  const events = {}, buttons = [], navigations = [];
  let tableReady;
  const table = new Promise(resolve => { tableReady = resolve; });
  const element = tag => {
    const node = new Element(tag);
    if (tag === 'button') buttons.push(node);
    return node;
  };
  const location = new URL('http://127.0.0.1:8000/web/' + (load ? '?load=my-account' : ''));
  location.replace = url => navigations.push(url);
  const globals = {
    Node: Element, location, window: { addEventListener() {}, history: { replaceState() {} } },
    document: { body: element('body'), getElementById: element, createElement: element, createTextNode: s => s,
      createElementNS: (_, tag) => element(tag), addEventListener() {}, querySelector: () => null },
    localStorage: { getItem: k => data.get(k) ?? null, setItem(k, v) {
      data.set(k, v);
      if (k === 'ournotes-optimizer:songtable') tableReady(JSON.parse(v));
    } },
    addEventListener: (k, fn) => { events[k] = fn; }, matchMedia: () => ({ matches: false, addEventListener() {} }),
    requestAnimationFrame: fn => fn(),
    Worker: class {
      constructor() { if (blockWorker) throw new DOMException('blocked', 'SecurityError'); }
      postMessage() {}
      terminate() {}
    },
    fetch: async path => {
      if (path === 'data/game.json') return Response.json(game);
      if (path === 'presets/my-account.json') return Response.json(next);
      if (path === '/api/token') return Response.json({ token: 'test' });
      if (path === '/api/catalog/update') return Response.json({ updated: true });
      if (path.startsWith('presets/')) return new Response(null, { status: 404 });
      return Response.json(read(path));
    },
  };
  for (const [k, v] of Object.entries(globals)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, k, { value: v, configurable: true });
    t.after(() => before ? Object.defineProperty(globalThis, k, before) : delete globalThis[k]);
  }
  // 下一幀直接執行，延遲儲存則由測試主動觸發 pagehide。
  t.mock.method(globalThis, 'setInterval', () => 0);
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { if (!ms) queueMicrotask(fn); return 0; });
  const { boot } = await import('../web/app.js?test=' + encodeURIComponent(t.name));
  await boot();
  await new Promise(resolve => setImmediate(resolve));
  const click = text => {
    const button = buttons.findLast(b => b.children.includes(text) || b.textContent === text);
    assert.ok(button, text);
    return button.click();
  };
  return { data, events, click, navigations, table, saved() { events.pagehide(); return JSON.parse(data.get(BUNDLE)); } };
}

test('啟動時載入新帳號，首次儲存與推薦隊伍都不沿用未持有的卡或快照', async t => {
  const tab = await workbench(t, { load: true });
  const first = JSON.parse(tab.data.get(BUNDLE));
  assert.deepEqual(first.state, next.state);
  assert.deepEqual(first.options.lockCards, []);
  assert.deepEqual(first.options.lockSnaps, []);
  assert.ok(first.team.slots.every(s => s.cardId == null && s.snapId == null));
  const saved = tab.saved();
  for (const { cardId, snapId } of saved.team.slots) {
    assert.ok(next.state.cards[cardId]?.owned);
    assert.ok(next.state.snaps[snapId]?.owned);
  }
});

test('換帳號後復原會取回原本的隊伍及兩種鎖定', async t => {
  const tab = await workbench(t);
  tab.click('帳號資料');
  await tab.click('載入我的帳號');
  assert.deepEqual(tab.saved().options.lockCards, []);
  await tab.click('復原到改動之前');
  const saved = tab.saved();
  assert.deepEqual(saved.state, old.state);
  assert.deepEqual(saved.team, old.team);
  assert.deepEqual(saved.options.lockCards, old.options.lockCards);
  assert.deepEqual(saved.options.lockSnaps, old.options.lockSnaps);
  assert.deepEqual(JSON.parse(tab.data.get(HISTORY)), []);
});

test('復原舊版備份沒有鎖定資料時，不繼承目前的鎖定', async t => {
  const tab = await workbench(t, { history: [{ label: '舊版', state: old.state, team: old.team }] });
  tab.click('帳號資料');
  await tab.click('復原到改動之前');
  const saved = tab.saved();
  assert.deepEqual(saved.options.lockCards, []);
  assert.deepEqual(saved.options.lockSnaps, []);
});

test('另一分頁先寫入復原紀錄、尚未寫入帳號時，也不能覆蓋', async t => {
  const tab = await workbench(t);
  const newer = JSON.stringify([{ label: '其他分頁', ...next }]);
  tab.data.set(HISTORY, newer);
  tab.click('帳號資料');
  tab.click('全部未持有');
  assert.equal(tab.data.get(HISTORY), newer);
  assert.deepEqual(tab.saved(), old);
});

for (const notified of [true, false]) test('舊分頁批次改動保護其他分頁的復原紀錄，storage 事件' + (notified ? '已到' : '未到'), async t => {
  const tab = await workbench(t);
  const newer = JSON.stringify([{ label: '其他分頁', ...old }]);
  tab.data.set(HISTORY, newer);
  tab.data.set(BUNDLE, JSON.stringify(next));
  if (notified) tab.events.storage({ key: BUNDLE, newValue: tab.data.get(BUNDLE) });
  tab.click('帳號資料');
  tab.click('全部未持有');
  assert.equal(tab.data.get(HISTORY), newer);
  assert.deepEqual(tab.saved(), next);
});

test('更新活動在重新載入前發現帳號衝突，保留本頁未儲存修改', async t => {
  const tab = await workbench(t);
  tab.data.set(BUNDLE, JSON.stringify(next));
  await tab.click('更新活動');
  assert.deepEqual(tab.navigations, []);
  assert.deepEqual(tab.saved(), next);
});

test('無衝突時更新活動會正常儲存並重新載入', async t => {
  const tab = await workbench(t);
  await tab.click('更新活動');
  assert.deepEqual(tab.navigations, ['http://127.0.0.1:8000/web/']);
  assert.deepEqual(JSON.parse(tab.data.get(BUNDLE)).state, old.state);
});

test('主頁面建立總表 Worker 就被擋時也能算出總表', { timeout: 5000 }, async t => {
  const tab = await workbench(t, { blockWorker: true });
  const table = await tab.table;
  assert.deepEqual(table.songs.map(s => s.id), [game.songs[0].id]);
  assert.ok(table.songs[0].mean > 0);
});
