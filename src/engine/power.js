// 綜合力計算。
//
// 2026-11-28 用使用者帳號全部 27 支隊伍＋1 支口述的推薦隊（共 28 隊）對過遊戲畫面（validation/2026-11-28-*.json）：全部誤差 0。
// 第 1 步（卡片詳情頁數值）對過 73 張卡 219 個數值，全部相等（需用 float32，見 mulRateF32）。
//
// 1. 卡片詳情頁數值[i] = f(滿等值, 等級倍率) + f(滿等值, 特訓) + f(滿等值, 覺醒)，f = float32 的 floor(值 × 萬分比 / 10000)
//      資料表對應：特訓 = MasterMemberCardAwake（也決定等級上限），覺醒（星星）= MasterMemberCardRank（也決定隊長技能等級）
// 2. 基數 B[i] = 詳情頁數值[i] + 角色等級加成 + 角色總等級加成（兩者都是固定數值，每項數值各加一次）
// 3. 成員數值[i] = B[i] + Σ floor(B[i] × 各項百分比)
//      各項：快照（Snap 的百分比）、屬性連結、樂團道具（該樂團 5 個道具合計）、隊長技能、T.G.W CARD、樂曲屬性、拿手樂曲
//      每一項各自無條件捨去後再相加，彼此不相乘。
// 4. 隊伍綜合力 = 5 位成員三項數值的總和
//
// 編組畫面每個位置顯示的面板值 = B + 快照 + 屬性連結 + 樂團道具（不含隊長技能與 T.G.W CARD）。

import { resolveCard, resolveSnap } from './state.js?v=20261230-7';
import { LEADER_STAT_EFFECTS, anyTargetMatches, evalCondition, evalCumulativeCount } from './skills.js?v=20261230-7';

const R = 10000;
/**
 * floor(值 × 萬分比 / 10000)，中間結果用單精度浮點數（float32）計算，跟遊戲一樣。
 * 例：29585 × 10000 = 295,850,000 超過 float32 能精確表示的範圍，會變成 295,849,984 → 29584（不是 29585）。
 * 依據：73 張卡 219 個詳情頁數值全部相等（validation/2026-11-28-account-cards-raw.tsv；mvp-assumptions B1）。
 */
export function mulRateF32(value, rate) {
  return Math.floor(Math.fround(Math.fround(value * rate) / R));
}
// 屬性連結：Snap 突破表的值（滿突破 2000）再加一個基礎 500。依據：實測滿突破時是 25%（mvp-assumptions B6）
export const TYPE_LINK_BASE = 500;
// 樂曲屬性加成／拿手樂曲加成：覺醒表（MasterMemberCardRank）的值再加一個基礎 500（5%）。
// 依據：Mygo 綜合力隊 × 迷星叫（緋紅、MyGO 標籤）的開演前綜合力明細，屬性加成 23884、拿手樂曲 130814 完全相等（mvp-assumptions B12／B13）
export const MUSIC_BONUS_BASE = 500;

/** 卡片詳情頁的三項數值。 */
export function cardBaseStats(idx, rc) {
  const { card, level, awake, rank } = rc;
  const lv = idx.curves.cardLevel[card.levelGroup][level - 1];
  const aw = idx.curves.cardAwake[card.awakeGroup]?.[awake] ?? [0, 0, 0];
  const rk = idx.curves.cardRank[card.rankGroup]?.[rank]?.stat ?? [0, 0, 0];
  return card.statsMax.map((m, i) => mulRateF32(m, lv[i]) + mulRateF32(m, aw[i]) + mulRateF32(m, rk[i]));
}

/** Snap 的三項百分比（萬分比）。滿等時等於資料的 statsMax，例：3100 = 31%。 */
export function snapPercents(idx, rs) {
  if (!rs) return [0, 0, 0];
  const lv = idx.curves.snapLevel[rs.snap.levelGroup][rs.level - 1];
  return rs.snap.statsMax.map((m, i) => Math.floor((m * lv[i]) / R));
}

/** 角色總等級 → 固定加成。 */
export function totalRankBonus(idx, account) {
  const ranks = account?.characterRanks ?? {};
  const total = idx.game.characters.reduce((s, c) => s + (ranks[c.id] ?? 1), 0);
  let bonus = 0;
  for (const [need, b] of idx.account.characterTotalRankBonus) if (total >= need) bonus = b;
  return { total, bonus };
}

