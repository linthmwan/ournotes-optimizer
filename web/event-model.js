// 活動模式的資料邏輯（不碰 DOM，有測試：tests/event-model.test.mjs）。畫面在 ui-event.js。
import * as E from '../src/engine/index.js?v=20261230-7';
import { orderEventTeam } from '../src/engine/challenge-score.js?v=20261230-7';

// 推薦隊切歌時固定非隊長的位置。試煉能力值也跟著同一格移動，不更改原始總表或手動隊。
export function orderRecommendation(idx, row) {
  if (!row?.team) return row;
  const team = orderEventTeam(idx, row.team);
  const ordered = { ...row, team };
  if (row.stat) ordered.stat = team.slots.map(slot => row.stat[row.team.slots.indexOf(slot)]);
  return ordered;
}

export const EVENT_TABLE_URL = 'presets/event-table.json';
export const EVENT_TABLE_COMMAND = 'node tools/refresh.mjs --skip-account --skip-data'; // 個人卡庫的總表由 refresh 重算（見 docs/new-event.md）
export const OBJECTIVES = [
  { id: 'mix', label: '兩者兼顧', hint: '以自選歌曲的最高 pt 為基準，在容許範圍內找最多獎章' },
  { id: 'point', label: '活動 pt', hint: '只看團員卡的 pt 加成' },
  { id: 'item', label: '活動獎章', hint: '只看快照的獎章加成' },
];
export const BOOSTS = Array.from({ length: 11 }, (_, i) => i); // 0～10
// 帳號資料的提醒（docs/event.md「綜合力的差距」與「2026-12-01 推薦隊實打與挑戰演出」）
export const POWER_GAP_NOTE =
  '帳號資料：團員 81 張、快照 89 張、角色等級 25 位、樂團道具 25 個、T.G.W RANK 16（都是 2026-12-10 的遊戲截圖）；編組畫面上那一隊的綜合力 1,392,775 與七項明細都和遊戲完全相等。帳號再升級時要更新抄錄檔並重算總表，否則評價機率會偏低。評價門檻附近（例：〈unravel〉實打只高 A 門檻 0.7%）每場會因技能順序上下跳一級。';

const pad = (n) => String(n).padStart(2, '0');
/** 「2026/11/29 15:00:00」→「11/29 15:00」 */
export const shortTime = (s) => {
  const m = String(s).match(/^\d{4}\/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/);
  return m ? `${Number(m[1])}/${Number(m[2])} ${pad(m[3])}:${m[4]}` : String(s);
};

/** 還沒開始的活動中最早的一期，資料裡沒有就回傳 null */
export function nextEvent(idx, now = Date.now()) {
  return (idx.game.events ?? []).filter(e => E.gameTimeMs(e.startAt) > now)
    .sort((a, b) => E.gameTimeMs(a.startAt) - E.gameTimeMs(b.startAt))[0] ?? null;
}

// 不到一天就改報小時、分鐘，一律捨去，免得讓人以為還有更多時間。
function timeLeft(ms) {
  if (ms >= 86400000) return `約 ${Math.ceil(ms / 86400000)} 天`;
  if (ms >= 3600000) return `約 ${Math.floor(ms / 3600000)} 小時`;
  return ms >= 60000 ? `約 ${Math.floor(ms / 60000)} 分鐘` : '不到 1 分鐘';
}

/**
 * 依時間選活動並說明狀態。parts 是 text 的分段（名稱、時間、補充），窄螢幕只在段落之間換行。
 * @returns {{ event, next, state: 'running'|'ended'|'none', text, parts }}
 */
