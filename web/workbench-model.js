// 工作台的資料邏輯（不碰 DOM，Node 測試直接用：tests/workbench-model.test.mjs）。
// 畫面模組（ui-*.js）只呼叫這裡的函式，之後換皮不用動這份。
import * as E from '../src/engine/index.js?v=20261230-7';

export const NOISE_PCT = 2; // 技能順序隨機的浮動約 ±2%：差距小於這個＝「差不多」

// 以技能條件判斷，日後使用同一規則的卡片也要提示。
export function bandSkillTrial(idx, team) {
  const leader = idx.cards.get(team.slots[team.leaderSlot]?.cardId);
  const power = !!idx.skills.leader[leader?.leaderSkillId]?.levels[1].effects.some(e => e.cumulative?.type === 3001);
  const conditional = (skill, type) => skill?.levels[1].effects.some(e => e.condition?.some(c => c.type === type));
  const score = power || team.slots.some(({ cardId, snapId }) =>
    conditional(idx.skills.live[idx.cards.get(cardId)?.liveSkillId], 3001) ||
    idx.snaps.get(snapId)?.skillIds.some(id => conditional(idx.skills.snap[id], 4013)));
  return { power, score };
}

// 活動總表有各技能順序的評價分布（挑戰曲沒有平均分），其他情況依顯示的分數查表。
export function predictedRank(idx, songId, score, ranks) {
  const likely = ranks?.filter(([, p]) => p > 0).sort((a, b) => b[1] - a[1])[0];
  const rank = likely?.[0] ?? (Number.isFinite(score) ? E.scoreRankOf(idx, songId, Math.round(score)) : null);
  if (rank == null) return null;
  return { name: E.scoreRankName(idx, rank), probability: likely?.[1] ?? null };
}

/** 目前隊伍＋鎖定狀態 → 引擎的 locks。同一格的卡與快照都鎖 → 綁在一起（這張卡一定裝這張快照）。 */
export function enginelocks(team, lockCards, lockSnaps) {
  const out = [];
  const pairedSnaps = new Set();
  for (const s of team.slots) {
    if (s.cardId == null || !lockCards.has(s.cardId)) continue;
    if (s.snapId != null && lockSnaps.has(s.snapId)) {
      out.push({ cardId: s.cardId, snapId: s.snapId });
      pairedSnaps.add(s.snapId);
    } else out.push({ cardId: s.cardId });
  }
  for (const sid of lockSnaps) if (!pairedSnaps.has(sid)) out.push({ snapId: sid });
  return out;
}

/** 推薦隊伍（模型內最佳＋第 2、3 名）。locks 省略＝不鎖。 */
export function recommend(idx, state, song, pc, opts = {}, locks = []) {
  const r = E.optimizeTeam(idx, state, song, pc, { perfectRate: opts.perfectRate, lifeAtActivation: opts.lifeAtActivation, locks, topN: 3, pairCache: opts.pairCache });
  return { team: r.team, ranked: r.ranked ?? [], proven: r.proven, notes: r.notes, stats: r.stats };
}

/** 總表只涵蓋未鎖定的 EXPERT 全 PERFECT。重算候選分數，舊資料或條件不同就交回完整搜尋。 */
export function tableRecommendation(idx, state, song, pc, table, diff, opts, locks) {
  if (!table || diff !== 'expert' || opts.perfectRate !== 1 || opts.lifeAtActivation !== 1000 ||
      locks.length || table.accountFingerprint !== E.stateFingerprint(state) ||
      !(Date.parse(table.generatedAt) >= Date.parse(idx.game.meta.builtAt))) return null;
  const row = table.songs.find(r => r.id === song.id);
  if (!row?.proven || row.notes !== song.charts.expert.notes || !Array.isArray(row.alts)) return null;
  const ranked = [];
  for (const entry of [row, ...row.alts]) {
    const team = table.teams[entry.team];
    if (team?.leaderSlot !== E.LEADER_SLOT || team.slots?.length !== 5 ||
        !team.slots.every(s => idx.cards.has(s?.cardId) && (s.snapId == null || idx.snaps.has(s.snapId)))) return null;
    const { score, power } = E.evaluateTeam(idx, state, team, song, pc, opts);
    if (score.total !== entry.mean || power.total !== entry.power) return null;
    ranked.push({ team, score, power });
  }
  return { team: ranked[0].team, ranked, proven: true };
}