export function tgwRate(idx, account) {
  const rank = account?.tgwCardRank ?? 0;
  let bonus = 0;
  for (const [r, v] of idx.account.tgwCardBonus['7'] ?? []) if (rank >= r) bonus = v;
  return bonus;
}

/** 遊戲「綜合力明細」畫面的七個分類（加上 MVP 自己加的樂曲加成）。 */
export const BREAKDOWN_KEYS = [
  ['member', '團員'],
  ['leader', '隊長技能'],
  ['snap', '快照'],
  ['bandItem', '樂團道具'],
  ['characterRank', '角色等級'],
  ['typeLink', '屬性連結'],
  ['tgw', 'T.G.W CARD加成'],
  ['musicType', '樂曲屬性加成'],
  ['musicTag', '拿手樂曲加成'],
];

/**
 * 計算隊伍綜合力。
 * @param team { slots: [{ cardId, snapId|null, detailOverride?: [p,t,v], statBonus?: { card, snap } } ×5], leaderSlot }
 *   statBonus：挑戰演出的能力值加成（萬分比；event.js 的 challengeTeamPower 會填）
 *   detailOverride：直接指定卡片詳情頁數值（實測驗證用；平常不用）
 * @param song 可為 null（不算樂曲加成）
 * @returns {{ total, totalByStat, breakdown, members, unsupported, totalRank }}
 *   members[k] = { slot, cardId, snapId, isLeader, cardStats(詳情頁), flat(角色等級固定加成), base(B), snapStats(快照加的量),
 *                  bonuses: [{ key, label, rate:[3](萬分比), stats:[3] }], totalRate, panel, final, total }
 */
