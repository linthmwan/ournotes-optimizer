import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as E from '../src/engine/index.js';
import { teamPickerChoices } from '../web/ui-picker.js';

const read = path => JSON.parse(fs.readFileSync(new URL('../web/' + path, import.meta.url)));
const idx = E.createIndex(read('data/game.json'));
import { arenaFixture } from './arena-fixture.mjs';
const state = arenaFixture(idx);
const team = { leaderSlot: 2, slots: [53, 52, 87, 72, 51].map((cardId, i) => ({ cardId, snapId: [56, 54, 88, 4, 87][i] })) };

test('舞台換卡限所點角色的持有卡片，活動模式仍可交換其他角色', () => {
  const args = { idx, state, team, slot: 0, kind: 'card', bandId: 1 };
  const rows = teamPickerChoices(args);
  assert.equal(rows[0].current, true);
  assert.ok(rows.some(x => x.cardId === 28));
  for (const { next, entry } of rows) {
    assert.equal(entry.bandId, 1);
    assert.equal(entry.characterId, idx.cards.get(team.slots[0].cardId).characterId);
    assert.equal(next.leaderSlot, team.leaderSlot);
    assert.ok(E.resolveCard(idx, state, entry.id).owned);
    assert.equal(new Set(next.slots.map(s => idx.cards.get(s.cardId).characterId)).size, 5);
    assert.deepEqual(next.slots.map(s => s.snapId), team.slots.map(s => s.snapId));
  }
  const swap = teamPickerChoices({ ...args, bandId: undefined, event: E.eventById(idx, 9) }).find(r => r.swapWith === 2).next;
  assert.equal(swap.slots[2].cardId, 53);
  assert.equal(swap.leaderSlot, 2);
  assert.equal(team.slots[2].cardId, 87);
  assert.deepEqual(teamPickerChoices(args, { q: '有趣的聲音', type: '1' }).map(r => r.cardId), [28]);
});

test('快照可跨團，重複裝備會交換，活動卡與快照分別呈現對應加成', () => {
  const args = { idx, state, team, slot: 0, kind: 'snap', bandId: 1 };
  const snaps = teamPickerChoices(args);
  assert.equal(snaps.length, E.ownedSnapIds(idx, state).length);
  const swap = snaps.find(r => r.swapWith === 1);
  assert.deepEqual(swap.next.slots.slice(0, 2).map(s => s.snapId), [54, 56]);
  const event = E.eventById(idx, 9);
  for (const kind of ['card', 'snap']) {
    const choices = teamPickerChoices({ ...args, kind, bandId: undefined, event });
    const calc = kind === 'card' ? E.cardEventBonus : E.snapEventBonus;
    assert.ok(choices.some(r => r.bonus > 0));
    for (const row of choices) assert.equal(row.bonus, calc(idx, state, event, row.entry.id).value / 100);
  }
});

test('防斷篩選顯示實際秒數、保護次數及對應樂團的 BAD 條件，排除單純判定轉換', () => {
  const args = { idx, state, team, slot: 0, kind: 'snap', bandId: 1 };
  const guards = teamPickerChoices(args, { guard: true });
  assert.ok(guards.every(r => r.info.guard && r.info.text.includes('MISS')));
  assert.equal(guards.some(r => r.snapId === 89), false);
  assert.match(guards.find(r => r.snapId === 82).info.text, /MISS 最多 5 次 · 整段/);
  assert.match(guards.find(r => r.snapId === 90).info.text, /MISS／BAD 最多 5 次 · 2 秒/);
  // 97 號的效果依樂曲的樂團而不同，換快照時要標出這首歌生效的是哪一項
  const mygo = idx.game.songs.find(s => s.bandIds.includes(1)), other = idx.game.songs.find(s => !s.bandIds.includes(1));
  const own = { ...state, snaps: { ...state.snaps, 97: { owned: true } } };
  const active = song => teamPickerChoices({ ...args, state: own, song }).find(r => r.snapId === 97).info.details.filter(line => line.includes('生效中'));
  assert.match(active(mygo).join(), /MyGO!!!!!樂曲（生效中）.*\+3%/);
  assert.match(active(other).join(), /^一般（生效中）.*\+1%/);
  assert.match(teamPickerChoices(args, { q: '迷濛之中的我們' })[0].info.text, /JUST 判定範圍.*整段/);
});
