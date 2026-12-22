// 離線驗證「登入成功後」的資料相容性，不提供登入端點，也不讀取玩家的備份。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { convertGrowth } from '../web/otonote-link.js';
import { createIndex, prepareChart } from '../src/engine/index.js';
import { recommend, evaluate } from '../web/workbench-model.js';

const read = name => JSON.parse(readFileSync(new URL('../web/data/' + name, import.meta.url), 'utf8'));
const game = read('game.json');
const idx = createIndex(game);
const song = idx.songs.get(100001);
const chart = prepareChart(idx, read(song.charts.expert.file));

function sample(offset) {
  const ids = Array.from({ length: 8 }, (_, i) => 1 + offset + i);
  return {
    format: 'ournotes-growth-snapshot', schemaVersion: 1, exportedAt: '2026-01-01T00:00:00Z',
    source: { region: 'global', edition: 'global', serverId: 'global-hmt' },
    coverage: { memberCards: 'observed', supportCards: 'observed', characterRanks: 'observed',
      bandItems: 'observed', tgw: 'observed' },
    growth: {
      memberCards: ids.map(masterId => ({ masterId, exp: 209, cardRank: 1, awakeCount: 1,
        liveSkillLevel: 2, gekisouSkillLevel: 3 })),
      supportCards: ids.map(masterId => ({ masterId, exp: 210, cardRank: 1 })),
      characterRanks: game.characters.map(c => ({ characterId: c.id, exp: 1 })),
      bandItems: game.account.bandItems.map(i => ({ masterId: i.id, level: 1 })),
      tgw: { point: 6000 },
    },
  };
}

async function autoTeam(snapshot) {
  const state = await convertGrowth(snapshot, game);
  const { team } = recommend(idx, state, song, chart);
  return { team, score: evaluate(idx, state, team, song, chart).score.total };
}

test('同時匯入兩份模擬養成資料，各隊只使用各自持有的卡片和快照', async t => {
  t.mock.method(globalThis, 'fetch', async path => {
    assert.equal(path, 'data/account-progress.json');
    return Response.json(read('account-progress.json'));
  });
  const inputs = [sample(0), sample(8)];
  const results = await Promise.all(inputs.map(autoTeam));
  for (const [i, { team, score }] of results.entries()) {
    assert.equal(team.slots.length, 5);
    assert.ok(Number.isFinite(score) && score > 0);
    for (const slot of team.slots) {
      assert.ok(inputs[i].growth.memberCards.some(c => c.masterId === slot.cardId));
      assert.ok(inputs[i].growth.supportCards.some(s => s.masterId === slot.snapId));
    }
  }
  const wrong = sample(0);
  wrong.source.serverId = 'global-en';
  await assert.rejects(autoTeam(wrong), /台港澳/);
  const partial = sample(0);
  partial.coverage.tgw = 'not_observed';
  await assert.rejects(autoTeam(partial), /缺少 tgw/);
});