export function computeTeamPower(idx, state, team, song) {
  const unsupported = [];
  const filled = team.slots.map((s, slot) => ({ ...s, slot })).filter((s) => s.cardId);
  const teamCards = filled.map((s) => idx.cards.get(s.cardId));
  const leaderSlot = team.slots[team.leaderSlot]?.cardId ? team.leaderSlot : filled[0]?.slot;
  const leaderRc = leaderSlot !== undefined ? resolveCard(idx, state, team.slots[leaderSlot].cardId) : null;

  // ---- 隊長技能 ----
  const leaderEffects = [];
  if (leaderRc) {
    const lvl = idx.curves.cardRank[leaderRc.card.rankGroup]?.[leaderRc.rank]?.leaderSkillLevel ?? 1;
    const skill = idx.skills.leader[leaderRc.card.leaderSkillId];
    for (const e of skill?.levels[lvl]?.effects ?? []) {
      const def = LEADER_STAT_EFFECTS[e.type];
      if (!def) {
        unsupported.push(`隊長技能效果類型 ${e.type}（${skill?.name || leaderRc.card.leaderSkillId}）`);
        continue;
      }
      const condOk = evalCondition(e.condition, { teamCards });
      if (condOk === null) {
        unsupported.push(`隊長技能條件（技能 ${leaderRc.card.leaderSkillId}）`);
        continue;
      }
      if (!condOk) continue;
      const count = evalCumulativeCount(e.cumulative, { teamCards, leaderId: leaderRc.card.id });
      if (count === null) {
        unsupported.push(`隊長技能累加條件類型 ${e.cumulative?.type}`);
        continue;
      }
      leaderEffects.push({ ...e, def, rate: e.value * count, skillLevel: lvl });
    }
  }

  const acct = state?.account ?? {};
  const tr = totalRankBonus(idx, acct);
  const tgw = tgwRate(idx, acct);

  const members = filled.map((s) => {
    const rc = resolveCard(idx, state, s.cardId);
    const card = rc.card;
    const rs = s.snapId ? resolveSnap(idx, state, s.snapId) : null;
    // 挑戰演出的能力值加成（statBonus，萬分比）：卡的 % 乘在詳情頁數值上（各自捨去），之後每一項加成都用乘過的值算；
    // 快照的 % 直接加在快照的三項百分比上（快照 32%＋能力值 90% → 122%）。六支隊伍的九項明細全部相等（validation/2026-12-06-challenge-power.json）。
    const cardBoost = s.statBonus?.card ?? 0;
    const snapBoost = s.statBonus?.snap ?? 0;
    const detail = s.detailOverride ? s.detailOverride.slice() : cardBaseStats(idx, rc);
    const cardStats = cardBoost ? detail.map((v) => Math.floor((v * (R + cardBoost)) / R)) : detail;
    const crank = acct.characterRanks?.[card.characterId] ?? 1;
    const flatChar = idx.account.characterRankBonus[crank - 1] ?? 0;
    const flat = flatChar + tr.bonus;
    const base = cardStats.map((v) => v + flat);
    const bonuses = [];
    const add = (key, label, rate) => {
      if (rate.every((r) => !r)) return;
      bonuses.push({ key, label, rate, stats: base.map((b, i) => Math.floor((b * rate[i]) / R)) });
    };

    if (rs) add('snap', `快照：${rs.snap.name}［${rs.snap.title}］`, snapPercents(idx, rs).map((p) => p + snapBoost));
    if (rs && rs.snap.type === card.type) {
      const link = TYPE_LINK_BASE + (idx.curves.snapRank[rs.snap.rankGroup]?.[rs.rank]?.typeLinkBonus ?? 0);
      add('typeLink', '屬性連結（Snap 與卡片同屬性）', [link, link, link]);
    }
    let bi = 0;
    for (const item of idx.game.account.bandItems) {
      const lv = acct.bandItemLevels?.[item.id] ?? 0;
      if (lv <= 0) continue;
      if (item.effectType !== 1000) {
        unsupported.push(`樂團道具效果類型 ${item.effectType}`);
        continue;
      }
      if (anyTargetMatches(item.targets, card) === true) bi += item.values[Math.min(lv, item.values.length) - 1] ?? 0;
    }
    add('bandItem', '樂團道具（該樂團 5 個道具合計）', [bi, bi, bi]);
    const leaderRate = [0, 0, 0];
    const leaderLabels = [];
    for (const e of leaderEffects) {
      const match = anyTargetMatches(e.targets, card);
      if (match === null) {
        unsupported.push(`隊長技能對象（技能 ${leaderRc.card.leaderSkillId}）`);
        continue;
      }
      if (!match) continue;
      for (let i = 0; i < 3; i++) if (e.def.stat === null || e.def.stat === i) leaderRate[i] += e.rate;
      leaderLabels.push(e.def.label);
    }
    add('leader', `隊長技能 Lv${leaderEffects[0]?.skillLevel ?? ''}（${[...new Set(leaderLabels)].join('、')}）`, leaderRate);
    add('tgw', `T.G.W CARD 等級 ${acct.tgwCardRank ?? 0}`, [tgw, tgw, tgw]);
    const rankRow = idx.curves.cardRank[card.rankGroup]?.[rc.rank];
    if (song && rankRow) {
      const ty = MUSIC_BONUS_BASE + rankRow.musicTypeBonus;
      const tg = MUSIC_BONUS_BASE + rankRow.musicTagBonus;
      if (card.type === song.musicType) add('musicType', '樂曲屬性加成', [ty, ty, ty]);
      if (card.tagIds.some((t) => song.tagIds.includes(t))) add('musicTag', '拿手樂曲加成', [tg, tg, tg]);
    }

    const sumKeys = (keys) => [0, 1, 2].map((i) => bonuses.filter((b) => keys.includes(b.key)).reduce((s2, b) => s2 + b.stats[i], 0));
    const final = base.map((b, i) => b + bonuses.reduce((s2, x) => s2 + x.stats[i], 0));
    const panelAdd = sumKeys(['snap', 'typeLink', 'bandItem']);
    return {
      slot: s.slot,
      cardId: s.cardId,
      snapId: s.snapId ?? null,
      isLeader: s.slot === leaderSlot,
      cardStats,
      flat: { characterRank: crank, characterRankBonus: flatChar, totalRankBonus: tr.bonus, total: flat },
      base,
      snapStats: sumKeys(['snap']),
      bonuses,
      totalRate: [0, 1, 2].map((i) => bonuses.reduce((s2, b) => s2 + b.rate[i], 0)),
      panel: base.map((b, i) => b + panelAdd[i]),
      final,
      total: final[0] + final[1] + final[2],
    };
  });

  const totalByStat = [0, 1, 2].map((i) => members.reduce((s, m) => s + m.final[i], 0));
  const breakdown = Object.fromEntries(BREAKDOWN_KEYS.map(([k]) => [k, 0]));
  for (const m of members) {
    breakdown.member += m.cardStats[0] + m.cardStats[1] + m.cardStats[2];
    breakdown.characterRank += m.flat.total * 3;
    for (const b of m.bonuses) breakdown[b.key] += b.stats[0] + b.stats[1] + b.stats[2];
  }
  return { total: totalByStat[0] + totalByStat[1] + totalByStat[2], totalByStat, breakdown, members, unsupported: [...new Set(unsupported)], totalRank: tr.total };
}
