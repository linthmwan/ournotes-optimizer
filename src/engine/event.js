// 活動 pt／活動道具的計算（docs/event.md）。純函式，瀏覽器與 Node 共用。
// 不碰綜合力與分數的計算；需要分數時由呼叫端傳入（實打分數或 estimateScore 的結果）。
//
// 已用實打驗證（2026-11-30，validation/2026-11-30-event.json，5 場）：
// - 活動 pt 加成＝五張「團員卡」各自符合的 _eventBonusType 0 列（_resourceTypeConstraint 2）的值相加。
//   遊戲在樂團確認畫面把它標在團員卡右上（♪ 圖示）。
// - 活動道具加成＝五張「快照」各自符合的 _eventBonusType 1 列（_resourceTypeConstraint 3）的值相加。
//   遊戲把它標在快照右上（活動道具圖示）。團員卡不給道具加成、快照不給 pt 加成：
//   MyGO 隊（沒有 millsage／紺碧卡、2 張 millsage 角色快照）pt +0%、道具 +64%（32＋32）。
// - _eventBonusType 2 的列（團員卡與快照都有）沒有算進 pt 或道具：遊戲說明的「能力值加成」（只在挑戰演出發動）
//   最可能是它，未驗證，這裡不用。資料裡 7 個活動的 type 1 與 type 2 快照列數值完全相同，所以「道具加成用 type 1
//   還是 type 2 的快照列」從數字上分不出來，結果一樣。
// - 數值取 _rank{n}EffectValue，n＝卡的覺醒（隊長技能 Lv）／快照的開放上限。
// - 條件：指定卡／快照 ID、樂團（卡＝角色所屬樂團；快照＝登場角色裡有該樂團的角色，多人同樂團只算一次）、
//   屬性（_cardType）、角色、拿手樂曲 tag。一列裡的條件全部符合才算；符合多列就相加。
// - 每場：floor(基礎值 × 加速倍率 × (10000 + 加成) / 10000)；挑戰 pt＝基礎值 × 加速倍率（不吃加成）。
//   基礎值只看分數評價（_scoreRank 2～7＝D／C／B／A／S／SS）。

import { resolveCard, resolveSnap } from './state.js';

const R = 10000;

/** 字串「2026/11/29 15:00:00」（遊戲時間 UTC+8）→ epoch ms */
export function gameTimeMs(s) {
  const m = String(s).match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})$/);
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 8, +m[5], +m[6]);
}

/**
 * 依時間選活動：期間內的；沒有就回傳最近一個已開始的（活動結束後到下一個開始前）。
 * @param when Date | number(ms) | undefined（現在）
 */
export function eventAt(idx, when) {
  const t = when === undefined ? Date.now() : +when;
  const list = idx.game.events ?? [];
  const running = list.find((e) => gameTimeMs(e.startAt) <= t && t <= gameTimeMs(e.endAt));
  if (running) return running;
  const started = list.filter((e) => gameTimeMs(e.startAt) <= t).sort((a, b) => gameTimeMs(b.startAt) - gameTimeMs(a.startAt));
  return started[0] ?? null;
}

export const eventById = (idx, id) => (idx.game.events ?? []).find((e) => e.id === id) ?? null;

// _eventBonusType：0＝團員卡的活動 pt 加成、1＝快照的活動道具加成、2＝能力值加成（推定，不用）
export const EVENT_BONUS = { cardPoint: 0, snapItem: 1, stat: 2 };
const RES_CARD = 2;
const RES_SNAP = 3;

function cardMatches(effect, card) {
  if (effect.cardId && effect.cardId !== card.id) return false;
  if (effect.snapId) return false;
  if (effect.characterId && effect.characterId !== card.characterId) return false;
  if (effect.bandId && effect.bandId !== card.bandId) return false;
  if (effect.cardType && effect.cardType !== card.type) return false;
  if (effect.tagId && !(card.tagIds ?? []).includes(effect.tagId)) return false;
  return true;
}

function snapMatches(idx, effect, snap) {
  if (effect.snapId && effect.snapId !== snap.id) return false;
  if (effect.cardId) return false;
  const chars = snap.characterIds ?? [];
  if (effect.characterId && !chars.includes(effect.characterId)) return false;
  if (effect.bandId && !chars.some((c) => idx.characters.get(c)?.bandId === effect.bandId)) return false;
  if (effect.cardType && effect.cardType !== snap.type) return false;
  if (effect.tagId) return false; // 快照沒有拿手樂曲 tag（資料裡也沒有這種列）
  return true;
}

const valueAt = (effect, rank) => effect.values[Math.max(1, Math.min(5, rank || 1)) - 1] ?? 0;

