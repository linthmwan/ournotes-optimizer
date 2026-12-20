// 主資料來源：Haneoka 的公開 API（https://docs.haneoka.org，免登入、開放程式取用）。
// 社群主資料庫 bandori-sirius/master-db-tc 在 2026-12 不見了（HTTP 404），改用這裡（D23）。
//
// 做法：不另外寫一套轉檔，而是把 API 每一筆附的「原始列」（raw）放回 Master*.json 的格式，
// 疊在本機最後一份完整主資料上面，後面的 tools/build-data.mjs 完全不用改。
//   - 卡、快照、技能、歌曲、評價門檻、活動、挑戰樂曲、文字：用 API 的。
//   - API 沒有給原始列的表（成長曲線、計分係數、帳號加成…）：沿用本機最後一份。這些表很少動，
//     沿用了哪些、API 能核對的核對了什麼，都會印出來並寫進 SOURCE.json。
//   - 站方回「Content is not public」的東西（還沒公開的卡、整包原始檔）就當作沒有，不找別的路去拿。
//
// 這個檔只有「抓」（fetchHaneoka）和「轉」（overlayTables，純函式，tests/haneoka.test.mjs）。

export const HANEOKA = 'https://haneoka.org/api/v1/';
const PAGE_LIMIT = { events: 3 }; // 活動一筆就 200 KB，其他一次 20 筆
const BATCH = 20;

/** 抓需要的資源。get(url, what) → JSON（錯誤處理由呼叫端負責）。回傳 { cards, snaps, songs, events, reference, challenge, requests } */
export async function fetchHaneoka(get, { onProgress = () => {} } = {}) {
  let requests = 0;
  const call = async (p, what) => {
    requests++;
    return get(HANEOKA + p, what);
  };
  const all = async (resource, label) => {
    const index = await call(resource, `查${label}清單`);
    const ids = Object.keys(index.entries ?? index);
    if (!ids.length || ids.some((x) => !/^\d+$/.test(x))) throw new Error(`Haneoka 的 ${resource} 清單格式跟以前不一樣`);
    const out = {};
    const size = PAGE_LIMIT[resource] ?? BATCH;
    for (let i = 0; i < ids.length; i += size) {
      const part = ids.slice(i, i + size);
      const r = await call(`${resource}?${part.map((x) => `id=${x}`).join('&')}`, `下載${label}`);
      if (!r.items) throw new Error(`Haneoka 的 ${resource} 批次查詢格式跟以前不一樣（沒有 items）`);
      Object.assign(out, r.items);
    }
    const lost = ids.filter((x) => !out[x]);
    if (lost.length) throw new Error(`Haneoka 的 ${resource} 清單上有、卻拿不到的：${lost.join(',')}`);
    onProgress(`${label} ${ids.length} 筆`);
    return out;
  };
  const cards = await all('cards', '團員卡');
  const snaps = await all('support-cards', '快照');
  const songs = await all('songs', '歌曲');
  const events = await all('events', '活動');
  const reference = await call('skill-reference', '下載技能條件表');
  const challenge = await call('challenge', '下載挑戰樂曲');
  return { cards, snaps, songs, events, reference, challenge: challenge.entries ?? challenge, requests };
}

// 語言順序：[日, 英, 繁, 簡, 韓]
const textRow = (id, arr) => ({ _id: id, _japanese: arr?.[0] ?? '', _english: arr?.[1] ?? '', _traditionalChinese: arr?.[2] ?? '', _simplifiedChinese: arr?.[3] ?? '', _korean: arr?.[4] ?? '' });

/** 毫秒 → 主資料的時間字串。主資料寫的是日本時間（UTC+9） */
export function masterTime(ms) {
  if (!Number.isFinite(ms)) throw new Error(`不是時間：${ms}`);
  const d = new Date(ms + 9 * 3600e3).toISOString(); // 2026-12-19T15:00:00.000Z
  return `${d.slice(0, 10).replace(/-/g, '/')} ${d.slice(11, 19)}`;
}

