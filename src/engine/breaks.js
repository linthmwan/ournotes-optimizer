// 斷連擊模型：GREAT／GOOD／BAD／MISS 的數量（可選：BAD／MISS 的位置、最大 COMBO）→ 預估分數與範圍。
//
// 依據（master data，2026-11-28；實打 1 筆＝第 10 筆，最大 COMBO 未知、尚未當驗證點）：
//   - MasterLiveJudgementParameter：PERFECT 100%、GREAT 80%、GOOD 50%、BAD 0%（扣 LIFE 50）、MISS 0%（扣 LIFE 100）
//   - MasterLiveSettings：LIFE 起始 1000
//   - MasterText Help 90002：「連續獲得 GOOD 以上的判定將延續 COMBO……若獲得 BAD 或 MISS 的判定，COMBO 數將會重置」
//   - 【判定】技能「在出現 GOOD 以下的判定前」那一段加成（release 1020）
//   - LIFE 條件技能：發動時 LIFE ≥ 門檻（skills.js 條件 2001）
// 假設（沒有依據，列在 docs/mvp-assumptions.md C9～C13）：
//   - BAD／MISS 那個判定 0 分，下一個判定的 COMBO 從 1 重新累計，連擊加成照連擊表重新爬升
//   - GREAT／GOOD 位置未知 → 平均分散在其他判定（期望值），和現在的 PERFECT 率做法一樣
//   - 【判定】的「出現 GOOD 以下前」只看技能發動之後、時段之內；發動前的 MISS 不影響
//   - LIFE 不會自然回復；快照的「LIFE 回復」沒算（只會讓 LIFE 更高）
//   - 「BAD 以下轉 GOOD」的快照沒算（會讓窗內的 MISS 不斷連擊；目前帳號的隊伍沒用到時不影響）
import { estimateScoreForOrder, SKILL_ORDERS, liveSkillRates } from './score.js?v=20261230-7';
import { resolveCard } from './state.js?v=20261230-7';

/**
 * 把 BAD／MISS 套到譜面：那個判定的權重變 0、之後的連擊重新累計。回傳新的 prepared chart（原本的不動）。
 * @param breaks [{ i: 判定索引（0 起）, type: 'miss' | 'bad' }]
 * @param buffer （選填）同一首歌連續試很多位置時重用的陣列；回傳的譜面只在下一次呼叫前有效
 */
export function applyBreaks(pc, breaks, { keepCombo = false, buffer = {} } = {}) {
  if (!breaks?.length) return pc;
  const n = pc.n;
  const isBreak = (buffer.isBreak ??= new Uint8Array(n)).fill(0);
  for (const b of breaks) if (b.i >= 0 && b.i < n) isBreak[b.i] = 1;
  const w = (buffer.w ??= new Float64Array(n));
  const cb = (buffer.cb ??= new Float64Array(n));
  const wc = (buffer.wc ??= new Float64Array(n));
  const prefix = (buffer.prefix ??= new Float64Array(n + 1)); // prefix[0] 永遠是 0
  let combo = 0;
  let wSum = 0;
  for (let i = 0; i < n; i++) {
    if (isBreak[i]) {
      // keepCombo（對照假設）：那個判定 0 分，但 COMBO 照算、不歸零
      if (keepCombo) combo += 1;
      else combo = 0;
      w[i] = 0;
      cb[i] = 0;
    } else {
      w[i] = pc.w[i];
      cb[i] = pc.cb[combo]; // pc.cb[c]＝「之前已有 c 個 COMBO」時的加成（原譜面沒有斷，第 i 個判定之前有 i 個）
      combo += 1;
    }
    wc[i] = w[i] * (1 + cb[i]);
    prefix[i + 1] = prefix[i] + wc[i];
    wSum += w[i];
  }
  return { ...pc, w, cb, wc, prefix, wSum, isBreak, keepCombo, breaks: breaks.slice().sort((a, b) => a.i - b.i) };
}