/** 一張卡在這個活動的 pt 加成（萬分比）與符合的列 */
export function cardEventBonus(idx, state, event, cardId) {
  const rc = resolveCard(idx, state, cardId);
  const rows = (event?.effects ?? []).filter((e) => e.resource === RES_CARD && e.bonusType === EVENT_BONUS.cardPoint && cardMatches(e, rc.card));
  return { rank: rc.rank, value: rows.reduce((s, e) => s + valueAt(e, rc.rank), 0), rows: rows.map((e) => ({ id: e.id, value: valueAt(e, rc.rank) })) };
}

/** 一張快照在這個活動的道具加成（萬分比）與符合的列 */
export function snapEventBonus(idx, state, event, snapId) {
  const rs = resolveSnap(idx, state, snapId);
  const rows = (event?.effects ?? []).filter((e) => e.resource === RES_SNAP && e.bonusType === EVENT_BONUS.snapItem && snapMatches(idx, e, rs.snap));
  return { rank: rs.rank, value: rows.reduce((s, e) => s + valueAt(e, rs.rank), 0), rows: rows.map((e) => ({ id: e.id, value: valueAt(e, rs.rank) })) };
}

/**
 * 一支隊伍的活動加成。
 * @returns {{ point, item, slots: [{ slot, cardId, snapId, point, item, pointRows, itemRows }] }}（萬分比；遊戲畫面 % ＝ 值/100）
 */
export function teamEventBonus(idx, state, team, event) {
  const slots = team.slots.map((s, slot) => {
    const c = s.cardId ? cardEventBonus(idx, state, event, s.cardId) : { value: 0, rows: [] };
    const n = s.snapId ? snapEventBonus(idx, state, event, s.snapId) : { value: 0, rows: [] };
    return { slot, cardId: s.cardId ?? null, snapId: s.snapId ?? null, point: c.value, item: n.value, pointRows: c.rows, itemRows: n.rows };
  });
  return { point: slots.reduce((a, s) => a + s.point, 0), item: slots.reduce((a, s) => a + s.item, 0), slots };
}

/** 分數 → 評價（_scoreRank 2～7）。門檻是 songs[].scoreRanks（MasterLiveScoreRank，四個難度共用） */
export function scoreRankOf(idx, songId, score) {
  const rows = idx.songs.get(songId)?.scoreRanks ?? [];
  let rank = null;
  for (const [r, need] of rows) if (score >= need) rank = r;
  return rank;
}

/** 評價的門檻分數（沒有該評價時 undefined） */
export function scoreRankThreshold(idx, songId, rank) {
  return (idx.songs.get(songId)?.scoreRanks ?? []).find(([r]) => r === rank)?.[1];
}

export const scoreRankName = (idx, rank) => idx.game.eventCommon?.scoreRankNames?.[rank] ?? String(rank);

/** 一般演出消耗 n 個 LIVE BOOST 的倍率（n＝0 → 1 倍） */
export function liveBoostRate(idx, count) {
  if (!count) return { eventPointRate: 1, rewardRate: 1 };
  const row = (idx.game.eventCommon?.liveBoost ?? []).find((r) => r.count === count);
  if (!row) throw new Error(`沒有消耗 ${count} 個 LIVE BOOST 的倍率資料`);
  return { eventPointRate: row.eventPointRate, rewardRate: row.rewardRate };
}

/**
 * 一般演出一場的活動報酬。
 * @param opts { score? , rank?（直接給評價，優先）, songId（給 score 時必填）, boost=0, bonus: { point, item }（萬分比） }
 * @returns {{ rank, rankName, base: { point, item, challenge }, rates, point, item, challengePoint }}
 */
export function liveEventReward(idx, event, opts) {
  const rank = opts.rank ?? scoreRankOf(idx, opts.songId, opts.score);
  if (rank == null) throw new Error('需要評價或分數（含歌曲）');
  const rates = liveBoostRate(idx, opts.boost ?? 0);
  const base = {
    point: event.livePoint[rank] ?? 0,
    item: event.liveItem[rank] ?? 0,
    challenge: idx.game.eventCommon?.challengePointPerLive?.[rank] ?? 0,
  };
  const bp = opts.bonus?.point ?? 0;
  const bi = opts.bonus?.item ?? 0;
  // 整數運算：基礎值 × 倍率 × (10000 + 加成) / 10000，最後才捨去（實打：50×25×3.87＝4837.5 → 4837）
  const point = Math.floor((base.point * rates.eventPointRate * (R + bp)) / R);
  const item = Math.floor((base.item * rates.rewardRate * (R + bi)) / R);
  return { rank, rankName: scoreRankName(idx, rank), base, rates, point, item, challengePoint: base.challenge * rates.eventPointRate };
}
