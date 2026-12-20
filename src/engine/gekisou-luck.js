// 量條與抽選表來自主資料，RUSH 連段轉移參考 ournotes-deck 的 luck_score。
// 固定抽樣序列讓相同譜面上的換卡比較可重現。分開快取 RUSH 覆蓋率與分數／pt 技能。
const SAMPLES = 256;
const points = [0, 5, 10, 10];
const lotType = [0, 4, 3, 2, 1];

function draw(rows, u) {
  let total = 0;
  for (const row of rows) total += row.at(-1);
  let r = u * total;
  for (const row of rows) {
    r -= row.at(-1);
    if (r < 0) return row.at(-2);
  }
  throw new Error('LUCK 抽選表缺漏');
}

export function prepareLuck(scoring, pc, { start, lo, hi }, perfectRate) {
  const max = Number(scoring.raw.gekisou_luck_gauge_max);
  const rushMax = Number(scoring.raw.gekisou_luck_gauge_max_rush);
  if (!(max > 0 && rushMax > 0)) throw new Error('LUCK 量條設定缺漏');
  const rushBonus = Number(scoring.raw.gekisou_luck_rush_score_bonus_percent) / 100;
  const lots = lotType.map(t => scoring.luckLots.filter(r => r[0] === t));
  const excluded = lots[0].reduce((sum, [, result, w]) => result < 2 ? sum + w : sum, 0);
  const guaranteed = lots[0].filter(r => r[1] >= 2).map(([t, result, w]) => [t, result, w + Math.floor(excluded / 2)]);
  const base = [4, 5].map(j => scoring.luckBase.filter(r => r[0] === 0 && r[1] === j));
  const ticks = scoring.luckBase.filter(r => r[0] === 1);
  const n = hi - lo;
  const roll = new Float64Array(n * SAMPLES);
  const gain = new Float64Array(n * SAMPLES);
  let seed = (pc.musicId + lo) >>> 0;
  function uniform() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  for (let i = 0; i < gain.length; i++) {
    // 精簡譜面沒有原始 note type，以低權重判定近似長押中間點。
    gain[i] = draw(pc.w[lo + i % n] < 1 ? ticks : base[Number(uniform() < perfectRate)], uniform());
    roll[i] = uniform();
  }
  const cache = new Map();
  function simulate(mods) {
    const chances = new Float64Array(n);
    const factor = new Float64Array(n).fill(1);
    const startEffects = [], refund = [];
    for (const [type, value, ms, chance, onMiss] of mods) {
      if (type === 11001) {
        for (let i = 0; i < n && pc.t[lo + i] < start + ms; i++) factor[i] += value / 10000;
      } else if (onMiss) refund.push(value / 10000);
      else startEffects.push({ type, value, chance });
    }
    let pt = 0, hits = 0;
    for (let s = 0; s < SAMPLES; s++) {
      let gauge = 0, streak = 0, minimum = 0, refunded = false;
      for (let j = 0; j < startEffects.length; j++) {
        const e = startEffects[j];
        if (roll[(s * n + j) % roll.length] >= e.chance) continue;
        if (e.type === 11005) minimum = Math.max(minimum, e.value);
        else gauge += Math.floor(max * e.value / 10000);
      }
      let draws = 0;
      function consume() {
        while (gauge >= (streak ? rushMax : max)) {
          gauge -= streak ? rushMax : max;
          const u = roll[(s * n + draws++ + 17) % roll.length];
          // 保底效果近似為首抽，未達門檻的機率平分到剩餘結果。
          const result = minimum === 3 ? 3 : draw(minimum === 2 ? guaranteed : lots[streak], u);
          minimum = 0;
          if (!result && !refunded) {
            for (const rate of refund) gauge += Math.floor(max * rate);
            refunded = true;
          }
          pt += points[result];
          if (result === 3) hits++;
          streak = result === 3 ? Math.min(4, streak + 1) : 0;
        }
      }
      consume();
      for (let i = 0; i < n; i++) {
        if (streak) chances[i] += 1 / SAMPLES;
        gauge += Math.floor(gain[s * n + i] * factor[i]);
        consume();
      }
    }
    return { chances, pt: pt / SAMPLES, hits: hits / SAMPLES };
  }
  return (effects) => {
    let bonus = rushBonus, extra = 0;
    const mods = [];
    for (const e of effects) {
      if (e.type === 2000) bonus += e.value / 10000;
      else if (e.type === 11002) extra += e.value;
      else if ([11001, 11003, 11005].includes(e.type)) mods.push([e.type, e.value, e.ms, e.chance, e.onMiss]);
    }
    mods.sort();
    const key = JSON.stringify(mods);
    if (!cache.has(key)) cache.set(key, simulate(mods));
    const { chances, pt, hits } = cache.get(key);
    return { chances, bonus, points: pt + hits * extra };
  };
}
