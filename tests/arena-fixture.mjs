import { emptyState } from '../src/engine/index.js';

// 使用合成的全持有卡庫，並指定測試用的技能與突破等級。
export function arenaFixture(idx) {
  const state = emptyState();
  for (const { id } of idx.game.cards) {
    state.cards[id] = { owned: true, liveSkillLevel: 5, gekisouSkillLevel: id === 87 ? 3 : 5 };
  }
  for (const { id } of idx.game.snaps) state.snaps[id] = { owned: true };
  state.snaps[90].rank = 1;
  return state;
}
