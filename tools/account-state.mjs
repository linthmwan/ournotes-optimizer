// 由帳號抄錄（持有卡、快照）＋第一份隊伍抄錄裡的帳號資料（角色等級、樂團道具）組出完整的持有狀態。
import fs from 'node:fs';
import path from 'node:path';
import { parseAccountCardsTsv, parseAccountSnapsTsv } from './parse-account-raw.mjs';
import { validationToState } from './validation-lib.mjs';

export function buildAccountState(game, root, { tgwCardRank } = {}) {
  const rd = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  const v1 = JSON.parse(rd('validation/2026-11-28-mygo-team.json'));
  const { state } = validationToState(game, v1);
  const cards = parseAccountCardsTsv(game, rd('validation/2026-11-28-account-cards-raw.tsv'));
  const snaps = parseAccountSnapsTsv(game, rd('validation/2026-11-28-account-snaps-raw.tsv'));
  state.cards = {};
  state.snaps = {};
  for (const r of cards) if (r.card) state.cards[r.card.id] = { owned: true, level: r.level, awake: r.awake, rank: r.rank, ...(r.liveSkillLevel ? { liveSkillLevel: r.liveSkillLevel } : {}), ...(r.gekisouLevel ? { gekisouSkillLevel: r.gekisouLevel } : {}) };
  for (const r of snaps) if (r.snap) state.snaps[r.snap.id] = { owned: true, level: r.level, rank: r.rank };
  state.defaults = { cardsOwned: false, snapsOwned: false };
  if (tgwCardRank !== undefined) state.account.tgwCardRank = tgwCardRank;
  return { state, cards, snaps };
}
