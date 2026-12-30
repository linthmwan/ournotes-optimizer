// 養成建議（試算、未實測）：對帳號做「單步升級」，每一步都重新編隊，看最佳分數增加多少。不碰 DOM；測試：tests/growth-model.test.mjs。
// 只報分數增益，不報素材成本（素材資料未驗證）。
//
// 精確且夠快的作法：
//   新最佳＝max(原最佳, 升級後「分數高於原最佳」的最佳隊)。optimizeTeam 帶 scoreFloor＝原最佳，分枝定界會剪掉所有不可能超過的組合，
//   升級沒有用的時候幾乎立刻結束；結果仍然是模型內的最佳（不是近似）。
//   「卡×快照」表也共用：綜合力表 a 只清掉這次升級影響到的卡或快照；技能權重表 q 只在演出技能 Lv 改變時清掉那張卡。
import * as E from '../src/engine/index.js?v=20261230-7';

const clone = (s) => JSON.parse(JSON.stringify(s));
const cardName = (idx, c) => `${(idx.characters.get(c.characterId)?.name ?? '').replace(/^.*\/\s*/, '')}［${c.title}］`;

/**
 * 所有單步升級（以主資料允許的範圍為準）。
 * @returns [{ id, kind, label, detail, apply(state) → 新 state, inval: { a: 'all'|{cards?, snaps?}, qCards?: [] } }]
 */
export function upgradeCandidates(idx, state) {
  const out = [];
  const setCard = (st, id, patch) => { const r = E.resolveCard(idx, st, id); st.cards[id] = { owned: true, level: r.level, awake: r.awake, rank: r.rank, liveSkillLevel: r.liveSkillLevel, ...(st.cards[id] ?? {}), ...patch }; };
  const setSnap = (st, id, patch) => { const r = E.resolveSnap(idx, st, id); st.snaps[id] = { owned: true, level: r.level, rank: r.rank, ...(st.snaps[id] ?? {}), ...patch }; };
  for (const id of E.ownedCardIds(idx, state)) {
    const c = idx.cards.get(id);
    const r = E.resolveCard(idx, state, id);
    const nm = cardName(idx, c);
    if (r.liveSkillLevel < 5) out.push({ id: `skill:${id}`, kind: '演出技能', label: nm, detail: `演出技能 Lv${r.liveSkillLevel} → ${r.liveSkillLevel + 1}`, cardId: id, apply: (st) => { const s2 = clone(st); setCard(s2, id, { liveSkillLevel: r.liveSkillLevel + 1 }); return s2; }, inval: { a: { cards: [] }, qCards: [id] } });
    const lim = E.levelLimit(idx, c, r.awake);
    if (r.level < lim) out.push({ id: `level:${id}`, kind: '卡片等級', label: nm, detail: `Lv${r.level} → ${lim}（目前上限）`, cardId: id, apply: (st) => { const s2 = clone(st); setCard(s2, id, { level: lim }); return s2; }, inval: { a: { cards: [id] } } });
    if (r.awake < E.maxAwake()) out.push({ id: `awake:${id}`, kind: '特訓', label: nm, detail: `特訓 ${r.awake} → ${r.awake + 1}（等級不變）`, cardId: id, apply: (st) => { const s2 = clone(st); setCard(s2, id, { awake: r.awake + 1 }); return s2; }, inval: { a: { cards: [id] } } });
    if (r.rank < E.maxRank(idx, c)) out.push({ id: `rank:${id}`, kind: '覺醒', label: nm, detail: `覺醒 ${r.rank} → ${r.rank + 1}`, cardId: id, apply: (st) => { const s2 = clone(st); setCard(s2, id, { rank: r.rank + 1 }); return s2; }, inval: { a: { cards: [id] } } });
  }
  for (const id of E.ownedSnapIds(idx, state)) {
    const sn = idx.snaps.get(id);
    const r = E.resolveSnap(idx, state, id);
    const lim = E.snapLevelLimit(idx, sn, r.rank);
    if (r.level < lim) out.push({ id: `snapLevel:${id}`, kind: '快照等級', label: sn.title, detail: `Lv${r.level} → ${lim}（目前上限）`, snapId: id, apply: (st) => { const s2 = clone(st); setSnap(s2, id, { level: lim }); return s2; }, inval: { a: { snaps: [id] } } });
    if (r.rank < E.maxSnapRank(idx, sn)) out.push({ id: `snapRank:${id}`, kind: '快照突破', label: sn.title, detail: `突破 ${r.rank} → ${r.rank + 1}（等級不變）`, snapId: id, apply: (st) => { const s2 = clone(st); setSnap(s2, id, { rank: r.rank + 1 }); return s2; }, inval: { a: { snaps: [id] }, sigSnaps: [id] } });
  }
  const acc = state.account ?? {};
  for (const it of idx.game.account.bandItems) {
    const lv = acc.bandItemLevels?.[it.id] ?? 0;
    if (lv < it.maxLevel) out.push({ id: `item:${it.id}`, kind: '樂團道具', label: `${idx.bands.get(it.bandId)?.name ?? ''}・${it.name}`, detail: `Lv${lv} → ${lv + 1}`, apply: (st) => { const s2 = clone(st); s2.account.bandItemLevels = { ...(s2.account.bandItemLevels ?? {}), [it.id]: lv + 1 }; return s2; }, inval: { a: { cards: [] } } });
  }
  for (const ch of idx.game.characters) {
    const lv = acc.characterRanks?.[ch.id] ?? 1;
    if (lv >= idx.game.account.characterRankMax) continue;
    const apply = (st) => { const s2 = clone(st); s2.account.characterRanks = { ...(s2.account.characterRanks ?? {}), [ch.id]: lv + 1 }; return s2; };
    // 角色等級只改變那個角色的卡的基礎值；若角色總等級跨過門檻（全體加成改變）才要全部重算
    const totalChanges = E.totalRankBonus(idx, acc).bonus !== E.totalRankBonus(idx, apply(state).account).bonus;
    const chCards = idx.game.cards.filter((c) => c.characterId === ch.id).map((c) => c.id);
    out.push({ id: `char:${ch.id}`, kind: '角色等級', label: ch.name, detail: `Lv${lv} → ${lv + 1}`, apply, inval: { a: totalChanges ? 'all' : { cards: chCards } } });
  }
  return out;
}