/** 評估隊伍（含 120 種發動順序的分數）。 */
export function evaluate(idx, state, team, song, pc, opts = {}) {
  return E.evaluateTeam(idx, state, team, song, pc, { perfectRate: opts.perfectRate, lifeAtActivation: opts.lifeAtActivation, orderRange: true });
}

export const gapPct = (total, bestTotal) => (bestTotal ? ((total - bestTotal) / bestTotal) * 100 : 0);

/** 120 個分數 → 直方圖。bins 等寬，範圍 [min, max]。 */
export function histogram(scores, nBins = 24) {
  const xs = scores.slice().sort((a, b) => a - b);
  const lo = xs[0];
  const hi = xs[xs.length - 1];
  const width = Math.max(1, (hi - lo) / nBins);
  const bins = Array.from({ length: nBins }, (_, i) => ({ lo: lo + i * width, hi: lo + (i + 1) * width, count: 0 }));
  for (const x of xs) bins[Math.min(nBins - 1, Math.floor((x - lo) / width))].count++;
  for (const b of bins) b.p = b.count / xs.length;
  return { lo, hi, width, bins, maxCount: Math.max(...bins.map((b) => b.count)), n: xs.length };
}

/** 分數 ≥ target 的比例（120 種順序等機率 → 就是達到目標的機率）。 */
export const probAtLeast = (scores, target) => scores.filter((x) => x >= target).length / scores.length;

/** 把卡放進某格：卡已在別格 → 兩格交換；同角色的另一張卡在別格 → 回傳 null（遊戲不允許）。快照留在原格。 */
export function applyCard(idx, team, slot, cardId) {
  const t = { leaderSlot: team.leaderSlot, slots: team.slots.map((s) => ({ ...s })) };
  const from = t.slots.findIndex((s) => s.cardId === cardId);
  if (from === slot) return t;
  if (from >= 0) {
    [t.slots[from].cardId, t.slots[slot].cardId] = [t.slots[slot].cardId, cardId];
    return t;
  }
  const ch = idx.cards.get(cardId)?.characterId;
  if (t.slots.some((s, i) => i !== slot && s.cardId != null && idx.cards.get(s.cardId)?.characterId === ch)) return null;
  t.slots[slot].cardId = cardId;
  return t;
}

/** 把快照裝到某格：快照已在別格 → 兩格交換；snapId＝null 拿掉。 */
export function applySnap(team, slot, snapId) {
  const t = { leaderSlot: team.leaderSlot, slots: team.slots.map((s) => ({ ...s })) };
  const from = snapId == null ? -1 : t.slots.findIndex((s) => s.snapId === snapId);
  if (from >= 0 && from !== slot) t.slots[from].snapId = t.slots[slot].snapId;
  t.slots[slot].snapId = snapId;
  return t;
}

/**
 * 換卡選擇器：持有的每張卡放進這格後的分數與差距（由高到低）。
 * @param filter { q?, type?, band?, ownedOnly?（預設 true） }
 */
