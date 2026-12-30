// 活動 pt／活動道具的計算（docs/event.md）。純函式，瀏覽器與 Node 共用。
// 不碰綜合力與分數的計算；需要分數時由呼叫端傳入（實打分數或 estimateScore 的結果）。
//
// 已用實打驗證（2026-11-30，validation/2026-11-30-event.json，5 場）：
// - 活動 pt 加成＝五張「團員卡」各自符合的 _eventBonusType 0 列（_resourceTypeConstraint 2）的值相加。
//   遊戲在樂團確認畫面把它標在團員卡右上（♪ 圖示）。
// - 活動道具加成＝五張「快照」各自符合的 _eventBonusType 1 列（_resourceTypeConstraint 3）的值相加。
//   遊戲把它標在快照右上（活動道具圖示）。團員卡不給道具加成、快照不給 pt 加成：
//   MyGO 隊（沒有 millsage／紺碧卡、2 張 millsage 角色快照）pt +0%、道具 +64%（32＋32）。
// - _eventBonusType 2 的列（團員卡與快照都有）沒有算進 pt 或道具：是「能力值加成」（活動加成說明畫面確認），
//   只在挑戰演出出現（2026-12-01 挑戰演出的綠色三角標籤＝type 2 列，teamStatBonus）。資料裡 7 個活動的 type 1 與
//   type 2 快照列數值完全相同，所以「道具加成用 type 1 還是 type 2 的快照列」從數字上分不出來，結果一樣。
// - 挑戰演出：報酬＝floor(挑戰基礎值 × 挑戰倍率 × (10000 + 加成) / 10000)，沒有挑戰 pt（challengeEventReward，實打 2 場相等）；
//   綜合力（challengeTeamPower）：卡的能力值 % 乘在卡片數值上、快照的 % 加在快照的百分比上、歌曲屬性與拿手樂曲照算；
//   2026-12-06 六支隊伍的綜合力與九項明細全部相等。
// - 數值取 _rank{n}EffectValue，n＝卡的覺醒（隊長技能 Lv）／快照的開放上限。
// - 條件：指定卡／快照 ID、樂團（卡＝角色所屬樂團；快照＝登場角色裡有該樂團的角色，多人同樂團只算一次）、
//   屬性（_cardType）、角色、拿手樂曲 tag。一列裡的條件全部符合才算；符合多列就相加。
// - 每場：floor(基礎值 × 加速倍率 × (10000 + 加成) / 10000)；挑戰 pt＝基礎值 × 加速倍率（不吃加成）。
//   基礎值只看分數評價（_scoreRank 2～7＝D／C／B／A／S／SS）。

import { resolveCard, resolveSnap } from './state.js?v=20261230-7';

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

// _eventBonusType：0＝團員卡的活動 pt 加成、1＝快照的活動道具加成、2＝能力值加成（挑戰演出）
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

// ---------------- 挑戰演出（validation/2026-12-01-event-verify.json，2 場實打） ----------------

/** 挑戰演出消耗挑戰 pt 的倍率（MasterChallengeMusicBoostBonus：200／400／800／1600 → 1／2／4／8 倍） */
export function challengeBoostRate(idx, cost) {
  const row = (idx.game.eventCommon?.challengeBoost ?? []).find((r) => r.cost === cost);
  if (!row) throw new Error(`沒有消耗 ${cost} 挑戰 pt 的倍率資料`);
  return { eventPointRate: row.eventPointRate, rewardRate: row.rewardRate };
}

/**
 * 挑戰演出一場的活動報酬（實打 2 場相等：×1600 SS 134,200 pt／142,380 獎章；×400 SS 33,550／35,595）。
 * floor(挑戰基礎值[評價] × 倍率 × (10000 + 加成) / 10000)；加成和一般演出一樣（卡的 pt、快照的獎章）。
 * 挑戰演出拿不到挑戰 pt（結算畫面「在挑戰演出無法獲得挑戰pt」）。
 * @param opts { score?, rank?（優先）, songId（給 score 時必填）, cost（消耗挑戰 pt）, bonus: { point, item } }
 */