function cacheFor(base, inval) {
  let a;
  if (inval.a === 'all') a = new Map();
  else {
    const cards = new Set((inval.a.cards ?? []).map((x) => `${x}:`));
    const snaps = new Set((inval.a.snaps ?? []).map((x) => `:${x}`));
    a = new Map();
    for (const [k, v] of base.a) {
      const i = k.indexOf(':');
      if (cards.has(k.slice(0, i + 1)) || snaps.has(k.slice(i))) continue;
      a.set(k, v);
    }
  }
  let q = base.q;
  if (inval.qCards?.length) {
    const pre = new Set(inval.qCards.map((x) => `${x}|`));
    q = new Map([...base.q].filter(([k]) => !pre.has(k.slice(0, k.indexOf('|') + 1))));
  } else q = new Map(base.q);
  let sig = base.sig;
  if (inval.sigSnaps?.length) {
    const suf = new Set(inval.sigSnaps.map((x) => `:${x}`));
    sig = new Map([...base.sig].filter(([k]) => !suf.has(k.slice(k.lastIndexOf(':'))))); // 鍵＝樂曲:卡:快照
  }
  return { a, q, sig };
}

/** 一首歌的基準：目前最佳分數與共用快取。 */
export function songBase(idx, state, song, pc, opts = {}, aShared = null) {
  const cache = { a: aShared ?? new Map(), q: new Map(), sig: new Map() };
  const r = E.optimizeTeam(idx, state, song, pc, { perfectRate: opts.perfectRate, lifeAtActivation: opts.lifeAtActivation, pairCache: cache });
  if (!r.team) throw new Error(E.TOO_FEW_CHARACTERS); // 沒有鎖定和分數門檻時，只有這個原因會組不出隊伍
  return { best: r.score.total, team: r.team, cache };
}