export function eventStatus(idx, now = Date.now()) {
  const event = E.eventAt(idx, now);
  const next = nextEvent(idx, now);
  const status = (state, ...parts) => ({ event, next, state, parts: parts.filter(Boolean), text: parts.join('') });
  if (!event) return status('none', '目前沒有活動資料。', next && `下一期〈${next.name}〉${shortTime(next.startAt)} 開始。`);
  const end = E.gameTimeMs(event.endAt);
  const period = `${shortTime(event.startAt)} ～ ${shortTime(event.endAt)}`;
  if (now <= end) {
    // 暫定資料（tools/provisional.mjs）：社群主資料還沒有這一期，加成條件是從遊戲畫面抄的
    const note = event.provisional ? '・暫定資料：加成條件抄自遊戲畫面，每場的基礎 pt／道具沿用前幾期（還沒驗證）' : '';
    return status('running', `〈${event.name}〉`, `${period}（還有${timeLeft(end - now)}）`, note);
  }
  return status('ended', `〈${event.name}〉`, `已在 ${shortTime(event.endAt)} 結束；`,
    next ? `下一期〈${next.name}〉${shortTime(next.startAt)} 開始，` : '下一期的資料還沒有，', '以下用這一期的加成條件試算。');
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
export const cacheKey = ({ songId, diff, perfectRate, life, locks, fingerprint, eventId }) =>
  JSON.stringify([songId, diff, perfectRate, life, locks, fingerprint, eventId]);

// 總表固定為 EXPERT、全 PERFECT、滿血、無鎖定。不同條件必須另算。
export function matchingFrontier(table, version, searchVersion, input) {
  if (input.diff !== 'expert' || input.perfectRate !== 1 || input.life !== 1000 || input.locks.length ||
      table?.quick || table?.version !== version || table?.searchVersion !== searchVersion ||
      table?.accountFingerprint !== input.fingerprint || table?.event?.id !== input.eventId ||
      table?.perfectRate !== 1) return null;
  const row = table.songs?.find(r => r.id === input.songId);
  return row?.frontier?.length && row.frontier.every(e => e.proven && e.scoreProven && e.team) ? row.frontier : null;
}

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

// 進階排行與推薦歌曲共用同一隊的兩種收益，避免把兩隊的最高值合併顯示。
export function topSongs(table, objective, boost = 0, n = 10, playable = () => true, idx) {
  return goalSongs(table, objective, boost, n, playable, idx);
}

// ---------------- 依目的顯示（活動頁最上面的幾塊） ----------------
// 每一塊回答「為了這個目的，打哪首、用哪隊、每場拿多少」。資料全部來自活動總表（tools/build-event-table.mjs），不用當場算。
export const GOALS = [
  { id: 'point', label: '活動 pt', hint: '每場活動 pt 最高的歌和隊伍' },
  { id: 'item', label: '活動獎章', hint: '每場活動獎章最高的歌和隊伍' },
  { id: 'mix', label: '兩者兼顧', hint: '在可接受的 pt 損失範圍內找最多獎章' },
];
/** 平均分比最高評價（SS）門檻高不到這個比例時，提醒「需接近全 PERFECT」。實算高 2.1%、2.2% 的歌在 PERFECT 97% 也會掉評價 */
export const TIGHT_MARGIN = 0.03;

/** 這首歌現在能不能在一般演出打：還沒到開放時間的不行（例：活動 8 的〈葉有燈〉活動結束後才開放，活動期間只在試煉樂曲出現） */
export function songPlayable(idx, id, now = Date.now()) {
  const s = idx.songs.get(id);
  return !!s && (!s.releasedAt || E.gameTimeMs(s.releasedAt) <= now);
}

/** 歌單預設列幾首、按「顯示更多」後列幾首 */
export const GOAL_ROWS = 8;
export const GOAL_ROWS_MORE = 40;

/** 平均分比最高評價門檻高多少（比例；0.012＝高 1.2%）。沒有門檻回傳 null */
export function topRankMargin(row, entry) {
  const top = (row.thresholds ?? []).reduce((a, b) => (b[0] > (a?.[0] ?? -1) ? b : a), null);
  return top && top[1] > 0 && entry?.mean ? entry.mean / top[1] - 1 : null;
}

/** 推薦隊離 SS 門檻多遠的說明。總表以全 PERFECT 計算 */
export function marginText({ margin, tight } = {}) {
  if (margin == null) return '';
  const percent = (Math.abs(margin) * 100).toFixed(1) + '%';
  return margin < 0 ? '平均分低於 SS 門檻 ' + percent : '平均分高於 SS 門檻 ' + percent + (tight ? '，需接近全 PERFECT' : '');
}

/** 讀回 SKIP 的最高評價。鍵是 live-歌曲 或 challenge-活動-歌曲。不認得的評價與已不在資料裡的活動不留 */
export function readSkipRanks(idx, text) {
  let saved;
  try { saved = JSON.parse(text); } catch { /* 壞掉的內容當成沒有 */ }
  const names = idx.game.eventCommon?.scoreRankNames ?? {};
  return new Map(Object.entries(saved && typeof saved === 'object' ? saved : {}).filter(([key, rank]) => {
    const [, eventId] = key.match(/^(?:live|challenge-(\d+))-\d+$/) ?? [null, null];
    return Number.isInteger(rank) && Object.hasOwn(names, rank) && eventId !== null && (eventId === undefined || !!E.eventById(idx, Number(eventId)));
  }));
}

/**
 * 某個目的的歌單（高到低）。pt 同分時優先獎章，獎章同分時優先 pt，兩項相同時依歌曲 ID 固定顯示順序。playable(id)＝這首現在能不能在一般演出打（沒開放的不列）。
 * @returns [{ id, title, level, point, item（這一隊每場的 pt／獎章，已乘加速倍率）, bonus: { point, item }（%）, ranks, topProb, margin, tight, mean, power, team, proven, scoreProven }]
 */
export function goalSongs(table, goal, boost = 0, n = 8, playable = () => true, idx) {
  if (!table) return [];
  const event = idx && E.eventById(idx, table.event?.id);
  const rate = boost ? 5 * boost : 1;
  // 搜尋仍以未捨去的期望值比較。顯示報酬則在每一種評價先乘加速、捨去小數，再取平均。
  const payout = e => event && e.bonus && e.ranks
    ? rewardAtBoost(idx, event, e.ranks.map(([rank,p]) => ({rank,p})), e.bonus, boost)
    : { point: e.valuePoint == null ? null : e.valuePoint * rate, item: e.valueItem == null ? null : e.valueItem * rate };
  const all = table.songs.filter((r) => r.point && r.item && playable(r.id));
  const maxP = Math.max(...all.map((r) => r.point.valuePoint ?? r.point.value));
  const maxI = Math.max(...all.map((r) => r.item.valueItem ?? r.item.value));
  const limited = goal === 'mix' && table.minPoint != null;
  const field = limited ? 'balanced' : goal;
  const rows = all.filter(r => r[field] && (!limited || r[field].valuePoint + 1e-9 >= table.minPoint));
  const key = (e) => (goal === 'point' ? e.valuePoint : goal === 'item' || limited ? e.valueItem : 0.5 * (e.valuePoint / maxP) + 0.5 * (e.valueItem / maxI));
  const topRank = (r) => Math.max(...(r.thresholds ?? [[0]]).map((x) => x[0]));
  return rows
    .map((r) => {
      const entry = r[field];
      const e = { ...entry, valuePoint: entry.valuePoint ?? (goal === 'point' ? entry.value : null),
        valueItem: entry.valueItem ?? (goal === 'item' ? entry.value : null) };
      const margin = topRankMargin(r, e);
      return {
        id: r.id,
        title: r.title,
        level: r.level,
        score: key(e),
        ...payout(e),
        current: r.current ? payout(r.current) : null,
        bonus: e.bonus && { point: e.bonus.point / 100, item: e.bonus.item / 100 },
        ranks: e.ranks,
        topProb: e.ranks?.find((x) => x[0] === topRank(r))?.[1] ?? 0,
        margin,
        tight: margin !== null && margin >= 0 && margin < TIGHT_MARGIN,
        mean: e.mean,
        power: e.power,
        team: e.team,
        proven: e.proven,
        scoreProven: e.scoreProven,
      };
    })
    .sort((a, b) => {
      // 歌單比較同一隊在所選加速下的實際期望報酬，保留顯示四捨五入前的精度。
      // 舊版未指定 pt 下限的兼顧表，仍依原有加權值排序。
      const primary = goal === 'point' ? b.point - a.point
        : goal === 'item' || limited ? b.item - a.item : b.score - a.score;
      if (Math.abs(primary) > 1e-9) return primary;
      const secondary = goal === 'point' ? b.item - a.item : goal === 'item' || limited ? b.point - a.point : 0;
      if (Math.abs(secondary) > 1e-9) return secondary;
      return a.id - b.id;
    })
    .slice(0, n);
}

/**
 * 兩支隊伍差在哪（換隊時要動哪幾張）：other 有、base 沒有的卡與快照；隊長有沒有換人。
 * @returns {{ same, cards: [標籤], snaps: [標籤], leaderChanged }}
 */
export function teamDiff(idx, base, other) {
  if (!base || !other) return null;
  const bc = new Set(base.slots.map((s) => s.cardId));
  const bs = new Set(base.slots.map((s) => s.snapId));
  const cards = other.slots.filter((s) => s.cardId && !bc.has(s.cardId)).map((s) => cardName(idx, s.cardId));
  const snaps = other.slots.filter((s) => s.snapId && !bs.has(s.snapId)).map((s) => snapName(idx, s.snapId));
  const leaderChanged = base.slots[base.leaderSlot]?.cardId !== other.slots[other.leaderSlot]?.cardId;
  // 卡和快照都一樣，但快照裝在不同人身上，也算不同隊
  const pairs = (t) => t.slots.map((s) => `${s.cardId}:${s.snapId ?? '-'}`).sort().join(',');
  const moved = !cards.length && !snaps.length && pairs(base) !== pairs(other);
  return { same: !cards.length && !snaps.length && !leaderChanged && !moved, cards, snaps, leaderChanged, moved };
}

/** teamDiff 的一句話（baseName＝拿來比的那一隊叫什麼） */
export function teamDiffText(d, baseName) {
  if (!d) return '';
  if (d.same) return `和${baseName}同一隊`;
  const parts = [];
  if (d.cards.length) parts.push(`換 ${d.cards.length} 張卡（${d.cards.join('、')}）`);
  if (d.snaps.length) parts.push(`換 ${d.snaps.length} 張快照（${d.snaps.join('、')}）`);
  if (d.moved) parts.push('快照換人裝');
  if (d.leaderChanged) parts.push('隊長換人');
  return `和${baseName}比：${parts.join('，')}`;
}

/** 試煉樂曲：每首的隊伍與分數、合計、報酬階段。總表沒有 trial 回傳 null */
export function trialView(table) {
  const t = table?.trial;
  if (!t?.songs?.length) return null;
  const steps = (t.steps ?? []).slice().sort((a, b) => a - b);
  const total = t.songs.reduce((a, s) => a + s.mean, 0);
  const last = steps.at(-1) ?? null;
  return {
    difficulty: t.difficulty ?? 'expert',
    songs: t.songs,
    total,
    steps,
    reached: steps.filter((s) => total >= s).length,
    last,
    next: steps.find((s) => total < s) ?? null,
    ratio: last ? total / last : null,
  };
}

/**
 * 挑戰演出：每首的隊伍與每場報酬（cost＝消耗的挑戰 pt，倍率照遊戲的表）。總表沒有 challenge 回傳 null。
 * @returns {{ costs: [{ cost, rate }], cost, rate, songs: [{ …總表的欄位, point, item（已乘倍率）, bonus（%）, maxBonus（%）, topProb, topName }], missing, sameTeam } | null}
 */
export function challengeView(idx, table, cost) {
  const c = table?.challenge;
  if (!c?.songs?.length) return null;
  const costs = (idx.game.eventCommon.challengeBoost ?? []).map((b) => ({ cost: b.cost, rate: b.eventPointRate }));
  const pick = costs.find((x) => x.cost === cost) ?? costs.at(-1) ?? { cost: 200, rate: 1 };
  const names = idx.game.eventCommon.scoreRankNames;
  const top = Math.max(...Object.keys(names).map(Number));
  const pc = (b) => ({ point: b.point / 100, item: b.item / 100 });
  // 遊戲是乘完消耗倍率才捨去小數，所以不能拿總表的值（消耗 200、已捨去）直接乘：那樣獎章會少幾個
  const event = E.eventById(idx, table.event?.id);
  const reward = (s) => {
    if (!event?.challengePoint) return { point: s.point * pick.rate, item: s.item * pick.rate };
    const sum = { point: 0, item: 0 };
    for (const [rank, p] of s.ranks) {
      const r = E.challengeEventReward(idx, event, { rank, cost: pick.cost, bonus: s.bonus });
      sum.point += p * r.point;
      sum.item += p * r.item;
    }
    return sum;
  };
  const songs = c.songs.map((s) => ({ ...s, ...reward(s), bonus: pc(s.bonus), maxBonus: pc(s.maxBonus), topName: names[top], topProb: s.ranks.find((x) => x[0] === top)?.[1] ?? 0 }));
  return { costs, cost: pick.cost, rate: pick.rate, songs, missing: c.missing ?? [], sameTeam: songs.every((s) => teamKey(s.team) === teamKey(songs[0].team)) };
}

/** 試煉隊每欄的標籤（能力值加成 %）。stat＝總表存的 [{ card, snap }]（萬分比） */
export function trialSlotLabels(idx, team, stat) {
  return team.slots.map((s, i) => ({
    slot: i,
    isLeader: i === team.leaderSlot,
    card: s.cardId ? cardName(idx, s.cardId) : '（空）',
    snap: s.snapId ? snapName(idx, s.snapId) : '（無快照）',
    cardType: idx.cards.get(s.cardId)?.type,
    cardStat: (stat?.[i]?.card ?? 0) / 100,
    snapStat: (stat?.[i]?.snap ?? 0) / 100,
  }));
}

// SKIP 沿用歌曲紀錄的評價。團員卡和快照的加成互相獨立，每名角色只能選一張卡。
export function skipTeam(idx, state, event) {
  const best = (ids, bonus, group) => {
    const byGroup = new Map();
    for (const id of ids) {
      const value = bonus(idx,state,event,id).value, key = group(id);
      const prev = byGroup.get(key);
      if (!prev || value > prev.value) byGroup.set(key,{id,value});
    }
    return [...byGroup.values()].sort((a,b)=>b.value-a.value || a.id-b.id).slice(0,5);
  };
  const cards = best(E.ownedCardIds(idx,state),E.cardEventBonus,id=>idx.cards.get(id).characterId);
  if (cards.length < 5) return null;
  const snaps = best(E.ownedSnapIds(idx,state),E.snapEventBonus,id=>id);
  const slots = cards.map(({id},i)=>({cardId:id,snapId:snaps[i]?.id ?? null}));
  const leaderSlot = E.LEADER_SLOT;
  [slots[0],slots[leaderSlot]] = [slots[leaderSlot],slots[0]];
  return {slots,leaderSlot};
}

export function skipReward(idx, state, event, {rank, boost=0, cost, challenge=false, team=skipTeam(idx,state,event)}) {
  if (!team) return null;
  const bonus = E.teamEventBonus(idx,state,team,event);
  const reward = challenge ? E.challengeEventReward : E.liveEventReward;
  return {team, bonus, ...reward(idx,event,{rank,boost,cost,bonus})};
}

// 活動推薦頁只重算這支隊伍。一般與挑戰演出均先乘消耗倍率再捨去。
export function evaluateEventPick(idx, state, event, team, song, pc, opts) {
  const { goal } = opts;
  if (goal === 'skip') return skipReward(idx, state, event, { ...opts, team });
  if (!pc || pc.musicId !== song.id) throw new Error('樂曲與譜面不符');
  if (goal === 'trial') {
    const power = E.challengeTeamPower(idx, state, team, event, song.id, E.computeTeamPower);
    const mean = E.teamOrderScores(idx, state, team, pc, power, opts).average;
    return { team, mean, power: power.total, stat: E.teamStatBonus(idx, state, team, event).slots };
  }
  const challenge = goal === 'challenge';
  const ev = challenge ? E.evaluateChallengeTeam(idx, state, team, event, song.id, pc, opts)
    : E.evaluateEventTeam(idx, state, team, song, pc, event, opts);
  const top = Math.max(...song.scoreRanks.map(([rank]) => rank));
  return {
    ...ev.expected, team, power: ev.power.total, mean: challenge ? ev.average : ev.score.total,
    ranks: ev.rankProbs.map(({rank, p}) => [rank, p]), topProb: ev.rankProbs.find(r => r.rank === top)?.p ?? 0,
    evaluation: ev,
  };
}