/** API 的資料 → { 表名: [原始列…] }，列的鍵值和 Master*.json 相同 */
export function toMasterRows(api) {
  const out = {};
  const seen = {};
  const put = (table, row, key = row?._id) => {
    if (!row || key === undefined) throw new Error(`Haneoka 的資料缺原始列（${table}）`);
    seen[table] ??= new Map();
    const before = seen[table].get(key);
    if (before) {
      if (JSON.stringify(before) !== JSON.stringify(row)) throw new Error(`Haneoka 的 ${table} ${key} 出現兩種內容`);
      return;
    }
    seen[table].set(key, row);
    (out[table] ??= []).push(row);
  };
  const text = (id, arr) => id && Array.isArray(arr) && arr.some(Boolean) && put('MasterText', textRow(id, arr));
  const skill = (s, defTable, effTable) => {
    if (!s) return;
    put(defTable, s.raw);
    text(s.raw._nameTextID, s.skillName);
    text(s.raw._descriptionTextFormatID, s.description);
    for (const e of s.effects) put(effTable, e.raw);
  };

  for (const c of Object.values(api.cards)) {
    put('MasterMemberCard', c.raw);
    text(c.raw._subtitleTextID, c.prefix);
    const r = c.resolvedSkills ?? {};
    skill(r.leader, 'MasterLeaderSkill', 'MasterLeaderSkillEffect');
    skill(r.live, 'MasterLiveSkill', 'MasterLiveSkillEffect');
    skill(r.gekisou, 'MasterGekisouSkill', 'MasterGekisouSkillEffect');
  }
  for (const s of Object.values(api.snaps)) {
    put('MasterSupportCard', s.raw);
    text(s.raw._descriptionTextID, s.prefix);
    text(s.raw._nameTextID, s.cardName);
    for (const x of s.resolvedSkills?.support ?? []) skill(x, 'MasterSupportSkill', 'MasterSupportSkillEffect');
    for (const x of s.resolvedSkills?.gekisouSupport ?? []) skill(x, 'MasterGekisouSupportSkill', 'MasterGekisouSupportSkillEffect');
  }
  for (const s of Object.values(api.songs)) {
    put('MasterLiveMusic', s.raw);
    text(s.raw._titleTextID, s.musicTitle);
    for (const d of Object.values(s.difficulty)) put('MasterLiveMusicScore', { _id: d.scoreId, _musicScoreLevel: d.playLevel, _musicScoreDisplayLevel: d.displayLevel, _fullComboCount: d.noteCount });
    for (const r of s.scoreRanks ?? []) put('MasterLiveScoreRank', r.raw);
  }
  for (const [table, key] of [['MasterSkillTarget', 'targets'], ['MasterSkillCondition', 'conditions'], ['MasterSkillConditionSet', 'conditionSets'], ['MasterSkillCumulativeCondition', 'cumulativeConditions']]) {
    const rows = api.reference[key];
    if (!Array.isArray(rows) || !rows.length) throw new Error(`Haneoka 的技能條件表少了 ${key}`);
    for (const r of rows) put(table, r.raw);
  }
  for (const e of Object.values(api.events)) {
    const id = Number(e.id);
    const nameId = `Event_Name_${String(id).padStart(4, '0')}`;
    const g = e.rewardGroups;
    put('MasterEvent', {
      _id: id,
      _nameTextId: nameId,
      _startAt: masterTime(e.startAt[0]),
      _endAt: masterTime(e.endAt[0]),
      _displayEndAt: masterTime(e.displayEndAt[0]),
      _eventType: e.eventType,
      _storyChapterId: e.storyChapterId,
      _eventItemId: e.eventItem.resourceId,
      _isRankingDisabled: e.rankingDisabled,
      _liveEventRewardGroup: g.liveEventReward,
      _liveEventPointGroup: g.liveEventPoint,
      _challengeLiveEventRewardGroup: g.challengeLiveEventReward,
      _challengeLiveEventPointGroup: g.challengeLiveEventPoint,
      _musicId: e.musicId,
    });
    text(nameId, e.title);
    const itemName = `Item_Name_${e.eventItem.resourceId}`;
    put('MasterItem', { _id: e.eventItem.resourceId, _nameTextId: itemName });
    text(itemName, e.eventItem.name);
    for (const x of e.effects) put('MasterEventEffect', x.raw);
    for (const t of ['MasterLiveEventPoint', 'MasterLiveEventReward', 'MasterChallengeLiveEventPoint', 'MasterChallengeLiveEventReward']) for (const x of e.support?.[t] ?? []) put(t, x.raw);
  }
  // 挑戰樂曲／試煉樂曲：哪一期、哪首、那時的屬性在歌曲的 challengeEvents；順序用 challenge 的編號
  const order = new Map();
  for (const [id, c] of Object.entries(api.challenge)) {
    const song = Number(String(c.songHref).match(/song=(\d+)/)?.[1]);
    if (!song) throw new Error(`Haneoka 的挑戰樂曲 ${id} 看不出是哪首歌`);
    if (!order.has(song)) order.set(song, []);
    order.get(song).push(Number(id));
  }
  const pairs = Object.values(api.songs).flatMap((s) => (s.challengeEvents ?? []).map((x) => ({ song: s.raw._id, event: Number(x.id), musicType: x.musicType })));
  for (const p of pairs.sort((a, b) => a.event - b.event)) {
    const isTry = api.events[p.event]?.eventType === 2;
    const ids = order.get(p.song) ?? [];
    if (!isTry && !ids.length) throw new Error(`Haneoka 的挑戰樂曲對不起來（活動 ${p.event}、歌 ${p.song}）`);
    if (isTry) put('MasterTryMusic', { _eventId: p.event, _liveMusicId: p.song, _liveMusicType: p.musicType }, `${p.event}:${p.song}`);
    else put('MasterChallengeMusic', { _id: ids.shift(), _eventId: p.event, _liveMusicId: p.song, _musicType: p.musicType });
  }
  return out;
}