export function cardChoices(idx, state, team, slot, song, pc, opts = {}, filter = {}) {
  const base = E.evaluateTeam(idx, state, team, song, pc, opts).score.total;
  const q = String(filter.q ?? '').trim().toLowerCase();
  const out = [];
  for (const c of idx.game.cards) {
    const rc = E.resolveCard(idx, state, c.id);
    if ((filter.ownedOnly ?? true) && !rc.owned) continue;
    if (filter.type && c.type !== Number(filter.type)) continue;
    if (filter.band && c.bandId !== Number(filter.band)) continue;
    if (q && !E.cardLabel(idx, c).toLowerCase().includes(q)) continue;
    const t = applyCard(idx, team, slot, c.id);
    if (!t) {
      out.push({ cardId: c.id, total: null, delta: null, conflict: '同角色已在隊伍中' });
      continue;
    }
    const total = E.evaluateTeam(idx, state, t, song, pc, opts).score.total;
    const inTeam = team.slots.findIndex((s) => s.cardId === c.id);
    out.push({ cardId: c.id, total, delta: total - base, conflict: null, swapWith: inTeam >= 0 && inTeam !== slot ? inTeam : null, current: inTeam === slot });
  }
  return out.sort((a, b) => (b.total ?? -Infinity) - (a.total ?? -Infinity));
}

/** 換快照選擇器：持有的每張快照裝進這格後的分數與差距（由高到低），含「不裝」。 */
export function snapChoices(idx, state, team, slot, song, pc, opts = {}, filter = {}) {
  const base = E.evaluateTeam(idx, state, team, song, pc, opts).score.total;
  const q = String(filter.q ?? '').trim().toLowerCase();
  const out = [];
  const list = [{ id: null }, ...idx.game.snaps];
  for (const s of list) {
    if (s.id != null) {
      const rs = E.resolveSnap(idx, state, s.id);
      if ((filter.ownedOnly ?? true) && !rs.owned) continue;
      if (filter.type && s.type !== Number(filter.type)) continue;
      if (q && !E.snapLabel(idx, s).toLowerCase().includes(q)) continue;
    } else if (q || filter.type) continue;
    const t = applySnap(team, slot, s.id);
    const total = E.evaluateTeam(idx, state, t, song, pc, opts).score.total;
    const inTeam = s.id == null ? -1 : team.slots.findIndex((x) => x.snapId === s.id);
    out.push({ snapId: s.id, total, delta: total - base, swapWith: inTeam >= 0 && inTeam !== slot ? inTeam : null, current: team.slots[slot].snapId === s.id });
  }
  return out.sort((a, b) => b.total - a.total);
}

