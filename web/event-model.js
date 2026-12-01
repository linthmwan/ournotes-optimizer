// 活動模式的資料邏輯（不碰 DOM，有測試：tests/event-model.test.mjs）。畫面在 ui-event.js。
import * as E from '../src/engine/index.js';

export const EVENT_TABLE_URL = 'presets/event-table.json';
export const EVENT_TABLE_COMMAND = 'node tools/build-preset.mjs && node tools/build-event-table.mjs';
export const OBJECTIVES = [
  { id: 'mix', label: '兩者各半', hint: 'pt 與獎章各自除以這首的最佳值後各佔一半' },
  { id: 'point', label: '活動 pt', hint: '只看團員卡的 pt 加成' },
  { id: 'item', label: '活動獎章', hint: '只看快照的獎章加成' },
];
export const BOOSTS = Array.from({ length: 11 }, (_, i) => i); // 0～10
// 背景執行緒的搜尋預算（節點數）：〈起死開戦〉兩者各半要約 390 萬個節點才證明完；超過就停下並顯示上界
export const WORKER_MAX_NODES = 5_000_000;
// 帳號資料的提醒（docs/event.md「綜合力的差距」：已用綜合力詳情解開，但有兩項是反推的）
export const POWER_GAP_NOTE =
  '帳號資料：2026-12-01 的帳號影片（團員 54 張、樂團道具 25 個）＋T.G.W RANK 16（口述）；11-30 的活動隊綜合力與遊戲完全相等。角色等級還沒有畫面（millsage 5 人是由綜合力詳情反推）。帳號再升級時要更新抄錄檔並重算總表，否則評價機率會偏低。評價門檻附近（例：〈unravel〉實打只高 A 門檻 0.7%）每場會因技能順序上下跳一級。';

const pad = (n) => String(n).padStart(2, '0');
/** 「2026/11/29 15:00:00」→「11/29 15:00」 */
export const shortTime = (s) => {
  const m = String(s).match(/^\d{4}\/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/);
  return m ? `${Number(m[1])}/${Number(m[2])} ${pad(m[3])}:${m[4]}` : String(s);
};

/**
 * 依時間選活動並說明狀態。
 * @returns {{ event, state: 'running'|'ended'|'none', text }}
 */
export function eventStatus(idx, now = Date.now()) {
  const event = E.eventAt(idx, now);
  if (!event) return { event: null, state: 'none', text: '目前沒有活動資料。' };
  const end = E.gameTimeMs(event.endAt);
  const period = `${shortTime(event.startAt)} ～ ${shortTime(event.endAt)}`;
  if (now <= end) {
    const days = Math.max(0, Math.ceil((end - now) / 86400000));
    return { event, state: 'running', text: `〈${event.name}〉${period}（還有約 ${days} 天）` };
  }
  return { event, state: 'ended', text: `〈${event.name}〉已在 ${shortTime(event.endAt)} 結束；下一期的資料還沒有，以下用這一期的加成條件試算。` };
}

const cardName = (idx, id) => {
  const c = idx.cards.get(id);
  return c ? E.cardLabel(idx, c) : '（空）';
};
const snapName = (idx, id) => {
  const s = idx.snaps.get(id);
  return s ? `［${s.title}］` : '（無快照）';
};

/** 每欄的加成標籤（遊戲樂團確認畫面：卡右上 ♪＝pt、快照右上＝獎章），百分比 */
export function slotLabels(idx, state, team, event) {
  const b = E.teamEventBonus(idx, state, team, event);
  return {
    slots: b.slots.map((s) => ({
      slot: s.slot,
      isLeader: s.slot === team.leaderSlot,
      card: s.cardId ? cardName(idx, s.cardId) : '（空）',
      snap: s.snapId ? snapName(idx, s.snapId) : '（無快照）',
      cardType: idx.cards.get(s.cardId)?.type,
      point: s.point / 100,
      item: s.item / 100,
    })),
    point: b.point / 100,
    item: b.item / 100,
  };
}

