// 養成建議：快取要跟著升級更新、組不出隊伍時說清楚原因、試算中改了條件時結果仍標對歌曲和狀態。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine/index.js';
import * as G from '../web/growth-model.js';
import { buildGrowth } from '../web/ui-growth.js';

const read = (path) => JSON.parse(readFileSync(new URL('../web/' + path, import.meta.url)));
const idx = E.createIndex(read('data/game.json'));
const chartOf = (id) => E.prepareChart(idx, read(`data/charts/${id}/expert.json`));
const SONG = 100001;
const OTHER = 100027;

// 小帳號：8 張卡（7 位角色）、6 張快照；快照突破 3，每張都還能往上
const small = E.emptyState();
small.defaults = { cardsOwned: false, snapsOwned: false };
for (const id of [54, 52, 72, 53, 68, 51, 73, 60]) small.cards[id] = { owned: true, liveSkillLevel: 5 };
for (const id of [56, 55, 51, 53, 59, 76]) small.snaps[id] = { owned: true, rank: 3, level: 1 };

test('快照突破的增益包含延長秒數等技能變強的部分，與直接改帳號重新編隊相同', () => {
  let skillGains = 0;
  for (const id of [SONG, OTHER]) {
    const song = idx.songs.get(id);
    const pc = chartOf(id);
    const base = G.songBase(idx, small, song, pc);
    for (const cand of G.upgradeCandidates(idx, small).filter((c) => c.kind === '快照突破')) {
      const direct = E.optimizeTeam(idx, cand.apply(small), song, pc);
      const { gain } = G.upgradeGain(idx, small, song, pc, {}, base, cand);
      assert.equal(gain, Math.max(0, direct.score.total - base.best), `${cand.label} ${cand.detail}`);
      const before = E.evaluateTeam(idx, small, direct.team, song, pc);
      if (direct.score.parts.skills / direct.power.total > before.score.parts.skills / before.power.total + 1e-6) skillGains++;
    }
  }
  assert.ok(skillGains > 0, '測試資料要包含會加強技能的突破');
});

test('持有的角色少於 5 人時說明原因，不丟出程式錯誤', () => {
  const few = structuredClone(small);
  for (const id of Object.keys(few.cards)) few.cards[id].owned = false;
  const ids = [51, 52, 53, 54];
  const twin = idx.game.cards.find((c) => c.characterId === idx.cards.get(51).characterId && c.id !== 51).id;
  for (const id of [...ids, twin]) few.cards[id] = { owned: true };
  assert.equal(E.ownedCharacterCount(idx, few), 4);
  assert.throws(() => G.songBase(idx, few, idx.songs.get(SONG), chartOf(SONG)), /持有的角色少於 5 人，無法組隊/);
});

// 只做到 ui-growth 用得到的部分
class El {
  constructor(tag) { this.tag = tag; this.kids = []; this.attrs = {}; this.on = {}; this.style = {}; }
  setAttribute(k, v) { this.attrs[k] = v; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(k, fn) { this.on[k] = fn; }
  append(...xs) { this.kids.push(...xs); }
  replaceChildren(...xs) {
    if (this.contains(document.activeElement) && document.activeElement !== this) document.activeElement = document.body;
    this.kids = xs;
  }
  contains(x) { return x === this || this.kids.some((k) => k.contains(x)); }
  all() { return [this, ...this.kids.flatMap((k) => k.all())]; }
  querySelector(q) { const key = q.match(/data-focus="(.+)"/)[1]; return this.all().find((x) => x.attrs['data-focus'] === key) ?? null; }
  focus() { if (!this.disabled) document.activeElement = this; }
  get text() { return this.textContent ?? this.kids.map((k) => k.text).join(''); }
}

function setup(t, loadChart = async (song) => chartOf(song.id), index = idx) {
  globalThis.Node = El;
  const body = new El('body');
  globalThis.document = { body, activeElement: body, createElement: (x) => new El(x), createTextNode: (s) => Object.assign(new El('#text'), { textContent: s }), querySelector: () => null };
  globalThis.requestAnimationFrame = setImmediate;
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn)); // 不等提示訊息的 3.5 秒
  t.after(() => { delete globalThis.Node; delete globalThis.document; delete globalThis.requestAnimationFrame; });
  const A = { state: structuredClone(small), songId: SONG, diff: 'expert', pc: chartOf(SONG), table: null, rate: 1 };
  A.song = () => index.songs.get(A.songId);
  A.evalOpts = () => ({ perfectRate: A.rate, lifeAtActivation: 1000 });
  const panel = buildGrowth({ idx: index, A, loadChart });
  panel.render();
  const button = (key) => panel.el.querySelector(`[data-focus="${key}"]`);
  const start = (key) => { button(key).focus(); return button(key).on.click(); };
  return { A, panel, button, start };
}

test('試算途中換歌、改卡片：結果仍標示原本的歌曲，換回來會說明是舊結果', async (t) => {
  const { A, panel, button, start } = setup(t);
  const expected = G.songBase(idx, small, A.song(), A.pc).best;
  const running = start('growth-song');
  assert.equal(document.activeElement, button('growth-cancel'), '開始按鈕停用後，焦點移到取消試算');
  A.songId = OTHER;
  A.pc = chartOf(OTHER);
  A.state.cards[54].level = 1;
  panel.render();
  await running;
  assert.equal(document.activeElement, button('growth-song'));
  assert.ok(panel.el.text.includes(`〈${idx.songs.get(SONG).title}〉EXPERT：目前最佳 ${expected.toLocaleString('en-US')}`));
  A.songId = SONG;
  panel.render();
  assert.match(panel.el.text, /這是舊結果/);
  A.state = structuredClone(small);
  panel.render();
  assert.doesNotMatch(panel.el.text, /這是舊結果/);
  A.rate = 0.9; // 輸入判定數會改變實際使用的 PERFECT 率
  panel.render();
  assert.match(panel.el.text, /這是舊結果/);
});

test('全曲目：分批載入並顯示進度，途中改條件就標示為舊結果；載入失敗會停下來', async (t) => {
  // 只留 8 首，試算才跑得快
  const songs = idx.game.songs.filter((s) => s.charts?.expert).slice(0, 8);
  const few = { ...idx, game: { ...idx.game, songs } };
  let open = 0;
  let most = 0;
  const seen = [];
  let fail = false;
  const { A, panel, start } = setup(t, async (song) => {
    most = Math.max(most, ++open);
    await new Promise((r) => { setImmediate(r); });
    seen.push(panel.el.text.match(/載入譜面… \d+ \/ 8 首/)?.[0]);
    open--;
    if (fail) throw new Error('連線中斷');
    return chartOf(song.id);
  }, few);
  // 範圍只留一張卡，縮短試算
  A.table = { songs: [{ team: 't' }], teams: { t: { slots: [{ cardId: 54, snapId: 56 }] } } };
  const running = start('growth-all');
  A.rate = 0.95;
  await running;
  assert.ok(most > 1 && most <= 6, `同時載入 ${most} 首`);
  assert.equal(seen[0], '載入譜面… 0 / 8 首');
  assert.ok(new Set(seen).size > 1 && seen.every(Boolean));
  assert.match(panel.el.text, /8 首 EXPERT 的平均增益.*這是舊結果/);
  A.rate = 1;
  panel.render();
  assert.doesNotMatch(panel.el.text, /這是舊結果/);
  fail = true;
  seen.length = 0;
  await start('growth-all');
  assert.ok(seen.length <= 6);
  assert.match(document.body.text, /試算失敗：連線中斷/);
});