/** 隊伍每格要顯示的資料（文字＋屬性）。 */
export function slotDetails(idx, state, team, song) {
  return team.slots.map((s, i) => {
    const isLeader = i === team.leaderSlot;
    if (s.cardId == null) return { slot: i, isLeader, empty: true, snapId: s.snapId ?? null };
    const c = idx.cards.get(s.cardId);
    const rc = E.resolveCard(idx, state, c.id);
    const skill = idx.skills.live[c.liveSkillId];
    const out = {
      slot: i,
      isLeader,
      cardId: c.id,
      character: (idx.characters.get(c.characterId)?.name ?? '').replace(/^.*\/\s*/, ''),
      cardTitle: c.title,
      rarity: c.rarity,
      type: c.type,
      typeName: idx.types.get(c.type)?.name ?? '',
      bandId: c.bandId,
      bandName: idx.bands.get(c.bandId)?.name ?? '',
      level: rc.level,
      awake: rc.awake,
      rank: rc.rank,
      owned: rc.owned,
      liveSkillLevel: rc.liveSkillLevel,
      liveSkillAssumed: rc.liveSkillLevelAssumed,
      skillText: (skill?.levels?.[rc.liveSkillLevel]?.text ?? '').replace(/\s+/g, ''),
      leaderText: null,
      snapId: s.snapId ?? null,
    };
    if (isLeader) {
      const lvl = idx.curves.cardRank[c.rankGroup]?.[rc.rank]?.leaderSkillLevel ?? 1;
      out.leaderText = (idx.skills.leader[c.leaderSkillId]?.levels?.[lvl]?.text ?? '').replace(/\s+/g, '');
    }
    if (s.snapId != null) {
      const sn = idx.snaps.get(s.snapId);
      const rs = E.resolveSnap(idx, state, sn.id);
      const lv = idx.curves.snapRank[sn.rankGroup]?.[rs.rank]?.skillLevels ?? [];
      const pct = E.snapPercents(idx, rs);
      // 精簡標示：延長秒數（同團／條件符合時較長）、累加、GREAT→PERFECT、不影響分數的效果
      const fx = E.snapLiveEffects(idx, rs, c, song);
      const lvEffects = sn.skillIds.flatMap((sid, j) => idx.skills.snap[sid]?.levels?.[lv[j] ?? 1]?.effects ?? []);
      const extVals = lvEffects.filter((e) => e.type === 15000).map((e) => e.value / 1000);
      const maxExt = extVals.length ? Math.max(...extVals) : 0;
      const short = [];
      // 延長秒數的加碼條件若是「某樂團的團員」，就寫樂團名
      const condBand = lvEffects.find((e) => e.type === 15000 && e.condition?.some((cd) => !cd.negate))?.condition?.flatMap((cd) => cd.targets ?? []).find((t) => t.bandId)?.bandId;
      const songCondition = lvEffects.some(e => e.type === 15000 && e.condition?.some(cd => cd.type === 4013));
      const who = songCondition ? idx.bands.get(condBand)?.name + '樂曲' : condBand ? (condBand === c.bandId ? '同團' : `${idx.bands.get(condBand)?.name ?? ''}團員`) : '符合條件';
      if (fx.extendSec) short.push(`技能延長 +${fx.extendSec} 秒${extVals.length > 1 ? (fx.extendSec >= maxExt ? `（${who}）` : `（${who}可 +${maxExt}）`) : ''}`);
      else if (maxExt) short.push(`技能延長 +0 秒（${who}可 +${maxExt}）`);
      for (const cu of fx.cumulative) short.push(`每 ${cu.every} 次 PERFECT 分數 +${cu.value / 100}%${Number.isFinite(cu.max) ? `（最多 ${cu.max / 100}%）` : ''}`);
      for (const cv of fx.convert) short.push(`GREAT→PERFECT 最多 ${cv.limit} 次`);
      for (const t of [...new Set(fx.noScore)]) short.push(t);
      out.snap = {
        extendSec: fx.extendSec,
        short,
        id: sn.id,
        title: sn.title,
        name: sn.name,
        type: sn.type,
        typeName: idx.types.get(sn.type)?.name ?? '',
        level: rs.level,
        rank: rs.rank,
        skillLevels: [...new Set(sn.skillIds.map((_, j) => lv[j] ?? 1))],
        typeLink: sn.type === c.type,
        percents: pct.map((x) => x / 100),
        effects: sn.skillIds.map((sid, j) => (idx.skills.snap[sid]?.levels?.[lv[j] ?? 1]?.text ?? idx.skills.snap[sid]?.name ?? '').replace(/\s+/g, '')).filter(Boolean),
      };
    }
    return out;
  });
}

/** 存隊建議：點某一隊時，只看用那一隊的歌（配合 songtable-model.querySongs 的 k）。 */
export const songsUsingSaved = (rows, n) => rows.filter((r) => r.saved?.n === n);

/**
 * 重新編隊後盡量讓卡片留在原來的格子（隊長格以外的站位不影響分數）：舊隊伍裡在第 i 格的卡，
 * 若新隊伍也有、但在別的非隊長格，就把兩格對調。回傳新物件，不改分數。
 */
export function stabilizeOrder(newTeam, oldTeam) {
  const t = { leaderSlot: newTeam.leaderSlot, slots: newTeam.slots.map((s) => ({ ...s })) };
  if (!oldTeam) return t;
  for (let i = 0; i < t.slots.length; i++) {
    if (i === t.leaderSlot) continue;
    const want = oldTeam.slots[i]?.cardId;
    if (want == null || t.slots[i].cardId === want) continue;
    const j = t.slots.findIndex((s, k) => k !== t.leaderSlot && s.cardId === want);
    if (j < 0) continue;
    // 只在對方那格不是「也已經在原位」的卡時才換
    if (oldTeam.slots[j]?.cardId === t.slots[j].cardId) continue;
    [t.slots[i], t.slots[j]] = [t.slots[j], t.slots[i]];
  }
  return t;
}