/** 某個加速數下的每場期望報酬（評價機率 × 每個評價的報酬；每個評價各自捨去） */
export function rewardAtBoost(idx, event, rankProbs, bonus, boost) {
  const out = { point: 0, item: 0, challengePoint: 0 };
  for (const { rank, p } of rankProbs) {
    const r = E.liveEventReward(idx, event, { rank, boost, bonus });
    out.point += p * r.point;
    out.item += p * r.item;
    out.challengePoint += p * r.challengePoint;
  }
  return out;
}

/** 評價分布的文字，例如「S 95%・A 5%」（高到低） */
export const ranksText = (rankProbs) =>
  rankProbs
    .slice()
    .sort((a, b) => b.rank - a.rank)
    .filter((r) => r.p > 0)
    .map((r) => `${r.name} ${Math.round(r.p * 100)}%`)
    .join('・');

/** 評價分布長條（D～SS 都列出，沒有的是 0） */
export function rankBars(idx, rankProbs) {
  const names = idx.game.eventCommon?.scoreRankNames ?? {};
  return Object.keys(names)
    .map(Number)
    .sort((a, b) => a - b)
    .map((rank) => ({ rank, name: names[rank], p: rankProbs.find((r) => r.rank === rank)?.p ?? 0 }));
}

/** 隊伍的唯一鍵（比較「推薦隊」與「目前的隊」是不是同一隊） */
export const teamKey = (t) => (t ? `${t.slots[t.leaderSlot]?.cardId}|${t.slots.map((s) => `${s.cardId}:${s.snapId ?? '-'}`).sort().join(',')}` : '');

/** 快取鍵：同一首、同條件、同持有資料就不用重算 */
export const cacheKey = ({ songId, diff, objective, mixWeight, perfectRate, life, locks, fingerprint, eventId }) =>
  JSON.stringify([songId, diff, objective, mixWeight, perfectRate, life, locks, fingerprint, eventId]);

/** 讀活動總表；失敗時回傳 null（介面顯示提示） */
export async function fetchEventTable(fetchFn = globalThis.fetch, url = EVENT_TABLE_URL) {
  try {
    const res = await fetchFn(url, { cache: 'no-store' });
    if (!res.ok) return null;
    const t = await res.json();
    return Array.isArray(t?.songs) ? t : null;
  } catch (e) {
    return null;
  }
}

/** 總表是否過期（持有資料或活動不同） */
export function eventTableStale(table, state, event) {
  if (!table) return true;
  return table.accountFingerprint !== E.stateFingerprint(state) || table.event?.id !== event?.id;
}

/**
 * 全曲目排行：每場期望報酬（含加速倍率）由高到低。
 * mix：總表只存 pt 最佳與獎章最佳兩隊，所以用「兩者各自除以全曲目最高值、各半相加」排序（近似，介面註明）。
 */
export function topSongs(table, objective, boost = 0, n = 10) {
  if (!table) return [];
  const rate = boost ? 5 * boost : 1;
  const rows = table.songs.filter((r) => r.point && r.item);
  const maxP = Math.max(...rows.map((r) => r.point.value));
  const maxI = Math.max(...rows.map((r) => r.item.value));
  const key = (r) => (objective === 'point' ? r.point.value : objective === 'item' ? r.item.value : 0.5 * (r.point.value / maxP) + 0.5 * (r.item.value / maxI));
  return rows
    .map((r) => ({
      id: r.id,
      title: r.title,
      level: r.level,
      score: key(r),
      point: r.point.value * rate,
      item: r.item.value * rate,
      proven: objective === 'item' ? r.item.proven : objective === 'point' ? r.point.proven : r.point.proven && r.item.proven,
      ranks: (objective === 'item' ? r.item : r.point).ranks,
      current: r.current ? { point: r.current.valuePoint * rate, item: r.current.valueItem * rate } : null,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, n);
}
