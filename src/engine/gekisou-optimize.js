// 固定名次的預估總分、挑戰成績是兩個不同的搜尋目標。從自由演出隊與
// 挑戰隊各做局部搜尋，保留搜過的最高分。沒有全域最佳保證。
import { computeTeamPower } from './power.js?v=20261230-7';
import { ownedCardIds, ownedSnapIds } from './state.js?v=20261230-7';
import { createGekisouEvaluator, missionPattern } from './gekisou.js?v=20261230-7';
import { optimizeTeam, LEADER_SLOT } from './optimize.js?v=20261230-7';
import { gameTimeMs } from './event.js?v=20261230-7';

// 使用台灣時間的舞台排程，賽季空窗或主資料到期時不猜下一天。
export function arenaRuleAt(idx, bandId, when = Date.now()) {
  const active = row => gameTimeMs(row.startAt) <= +when && +when < gameTimeMs(row.endAt) + 1000;
  const season = idx.game.arena?.seasons.find(active);
  const rule = idx.game.arena?.rules.find(r => r.bandId === bandId && active(r));
  return season && rule ? { ...rule, seasonId: season.id, endAt: rule.endAt < season.endAt ? rule.endAt : season.endAt } : null;
}

export function arenaSong(idx, song, opts = {}) {
  const bandId = opts.bandId ?? song.bandIds[0];
  if (!idx.bands.has(bandId) || !song.bandIds.includes(bandId)) throw new Error('請選擇該樂團的樂曲');
  if (opts.useSongRules) {
    if (!idx.types.has(song.musicType) || !missionPattern(song.gekisouMissions)) throw new Error('這首歌缺少屬性或三區判定資料');
    return song;
  }
  const rule = arenaRuleAt(idx, bandId, opts.when);
  const musicType = opts.musicType ?? rule?.musicType;
  const gekisouMissions = opts.mission ? Array(3).fill(opts.mission) : rule?.missions;
  if ((!idx.types.has(musicType) && musicType !== 99) || !gekisouMissions) throw new Error('查無舞台排程，請指定屬性與挑戰');
  return { ...song, musicType, gekisouMissions };
}

export function optimizeGekisouTeam(idx, state, source, pc, opts = {}) {
  if (source.id !== pc.musicId) throw new Error('樂曲與譜面不符');
  const song = arenaSong(idx, source, opts);
  const bandId = opts.bandId ?? song.bandIds[0];
  const cards = ownedCardIds(idx, state).filter(id => idx.cards.get(id).bandId === bandId);
  const snaps = ownedSnapIds(idx, state);
  const character = id => idx.cards.get(id).characterId;
  if (new Set(cards.map(character)).size < 5) throw new Error('持有的角色不足五位，請調整樂團限制或帳號資料');
  const locks = opts.locks ?? [];
  const locked = new Set(), required = new Set(), paired = new Set();
  for (const { cardId, snapId } of locks) {
    if ((cardId && !cards.includes(cardId)) || (snapId && !snaps.includes(snapId))) throw new Error('鎖定項目不在候選範圍內');
    if (cardId) locked.add(cardId);
    if (snapId) required.add(snapId);
    if (cardId && snapId) paired.add(cardId);
  }
  const evaluate = createGekisouEvaluator(idx, state, pc, { ...opts, missions: song.gekisouMissions });
  const seed = optimizeTeam(idx, state, song, pc, { cardIds: cards, locks,
    lifeAtActivation: opts.lifeAtActivation, perfectRate: opts.perfectRate }).team;
  if (!seed) throw new Error('無法編成五人隊，請確認鎖定條件');
  const memo = new Map();
  let best, challenge;
  const higher = (a, b) => a.score.total > b.score.total;
  const stronger = (a, b) => a.metric > b.metric || (a.metric === b.metric && higher(a, b));
  function test(slots) {
    const key = slots.map(s => s.cardId + '/' + s.snapId).join(',');
    if (memo.has(key)) return memo.get(key);
    const team = { slots, leaderSlot: LEADER_SLOT };
    const power = computeTeamPower(idx, state, team, song);
    const score = evaluate(team, power);
    // 以三區成績的幾何平均比較相對提升，避免用不同單位直接相加。
    const metric = score.points.reduce((x, y) => x + Math.log1p(y), 0);
    const row = { team, power: power.total, score, metric };
    if (!best || higher(row, best)) best = row;
    if (!challenge || stronger(row, challenge)) challenge = row;
    memo.set(key, row);
    return row;
  }
  function improve(start, better) {
    let current = start;
    function consider(slots) {
      const candidate = test(slots);
      if (better(candidate, current)) current = candidate;
    }
    for (let round = 0; round < 15; round++) {
      const previous = current;
      for (let i = 0; i < 5; i++) {
        let slots = current.team.slots;
        if (!locked.has(slots[i].cardId)) {
          const used = new Set(slots.filter((_, j) => i !== j).map(s => character(s.cardId)));
          for (const cardId of cards) {
            if (!used.has(character(cardId))) consider(slots.with(i, { ...slots[i], cardId }));
          }
        }
        slots = current.team.slots;
        if (!required.has(slots[i].snapId)) {
          const used = new Set(slots.map(s => s.snapId));
          for (const snapId of snaps) {
            if (!used.has(snapId)) consider(slots.with(i, { ...slots[i], snapId }));
          }
        }
        slots = current.team.slots;
        for (let j = i + 1; j < 5; j++) {
          if (paired.has(slots[i].cardId) || paired.has(slots[j].cardId)) continue;
          consider(slots.with(i, { ...slots[i], snapId: slots[j].snapId }).with(j, { ...slots[j], snapId: slots[i].snapId }));
        }
      }
      const slots = current.team.slots;
      for (let i = 0; i < 5; i++) consider(slots.with(i, slots[LEADER_SLOT]).with(LEADER_SLOT, slots[i]));
      if (previous === current) break;
    }
  }
  const normal = test(seed.slots);
  improve(normal, higher);
  improve(challenge, stronger);
  improve(challenge, higher);
  improve(best, higher);
  return { best, challenge, normal, bandId, musicType: song.musicType, evals: memo.size, proven: false };
}

// row 為同一樂團、同一舞台條件下的單曲搜尋結果，另含套用舞台規則後的 song、pc。
// 每支候選重打每首歌，更新各曲推薦，並回傳曲目等權下的通用隊。
export function compareArenaTeams(idx, state, rows, opts = {}) {
  const candidates = new Map();
  for (const row of rows) {
    const { team } = row.best;
    if (row.bandId !== rows[0].bandId || team.slots.some(s => idx.cards.get(s.cardId).bandId !== row.bandId)) {
      throw new Error('只能比較同團編隊');
    }
    const key = team.slots.map(s => s.cardId + '/' + s.snapId).sort().join() + ':' + team.slots[team.leaderSlot].cardId;
    candidates.set(key, team);
  }
  const pool = [...candidates.values()].map(team => ({ team, sum: 0, warnings: new Set(), bySong: new Map() }));
  for (const row of rows) {
    const evaluate = createGekisouEvaluator(idx, state, row.pc, { ...opts, missions: row.song.gekisouMissions });
    for (const c of pool) {
      const power = computeTeamPower(idx, state, c.team, row.song);
      const score = evaluate(c.team, power);
      c.sum += score.total;
      for (const w of score.warnings) c.warnings.add(w);
      const entry = { team: c.team, score, power: power.total };
      c.bySong.set(row.song.id, entry);
      if (score.total > row.best.score.total) row.best = entry;
    }
  }
  return { stable: pool.sort((a, b) => b.sum - a.sum)[0], count: pool.length };
}