/**
 * 線性比例尺：分數 [lo, hi] ↔ 畫面座標 [p0, p1]（p0 可以大於 p1，例如縱軸由下往上）。
 * toValue 會把結果夾在 [lo, hi]：拖曳目標分數線時，拖出圖外也只會停在最低／最高分。
 */
export function makeScale(lo, hi, p0, p1) {
  const span = hi - lo;
  const toPx = (v) => (span ? p0 + ((v - lo) / span) * (p1 - p0) : (p0 + p1) / 2);
  const toValue = (px) => {
    if (!span || p1 === p0) return lo;
    const v = lo + ((px - p0) / (p1 - p0)) * span;
    return Math.min(hi, Math.max(lo, v));
  };
  return { lo, hi, p0, p1, toPx, toValue };
}

/** 目標分數夾在 [lo, hi] 並取整到 step（拖曳、鍵盤微調用）；到了兩端就是剛好的最低／最高分（100%／最高那一種），中間取整後不會超出範圍。 */
export function clampTarget(v, lo, hi, step = 1000) {
  if (v <= lo) return lo;
  if (v >= hi) return hi;
  const c = v;
  const r = Math.round(c / step) * step;
  return r > hi ? Math.floor(hi / step) * step : r < lo ? Math.ceil(lo / step) * step : r;
}

/** 縱軸不從 0 起：上下各留 pad 比例的空間。lo＝hi 時給一個固定寬度。 */
export function scoreDomain(min, max, pad = 0.06) {
  const span = max - min || Math.max(1, Math.abs(max) * 0.01);
  return { lo: min - span * pad, hi: max + span * pad };
}

/** 好讀的刻度（1／2／5 × 10^k），全部落在 [lo, hi] 內、由小到大。 */
export function niceTicks(lo, hi, count = 4) {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v / step) * step);
  return out;
}

/** 判定數 → 簡短文字（例：「GREAT 4・MISS 1」；全 0 時「全 PERFECT」）。 */
export function judgementText(j) {
  const parts = [['GREAT', j.great], ['GOOD', j.good], ['BAD', j.bad], ['MISS', j.miss]].filter(([, v]) => v > 0).map(([k, v]) => `${k} ${v}`);
  return parts.length ? parts.join('・') : '全 PERFECT';
}

/** 依判定數時，給其他區塊（分布、時間軸、推薦）用的 PERFECT 率：不斷連擊的判定裡 PERFECT 的比例（GOOD 當 GREAT 近似）。 */
export function perfectRateOf(n, j) {
  const rest = n - (j.bad ?? 0) - (j.miss ?? 0);
  return rest > 0 ? Math.max(0, (rest - (j.great ?? 0) - (j.good ?? 0)) / rest) : 1;
}

/**
 * 譜面資料（chartdb）的判定數和遊戲（master fullComboCount）不同 → { chart, game, delta, text }；相同或沒有資料時 null。
 * 2026-11-29 起轉檔自己產生 COMBO 判定（D19），400 張全部相符，所以正常不會出現；保留當作新資料版本的保險。
 */
export function chartMismatch(chart) {
  if (!chart || chart.chartJudgements == null || chart.notes == null || chart.chartJudgements === chart.notes) return null;
  const delta = chart.chartJudgements - chart.notes;
  return { chart: chart.chartJudgements, game: chart.notes, delta, text: `譜面資料與遊戲不符：資料 ${chart.chartJudgements} 個判定、遊戲 ${chart.notes} 個（${delta > 0 ? '+' : ''}${delta}），預估稍不可靠` };
}
