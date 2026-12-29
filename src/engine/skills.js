// 技能代碼的解讀。每個代碼的依據寫在 docs/mvp-assumptions.md 的 E 區。
// 原則：解讀不了的代碼回報為 unsupported，不默默當成 0。

/** 隊長技能效果類型 → 加哪個能力值（null = 全部）。 */
export const LEADER_STAT_EFFECTS = {
  1000: { stat: null, label: '全能力' },
  1001: { stat: 1, label: '技巧' },
  1002: { stat: 2, label: '形象' },
  1003: { stat: 0, label: '表演' },
  // 150x：依隊伍組成累加、作用於全隊（例：每有 1 名非琉金成員，全員技巧 +24%，最多 2 人）
  1500: { stat: null, label: '全能力（依組成累加）', cumulative: true },
  1501: { stat: 1, label: '技巧（依組成累加）', cumulative: true },
  1502: { stat: 2, label: '形象（依組成累加）', cumulative: true },
  1503: { stat: 0, label: '表演' },
};

export const LIVE_EFFECTS = {
  2000: '分數 UP',
  2004: 'PERFECT 以上的分數 UP',
};

export const SNAP_EFFECTS = {
  15000: '演出技能時間延長',
  2001: '每 N 次 PERFECT 分數 UP（累加）',
  12006: 'GREAT 轉 PERFECT',
  3001: 'LIFE 回復（不影響分數）',
  3003: 'LIFE 不減少（不影響分數）',
};

/** 對象（MasterSkillTarget）是否符合某位成員。kind 3 = 成員篩選、kind 4 = 判定篩選。 */
export function targetMatchesMember(t, card) {
  if (t.unknown) return false;
  if (t.kind !== 3) return false;
  if (t.bandId && t.bandId !== card.bandId) return false;
  if (t.type && t.type !== card.type) return false;
  if (t.characterId && t.characterId !== card.characterId) return false;
  if (t.tagId && !card.tagIds.includes(t.tagId)) return false;
  // 「持有演出技能【LIFE】等類別的成員」「持有激奏技能【LUCK】等類型的成員」（createIndex 會把這兩個屬性掛到卡片上）
  if (t.liveSkillCategories) {
    if (!card.liveSkillCategories) return null;
    if (!t.liveSkillCategories.some((x) => card.liveSkillCategories.includes(x))) return false;
  }
  if (t.gekisouMissionType) {
    if (card.gekisouMissionType === undefined) return null;
    if (card.gekisouMissionType !== t.gekisouMissionType) return false;
  }
  if (t.gekisouSkillCategories) return null; // 目前沒有卡片用到，未支援
  return true;
}

/** 一組對象：任一符合即可（空陣列 = 全部成員）。回傳 true/false/null(不支援) */
export function anyTargetMatches(targets, card) {
  if (!targets || targets.length === 0) return true;
  let unsupported = false;
  for (const t of targets) {
    const r = targetMatchesMember(t, card);
    if (r === true) return true;
    if (r === null) unsupported = true;
  }
  return unsupported ? null : false;
}

/** 判定類對象（kind 4）列出的判定代碼，例如 [5,6] = PERFECT、JUST。 */
export const judgementTargets = (targets) => (targets || []).filter((t) => t.kind === 4).map((t) => t.judgement);

/**
 * 依「隊伍組成」判斷條件。目前支援：
 *  3000 = 隊伍中有符合對象的成員（negate 時為沒有）
 *  3001 = 全隊只編組指定樂團
 *  4013 = 演出指定樂團的樂曲
 *  5000 = Snap 裝備的成員符合對象
 *  2001 = 發動時 LIFE ≥ 值（用 ctx.lifeAssumedAbove 判斷）
 *  4010 = 裝備成員的演出技能發動時（觸發條件，視為成立）
 * 其他回傳 null（不支援）。
 */
export function evalCondition(conds, ctx) {
  if (!conds || conds.length === 0) return true;
  for (const c of conds) {
    let r;
    switch (c.type) {
      case 3000:
        r = ctx.teamCards ? ctx.teamCards.some((card) => anyTargetMatches(c.targets, card) === true) : null;
        break;
      case 3001:
        if (ctx.teamBandId == null || !c.targets?.every(t => t.bandId)) return null;
        r = c.targets.some(t => t.bandId === ctx.teamBandId);
        break;
      case 4013:
        if (!ctx.song || !c.targets?.every(t => t.bandId)) return null;
        r = c.targets.some(t => ctx.song.bandIds.includes(t.bandId));
        break;
      case 5000:
        r = ctx.member ? anyTargetMatches(c.targets, ctx.member) === true : null;
        break;
      case 2001:
        r = (ctx.lifeAtActivation ?? 1000) >= (c.values?.[0] ?? 0);
        break;
      case 4010:
        r = true;
        break;
      default:
        return null;
    }
    if (c.negate) r = !r;
    if (!r) return false;
  }
  return true;
}

/** 累加條件：3000 = 隊伍中符合對象的人數（上限 max）。 */
export function evalCumulativeCount(cum, ctx) {
  if (!cum) return 1;
  if ((cum.type === 3000 || cum.type === 3001) && ctx.teamCards) {
    // 3001 的累加人數不包含發動者，實際隊長不一定位於第一格。
    if (cum.type === 3001 && ctx.leaderId == null) return null;
    const n = ctx.teamCards.filter(card => (cum.type === 3000 || card.id !== ctx.leaderId) && anyTargetMatches(cum.targets, card) === true).length;
    return Math.min(n, cum.max ?? n);
  }
  return null;
}