/** 每個技能發動時的 LIFE：起始值 − 發動前（時間嚴格早於發動時間）的 BAD／MISS 扣血。 */
export function lifeAtSkills(idx, pc, breaks, lifeStart = 1000) {
  const dmg = idx.scoring.judgementDamage ?? { 1: 100, 2: 50 };
  return pc.skillTimesMs.map((T) => {
    let life = lifeStart;
    for (const b of breaks ?? []) if (pc.t[b.i] < T) life -= dmg[b.type === 'bad' ? 2 : 1] ?? 0;
    return Math.max(0, life);
  });
}

/** 判定數 → 不斷連擊的判定裡 PERFECT／GREAT／GOOD 的比例。 */
export function judgeMixOf(n, j) {
  const nb = (j.bad ?? 0) + (j.miss ?? 0);
  const rest = Math.max(1, n - nb);
  const great = (j.great ?? 0) / rest;
  const good = (j.good ?? 0) / rest;
  return { perfect: Math.max(0, 1 - great - good), great, good };
}

/**
 * 某一組 BAD／MISS 位置下：5×5 矩陣（每格＝第 k 個時段由那一格發動的加分）＋不含技能的分數 → 120 種順序的分數。
 * 每個時段的加分只取決於那一窗是誰（斷連擊與 LIFE 都跟順序無關），所以 5 種輪轉就涵蓋 25 格。
 */
export function evaluateBreaks(idx, state, team, pc, power, opts, breaks) {
  const pcX = applyBreaks(pc, breaks, { keepCombo: opts.comboReset === false, buffer: opts.breakBuffer });
  const o = {
    ...opts,
    judgeMix: opts.judgeMix,
    lifeAtSkill: breaks?.length ? lifeAtSkills(idx, pc, breaks, opts.lifeAtActivation ?? 1000) : undefined,
    releaseAt: breaks?.length ? pcX.breaks.map((b) => b.i) : undefined,
  };
  const cells = [0, 1, 2, 3, 4].map(() => new Array(5).fill(0));
  let noSkill = 0;
  for (const order of SKILL_ORDERS.cyclic) {
    const r = estimateScoreForOrder(idx, state, team, pcX, power, o, order);
    noSkill = r.rawNoSkill;
    for (const w of r.windows) cells[w.slot][w.k] = w.extra ?? 0;
  }
  const totals = SKILL_ORDERS.all.map((order) => {
    let s = 0;
    for (let k = 0; k < 5; k++) s += cells[order[k]][k];
    return Math.round(noSkill + s);
  });
  let mean = 0;
  for (const order of SKILL_ORDERS.cyclic) {
    let s = 0;
    for (let k = 0; k < 5; k++) s += cells[order[k]][k];
    mean += noSkill + s;
  }
  mean /= SKILL_ORDERS.cyclic.length;
  return { mean, min: Math.min(...totals), max: Math.max(...totals), totals, noSkill };
}

/** 隊伍裡有沒有「出現 GOOD 以下前」型的演出技能（GOOD 的位置未知時，最低分要假設它失效）。 */
function teamHasRelease(idx, state, team, opts) {
  return team.slots.some((s) => s.cardId != null && liveSkillRates(idx, resolveCard(idx, state, s.cardId), opts).hasRelease);
}

/** 最長連續不斷的判定數（給「最大 COMBO」篩選位置用）。 */
export function longestRun(n, idxs) {
  let best = 0;
  let prev = -1;
  for (const i of idxs.slice().sort((a, b) => a - b)) {
    best = Math.max(best, i - prev - 1);
    prev = i;
  }
  return Math.max(best, n - 1 - prev);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 每個 s 往回 m 格的總和（v[s−m+1..s]）。分段累加、完全不用減法，差距懸殊的數字也不會失真。
function windowSums(v, m) {
  const n = v.length;
  const tail = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) tail[i] = v[i] + ((i + 1) % m && i + 1 < n ? tail[i + 1] : 0);
  const out = new Float64Array(n);
  let head = 0;
  for (let s = 0; s < n; s++) {
    head = (s % m ? head : 0) + v[s];
    const from = s - m + 1;
    out[s] = from > 0 && from % m ? tail[from] + head : head;
  }
  return out;
}