export function challengeEventReward(idx, event, opts) {
  const rank = opts.rank ?? scoreRankOf(idx, opts.songId, opts.score);
  if (rank == null) throw new Error('需要評價或分數（含歌曲）');
  const rates = challengeBoostRate(idx, opts.cost);
  const base = { point: event.challengePoint?.[rank] ?? 0, item: event.challengeItem?.[rank] ?? 0 };
  const point = Math.floor((base.point * rates.eventPointRate * (R + (opts.bonus?.point ?? 0))) / R);
  const item = Math.floor((base.item * rates.rewardRate * (R + (opts.bonus?.item ?? 0))) / R);
  return { rank, rankName: scoreRankName(idx, rank), base, rates, point, item, challengePoint: 0 };
}

/**
 * 能力值加成（_eventBonusType 2）：每欄團員卡符合的列＋快照符合的列（萬分比）。
 * 只在挑戰演出出現：樂團確認畫面卡與快照右上的綠色三角標籤（2026-12-01 隊伍 A：卡 75／70／60、快照 50／90／75＝這裡）。
 * @returns {{ slots: [{ slot, card, snap }] }}
 */
export function teamStatBonus(idx, state, team, event) {
  const effects = event?.effects ?? [];
  const slots = team.slots.map((s, slot) => {
    let card = 0;
    let snap = 0;
    if (s.cardId) {
      const rc = resolveCard(idx, state, s.cardId);
      for (const e of effects) if (e.resource === RES_CARD && e.bonusType === EVENT_BONUS.stat && cardMatches(e, rc.card)) card += valueAt(e, rc.rank);
    }
    if (s.snapId) {
      const rs = resolveSnap(idx, state, s.snapId);
      for (const e of effects) if (e.resource === RES_SNAP && e.bonusType === EVENT_BONUS.stat && snapMatches(idx, e, rs.snap)) snap += valueAt(e, rs.rank);
    }
    return { slot, card, snap };
  });
  return { slots };
}

/**
 * 挑戰演出的歌曲：屬性用 MasterChallengeMusic._musicType（活動 7 三首都是 2；〈鳴らす〉一般演出是 3），拿手樂曲照歌曲本身的標籤。
 * 依據：2026-12-06 挑戰演出的綜合力詳情，濱崎茉幌（紺碧、#millsage）在〈反照は背理〉同時有「屬性加成」和「拿手樂曲」；
 * 2026-12-01 〈鳴らす〉〈反照は背理〉挑戰演出綜合力相同（1,939,099；兩首都是 millsage 的歌、挑戰屬性都是 2）。
 */
export function challengeSong(idx, event, songId) {
  // 試煉演出活動的「試煉樂曲」（event.trialMusics）也是同一套：2026-12-09 活動 8〈影色舞〉的樂團確認畫面，綜合力與九項明細和這個算法完全相同
  // （validation/2026-12-09-event8-trial-power.json）；〈ホワイトノイズ〉平常是翡翠，在試煉樂曲清單上顯示紺碧。
  const cm = [...(event?.challengeMusics ?? []), ...(event?.trialMusics ?? [])].find((m) => m.songId === songId);
  const song = idx.songs.get(songId);
  if (!cm || !song) return null;
  return { ...song, musicType: cm.musicType };
}

/**
 * 挑戰演出的綜合力：一般算法，加上每一格的能力值加成（teamStatBonus；怎麼套見 power.js 的 statBonus）。
 * 2026-12-06 用六支隊伍對過挑戰演出的「綜合力詳情」畫面：綜合力、Pfm／Tec／Vis、九項明細全部相等
 * （validation/2026-12-06-challenge-power.json、tests/challenge-power.test.mjs）。
 * computeTeamPower 由呼叫端傳入（event.js 不直接依賴綜合力模組）。
 */
export function challengeTeamPower(idx, state, team, event, songId, computeTeamPower) {
  const song = challengeSong(idx, event, songId);
  if (!song) throw new Error(`歌曲 ${songId} 不是這個活動的挑戰樂曲或試煉樂曲`);
  const stat = teamStatBonus(idx, state, team, event).slots;
  const boosted = { ...team, slots: team.slots.map((s, i) => (s.cardId ? { ...s, statBonus: { card: stat[i].card, snap: stat[i].snap } } : s)) };
  return { ...computeTeamPower(idx, state, boosted, song), stat, song };
}