// 各表用什麼認出「同一列」
const KEY = { MasterTryMusic: (r) => `${r._eventId}:${r._liveMusicId}` };
const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b) || (a === undefined && b === '') || (b === undefined && a === '');

/**
 * 把 API 的列疊到本機最後一份完整主資料上。
 * base：{ 表名: 列陣列 }（要含 toMasterRows 會用到的每一張表）。
 * 回傳 { tables, added, changed, missing }：
 *   added[表] ＝新增的列數；changed ＝既有列裡值不一樣的欄位（{table,key,field,before,after}）；
 *   missing[表] ＝本機有、API 沒有的鍵（保留本機的）。
 */
export function overlayTables(base, rows) {
  const tables = {};
  const added = {};
  const changed = [];
  const missing = {};
  for (const [table, list] of Object.entries(rows)) {
    if (!base[table]) throw new Error(`本機的主資料沒有 ${table}`);
    const keyOf = KEY[table] ?? ((r) => r._id);
    const fresh = new Map(list.map((r) => [keyOf(r), r]));
    const merged = base[table].map((r) => {
      const n = fresh.get(keyOf(r));
      if (!n) {
        (missing[table] ??= []).push(keyOf(r));
        return r;
      }
      fresh.delete(keyOf(r));
      const o = { ...r };
      for (const [f, v] of Object.entries(n)) {
        if (sameValue(r[f], v)) continue;
        changed.push({ table, key: keyOf(r), field: f, before: r[f], after: v });
        o[f] = v;
      }
      return o;
    });
    let nextId = Math.max(0, ...base[table].map((r) => (Number.isFinite(r._id) ? r._id : 0)));
    for (const r of fresh.values()) merged.push(r._id === undefined ? { _id: ++nextId, ...r } : r);
    if (fresh.size) added[table] = fresh.size;
    tables[table] = merged;
  }
  return { tables, added, changed, missing };
}

/** 沿用舊表的風險：用 API 有給的部分核對（活動倍率）。回傳對不上的說明 */
export function checkKeptTables(base, api) {
  const problems = [];
  for (const e of Object.values(api.events)) {
    for (const [name, list, table, key] of [['一般演出', e.boosts?.live, 'MasterLiveMusicBoostBonus', '_consumedLiveBoostCount'], ['挑戰演出', e.boosts?.challenge, 'MasterChallengeMusicBoostBonus', '_consumedChallengePointCount']]) {
      for (const b of list ?? []) {
        const r = base[table].find((x) => x[key] === b.consumed);
        if (!r || r._eventPointRate !== b.pointRate || r._liveMusicRewardRate !== b.rewardRate) problems.push(`${name}消耗 ${b.consumed} 的倍率：本機 ${r?._eventPointRate}／${r?._liveMusicRewardRate}，來源 ${b.pointRate}／${b.rewardRate}`);
      }
    }
  }
  return [...new Set(problems)];
}