/**
 * 從「nb 個斷連擊、最長連續剛好是 maxCombo」的所有排法裡等機率抽 count 組。
 * nb 個斷連擊把其餘判定分成 nb+1 段，每段最多 maxCombo、至少一段等於 maxCombo。先由後往前數每種剩餘長度有幾種排法，
 * 再依數量逐段抽，接近下限（幾乎每段都一樣長）時也抽得到。
 * @returns 判定索引陣列的陣列；排法數量超過浮點數範圍、無法計算時回傳 null
 */
export function sampleWithMaxCombo(n, nb, maxCombo, count, rng) {
  const rest = n - nb;
  if (maxCombo === 0) return [Array.from({ length: n }, (_, i) => i)]; // 全部都斷
  // ways[k][hit][s]：剩 k 段、共 s 個判定的排法數（每層只看比例，除以最大值避免溢位）；hit＝1 表示前面已有一段等於 maxCombo
  let done = new Float64Array(rest + 1);
  let open = new Float64Array(rest + 1);
  done[0] = 1;
  const ways = [[open, done]];
  for (let k = 1; k <= nb + 1; k++) {
    const nextDone = windowSums(done, maxCombo + 1);
    const nextOpen = windowSums(open, maxCombo);
    for (let s = maxCombo; s <= rest; s++) nextOpen[s] += done[s - maxCombo];
    const top = nextDone.reduce((m, x) => Math.max(m, x), 0);
    for (let s = 0; s <= rest; s++) { nextDone[s] /= top; nextOpen[s] /= top; }
    ways.push([nextOpen, nextDone]);
    [open, done] = [nextOpen, nextDone];
  }
  if (!(open[rest] > 0)) return null;
  const sets = [];
  for (let q = 0; q < count; q++) {
    const at = [];
    let left = rest;
    let hit = 0;
    let pos = 0;
    for (let k = nb; k >= 1; k--) {
      const [openK, doneK] = ways[k];
      const weight = (g) => (hit || g === maxCombo ? doneK : openK)[left - g];
      const max = Math.min(maxCombo, left);
      let total = 0;
      for (let g = 0; g <= max; g++) total += weight(g);
      let pick = rng() * total;
      let gap = -1;
      for (let g = 0; g <= max; g++) {
        const x = weight(g);
        if (!x) continue;
        gap = g; // 浮點誤差讓 pick 沒扣完時，停在最後一個可行的長度
        if ((pick -= x) < 0) break;
      }
      if (gap === maxCombo) hit = 1;
      left -= gap;
      pos += gap;
      at.push(pos++);
    }
    sets.push(at);
  }
  return sets;
}

/**
 * 依判定數預估分數。
 * @param opts.judgements { great, good, bad, miss }（PERFECT＝總判定數 − 其餘）
 * @param opts.breakAt   （可選）BAD／MISS 的判定索引（0 起，長度＝bad+miss）。給了就是「位置已知」
 * @param opts.maxCombo  （可選）最大 COMBO：用來篩選可能的位置（BAD+MISS＝1 時剩 1～2 個位置；≥ 3 時只抽符合的排法）
 * @param opts.samples   （可選）BAD+MISS ≥ 2 時的隨機抽樣數（預設 300）
 * @param opts.comboReset（對照用）false＝「BAD／MISS 只少那一個判定的分數、COMBO 不歸零」的假設；預設 true（master data 說明文字）
 * @returns {
 *   total: 預估平均（位置未知時＝所有可能位置的平均，順序取 120 種平均）,
 *   range: { min, max }（120 種順序 × 可能位置 × GOOD 是否打斷【判定】）,
 *   noBreak: 同樣的 GREAT／GOOD、但沒有 BAD／MISS 時的 { total, min, max }（對照用）,
 *   positions: { known, count, exact, worst: { at, total }, best: { at, total } },
 *   perPosition: BAD+MISS＝1 時每個位置的平均分（給畫圖用），否則 null,
 *   notes: 說明（假設、近似）
 * }
 */