/** 單一升級在這首歌的增益（重新編隊後的最佳分數 − 原最佳；不會是負的）。 */
export function upgradeGain(idx, state, song, pc, opts, base, cand) {
  const st2 = cand.apply(state);
  const r = E.optimizeTeam(idx, st2, song, pc, { perfectRate: opts.perfectRate, lifeAtActivation: opts.lifeAtActivation, pairCache: cacheFor(base.cache, cand.inval), scoreFloor: base.best + 0.5 });
  return r.team ? { gain: r.score.total - base.best, team: r.team } : { gain: 0, team: null };
}

// 讓出執行緒：用 MessageChannel（背景分頁的 setTimeout 會被瀏覽器限制成每秒一次，長時間試算會慢很多）
const tick = () => new Promise((r) => { const ch = new MessageChannel(); ch.port1.onmessage = () => { ch.port1.close(); r(); }; ch.port2.postMessage(0); });
const aborted = (signal) => { if (signal?.aborted) throw Object.assign(new Error('已取消'), { name: 'AbortError' }); };

/** 這首歌：每個單步升級的增益（由大到小；增益 0 的也列出）。 */
export async function growthForSong(idx, state, song, pc, opts = {}, ctl = {}) {
  const base = songBase(idx, state, song, pc, opts);
  const cands = upgradeCandidates(idx, state);
  const out = [];
  for (let i = 0; i < cands.length; i++) {
    aborted(ctl.signal);
    const g = upgradeGain(idx, state, song, pc, opts, base, cands[i]);
    out.push({ cand: cands[i], gain: g.gain, gainPct: (g.gain / base.best) * 100, team: g.team });
    if (i % 4 === 3) { ctl.onProgress?.(i + 1, cands.length); await tick(); }
  }
  ctl.onProgress?.(cands.length, cands.length);
  return { base: base.best, items: out.sort((x, y) => y.gain - x.gain) };
}

/**
 * 全曲目平均增益：每首都精確重算。cands 可以只給一部分（例如這首的前 n 名）以縮短時間。
 * @param songs [{ song, pc }]
 */
export async function growthAllSongs(idx, state, songs, opts = {}, ctl = {}) {
  const cands = ctl.cands ?? upgradeCandidates(idx, state);
  const sum = new Map(cands.map((c) => [c.id, 0]));
  const aShared = new Map();
  const total = songs.length * cands.length;
  let done = 0;
  for (const { song, pc } of songs) {
    aborted(ctl.signal);
    const base = songBase(idx, state, song, pc, opts, aShared);
    for (const c of cands) {
      aborted(ctl.signal);
      sum.set(c.id, sum.get(c.id) + upgradeGain(idx, state, song, pc, opts, base, c).gain / base.best);
      done++;
      if (done % 8 === 0) { ctl.onProgress?.(done, total); await tick(); }
    }
  }
  ctl.onProgress?.(total, total);
  return cands.map((c) => ({ cand: c, avgGainPct: (sum.get(c.id) / songs.length) * 100 })).sort((x, y) => y.avgGainPct - x.avgGainPct);
}

/**
 * 全曲目試算的預設範圍：只試算「出現在總表各首前 3 名隊伍裡」的卡與快照，以及這些卡所屬樂團的道具、角色等級。
 * 其他升級極少讓排名改變；要全部試算時直接用 upgradeCandidates 的結果。
 */
export function relevantCandidates(idx, cands, table) {
  if (!table) return cands;
  const keys = new Set(table.songs.flatMap((r) => [r.team, ...(r.alts ?? []).map((a) => a.team)]));
  const cards = new Set();
  const snaps = new Set();
  for (const k of keys) for (const s of table.teams[k]?.slots ?? []) { cards.add(s.cardId); if (s.snapId != null) snaps.add(s.snapId); }
  const bands = new Set([...cards].map((c) => idx.cards.get(c)?.bandId));
  const chars = new Set([...cards].map((c) => idx.cards.get(c)?.characterId));
  const items = new Map(idx.game.account.bandItems.map((i) => [`item:${i.id}`, i.bandId]));
  return cands.filter((c) => {
    if (c.cardId != null) return cards.has(c.cardId);
    if (c.snapId != null) return snaps.has(c.snapId);
    if (items.has(c.id)) return bands.has(items.get(c.id));
    if (c.id.startsWith('char:')) return chars.has(Number(c.id.slice(5)));
    return true;
  });
}