export function estimateWithJudgements(idx, state, team, pc, power, opts = {}) {
  const j = { great: 0, good: 0, bad: 0, miss: 0, ...(opts.judgements ?? {}) };
  const n = pc.n;
  const nb = j.bad + j.miss;
  if (j.great + j.good + nb > n) throw new Error(`判定數加總 ${j.great + j.good + nb} 超過總判定數 ${n}`);
  const base = { ...opts, judgeMix: judgeMixOf(n, j), slotCache: new Map(), breakBuffer: {} }; // 換位置時隊伍和歌曲不變：養成、技能只解讀一次，譜面陣列重複使用
  delete base.judgements;
  const notes = [];
  const types = (k) => (k < j.miss ? 'miss' : 'bad'); // 先放 MISS（扣血較多）；只影響 LIFE
  const toBreaks = (idxs) => idxs.slice().sort((a, b) => a - b).map((i, k) => ({ i, type: types(k) }));
  const release = j.good > 0 && teamHasRelease(idx, state, team, opts);
  if (release) notes.push('GOOD 的位置未知：最低分假設 GOOD 打斷了【判定】技能「出現 GOOD 以下前」的加成');
  const lowOf = (r, bks) => (release ? Math.min(r.min, evaluateBreaks(idx, state, team, pc, power, { ...base, goodOrWorseOccurs: true }, bks).min) : r.min);

  const nbEval = evaluateBreaks(idx, state, team, pc, power, base, []);
  const noBreak = { total: Math.round(nbEval.mean), min: lowOf(nbEval, []), max: nbEval.max };
  if (nb === 0) {
    return { total: noBreak.total, range: { min: noBreak.min, max: noBreak.max }, noBreak, positions: { known: true, count: 1, exact: true }, perPosition: null, notes };
  }
  if (opts.breakAt) {
    if (opts.breakAt.length !== nb) throw new Error(`breakAt 有 ${opts.breakAt.length} 個位置，但 BAD+MISS＝${nb}`);
    const bks = toBreaks(opts.breakAt);
    const r = evaluateBreaks(idx, state, team, pc, power, base, bks);
    return { total: Math.round(r.mean), range: { min: lowOf(r, bks), max: r.max }, noBreak, positions: { known: true, count: 1, exact: true, worst: { at: opts.breakAt, total: Math.round(r.mean) }, best: { at: opts.breakAt, total: Math.round(r.mean) } }, perPosition: null, notes };
  }

  // 每組候選位置：{ at: 判定索引[], sample: 是否為隨機抽樣（平均只用抽樣／全部位置，不含刻意挑的極端排法）}
  let sets;
  let exact = true;
  let byCombo = opts.maxCombo != null; // 位置有沒有真的依最大 COMBO 篩選（說明文字用）
  if (nb === 1) {
    sets = [];
    for (let i = 0; i < n; i++) if (opts.maxCombo == null || Math.max(i, n - 1 - i) === opts.maxCombo) sets.push({ at: [i], sample: true });
    if (!sets.length) throw new Error(`最大 COMBO ${opts.maxCombo} 與 1 個斷連擊不相容（總判定數 ${n}：1 個 BAD／MISS 時，最大 COMBO 一定在 ${Math.ceil((n - 1) / 2)}～${n - 1} 之間）`);
  } else if (nb === 2 && opts.maxCombo != null) {
    // 2 個斷連擊＋最大 COMBO：三段長度 a、b、c（a＋b＋c＝n−2），最長＝maxCombo → 直接列舉全部符合的位置（精確）
    sets = [];
    for (let i = 0; i < n; i++) {
      for (let k = i + 1; k < n; k++) {
        if (Math.max(i, k - i - 1, n - 1 - k) === opts.maxCombo) sets.push({ at: [i, k], sample: true });
      }
    }
    if (!sets.length) throw new Error(`最大 COMBO ${opts.maxCombo} 與 2 個斷連擊不相容（總判定數 ${n}：2 個 BAD／MISS 時，最大 COMBO 一定在 ${Math.ceil((n - 2) / 3)}～${n - 2} 之間）`);
  } else {
    exact = false;
    if (byCombo) {
      const least = Math.ceil((n - nb) / (nb + 1));
      if (!Number.isInteger(opts.maxCombo) || opts.maxCombo < least || opts.maxCombo > n - nb) throw new Error(`最大 COMBO ${opts.maxCombo} 與 ${nb} 個斷連擊不相容（總判定數 ${n}：${nb} 個 BAD／MISS 時，最大 COMBO 一定在 ${least}～${n - nb} 之間）`);
    }
    notes.push(`BAD＋MISS＝${nb}：位置組合太多，用抽樣＋幾種極端排法估範圍（近似）`);
    const rng = mulberry32(opts.seed ?? 12345);
    const S = opts.samples ?? 300;
    const cand = [
      { at: Array.from({ length: nb }, (_, k) => k), sample: false }, // 全部在開頭
      { at: Array.from({ length: nb }, (_, k) => n - 1 - k), sample: false }, // 全部在結尾
      { at: Array.from({ length: nb }, (_, k) => Math.floor(((k + 1) * n) / (nb + 1))), sample: false }, // 平均分散
    ];
    const matching = byCombo ? sampleWithMaxCombo(n, nb, opts.maxCombo, S, rng) : null;
    if (matching) {
      sets = [...cand.filter((c) => longestRun(n, c.at) === opts.maxCombo), ...matching.map((at) => ({ at, sample: true }))];
    } else {
      if (byCombo) {
        notes.push(`BAD／MISS 太多，無法依最大 COMBO ${opts.maxCombo} 篩選位置，這個範圍沒有用到最大 COMBO`);
        byCombo = false;
      }
      for (let q = 0; q < S; q++) {
        const pick = new Set();
        while (pick.size < nb) pick.add(Math.floor(rng() * n));
        cand.push({ at: [...pick], sample: true });
      }
      sets = cand;
    }
  }
  let sum = 0;
  let cnt = 0;
  let lo = Infinity;
  let hi = -Infinity;
  let worst = null;
  let best = null;
  const perPosition = nb === 1 && opts.maxCombo == null ? new Array(n) : null;
  for (const set of sets) {
    const at = set.at.slice().sort((x, y) => x - y);
    const bks = toBreaks(at);
    const r = evaluateBreaks(idx, state, team, pc, power, base, bks);
    const low = lowOf(r, bks);
    if (set.sample) { sum += r.mean; cnt += 1; }
    if (perPosition) perPosition[at[0]] = Math.round(r.mean);
    if (low < lo) lo = low;
    if (r.max > hi) hi = r.max;
    if (!worst || r.mean < worst.total) worst = { at, total: Math.round(r.mean) };
    if (!best || r.mean > best.total) best = { at, total: Math.round(r.mean) };
  }
  notes.push(!byCombo ? '斷連擊位置未知：範圍包含位置造成的差異' : `依最大 COMBO ${opts.maxCombo} 篩選位置（${sets.length} 種）`);
  return {
    total: Math.round(cnt ? sum / cnt : (worst.total + best.total) / 2),
    range: { min: lo, max: hi },
    noBreak,
    positions: { known: false, count: sets.length, exact, worst, best },
    perPosition,
    notes,
  };
}
