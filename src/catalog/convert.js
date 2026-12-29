// 離線建置和網頁更新共用。API 未提供的樂團與角色沿用工作台資料。
// 主資料的時間字串是日本時間（UTC+9）：活動 8 寫 12/18 14:59:59 結束，遊戲畫面（台港澳）顯示 12/18 13:59。
// 轉成台灣時間（UTC+8）再輸出，介面直接顯示、event.js 的 gameTimeMs 直接用。空字串原樣保留。
export const twTime = (s) => {
  const m = String(s ?? '').match(/^(\d{4})([/-])(\d{1,2})[/-](\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})$/);
  if (!m) return s;
  const d = new Date(Date.UTC(+m[1], +m[3] - 1, +m[4], +m[5] - 1, +m[6], +m[7])).toISOString();
  return `${d.slice(0, 10).replace(/-/g, m[2])} ${d.slice(11, 19)}`;
};
const stripTags = (s) => s.replace(/<[^>]+>/g, '').replace(/\s*\n\s*/g, ' ').trim();
export const groupBy = (rows, key) => {
  const m = new Map();
  for (const r of rows) {
    const k = r[key];
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
};

// ---------- 基本對照 ----------
export const TYPE_NAMES = { 1: '緋紅', 2: '紺碧', 3: '翡翠', 4: '琉金', 5: '紫苑' }; // 依據見 docs/mvp-assumptions.md A1
const RARITY = { 2: 'R', 3: 'SR', 4: 'SSR', 10: 'SP', 20: 'BD' };
export const DIFFS = ['easy', 'normal', 'hard', 'expert'];
export const byRank = (rows, valueKey = '_value') => Object.fromEntries(rows.sort((a, b) => a._scoreRank - b._scoreRank).map((r) => [r._scoreRank, r[valueKey]]));

export function convertCatalog(load, fillChart, base) {
  const textRows = load('MasterText');
  const T = new Map(textRows.map((r) => [r._id, r._traditionalChinese || r._japanese || '']));
  const txt = (id) => (id ? T.get(id) ?? '' : '');
  const bands = base?.bands ?? load('MasterBand').map((b) => ({ id: b._id, name: txt(b._nameTextID), color: b._mainColorCode }));
  const characters = base?.characters ?? load('MasterCharacter')
    .filter((c) => !c._isNonPlayable)
    .map((c) => ({ id: c._id, name: txt(c._nameTextID), shortName: txt(c._shortNameTextID), bandId: c._bandID, color: c._mainColorCode }));
  const charById = new Map(characters.map((c) => [c.id, c]));

  // ---------- 技能（效果／條件／對象原樣攤平） ----------
  const targetRows = new Map(load('MasterSkillTarget').map((r) => [r._id, r]));
  const target = (id) => {
    const r = targetRows.get(id);
    if (!r) return { id, unknown: true };
    const o = { id, kind: r._skillTargetType };
    if (r._bandID) o.bandId = r._bandID;
    if (r._cardType) o.type = r._cardType;
    if (r._characterID) o.characterId = r._characterID;
    if (r._tagID) o.tagId = r._tagID;
    if (r._judgement !== undefined && r._judgement !== -1) o.judgement = r._judgement;
    if (r._liveMusicType) o.musicType = r._liveMusicType;
    if (r._gekisouMissionType) o.gekisouMissionType = r._gekisouMissionType;
    if (r._liveSkillCategories?.length) o.liveSkillCategories = r._liveSkillCategories;
    if (r._gekisouSkillCategories?.length) o.gekisouSkillCategories = r._gekisouSkillCategories;
    return o;
  };
  const condRows = new Map(load('MasterSkillCondition').map((r) => [r._id, r]));
  const condSets = new Map(load('MasterSkillConditionSet').map((r) => [r._group, r._conditionIds]));
  const condGroup = (g) =>
    !g
      ? undefined
      : (condSets.get(g) || [null]).map((cid) => {
          const c = condRows.get(cid);
          if (!c) return { id: cid, unknown: true };
          return { type: c._conditionType, negate: !c._isPositive, values: c._conditionValues, targets: (c._conditionTargetIDs || []).map(target) };
        });
  const cumRows = new Map(load('MasterSkillCumulativeCondition').map((r) => [r._id, r]));
  const cumulative = (id) => {
    if (!id) return undefined;
    const c = cumRows.get(id);
    if (!c) return { id, unknown: true };
    return { type: c._skillCumulativeConditionType, values: c._conditionValues, targets: (c._conditionTargetIDs || []).map(target), max: c._maxCumulativeCount };
  };
  const effect = (r) => {
    const e = { type: r._skillEffectType ?? 0, value: r._effectValue ?? 0 };
    if (r._activationTimeSecond) e.seconds = r._activationTimeSecond;
    if (r._maxEffectValue) e.maxValue = r._maxEffectValue;
    if (r._effectLimitCount) e.limitCount = r._effectLimitCount;
    if (r._skillTargetIDs?.length) e.targets = r._skillTargetIDs.map(target);
    const cond = condGroup(r._skillConditionGroup);
    if (cond) e.condition = cond;
    const rel = condGroup(r._skillReleaseConditionGroup);
    if (rel) e.release = rel;
    if (r._skillTriggerType) e.trigger = { type: r._skillTriggerType, condition: condGroup(r._skillTriggerConditionGroup) };
    const cum = cumulative(r._skillCumulativeConditionID);
    if (cum) e.cumulative = cum;
    return e;
  };

  // 把說明文字的 {effects[0].value/100:F1} 之類的佔位符換成數字。
  function nameOfTarget(t) {
    if (!t) return '?';
    if (t.characterId) return charById.get(t.characterId)?.name ?? `角色${t.characterId}`;
    if (t.bandId) return bands.find((b) => b.id === t.bandId)?.name ?? `樂團${t.bandId}`;
    if (t.type) return TYPE_NAMES[t.type] ?? `類型${t.type}`;
    return '?';
  }
  function render(fmt, effects) {
    if (!fmt) return '';
    return stripTags(
      fmt.replace(/\{0 < effects\[0\]\.time \? "([^"]*)" : ""\}/g, (_, start) => effects[0]?.seconds ? start : '')
        .replace(/\{0 < effects\[0\]\.time \? effects\[0\]\.time ~ "([^"]*)" : "([^"]*)"\}/g,
          (_, unit, fallback) => effects[0]?.seconds ? effects[0].seconds + unit : fallback)
        .replace(/\{([^{}]+?)(?::F(\d))?\}/g, (whole, expr, digits) => {
        let ok = true;
        const sub = expr
          .replace(/effects\[(\d)\]\.cCon\.maxCount/g, (_, i) => String(effects[i]?.cumulative?.max))
          .replace(/effects\[(\d)\]\.(t?con)\[0\]\[(\d)\]\.values\[(\d)\]/gi, (_, i, key, j, k) =>
            String((key === 'tCon' ? effects[i]?.trigger : effects[i])?.condition?.[j]?.values?.[k]))
          .replace(/effects\[(\d)\]\.([A-Za-z]+)(\[(\d)\]\[(\d)\]\.targets\[(\d)\]\.name|\.values\[(\d)\])?/g, (m, i, prop, tail, a, b, c, vi) => {
          const e = effects[Number(i)];
          if (!e) return (ok = false), '0';
          if (prop === 'con' && tail) {
            const cond = e.condition?.[Number(a)];
            return JSON.stringify(nameOfTarget(cond?.targets?.[Number(c)]));
          }
          if (prop === 'cCon') return String(e.cumulative?.values?.[Number(vi)] ?? 0);
          if (prop === 'value') return String(e.value ?? 0);
          if (prop === 'time') return String(e.seconds ?? 0);
          if (prop === 'maxValue') return String(e.maxValue ?? 0);
          if (prop === 'limitCount' || prop === 'EffectExecuteLimitCount') return String(e.limitCount ?? 0);
          return (ok = false), '0';
        });
        if (!ok) return whole;
        if (/^".*"$/.test(sub.trim())) return JSON.parse(sub.trim());
        // 公開資料只需乘除和格式化，絕不執行說明文字。
        if (!/^-?\d+(?:\.\d+)?(?:\s*[*/]\s*\d+(?:\.\d+)?)*$/.test(sub)) return whole;
        const tokens = sub.split(/\s*([*/])\s*/);
        let v = Number(tokens[0]);
        for (let i = 1; i < tokens.length; i += 2) v = tokens[i] === '*' ? v * tokens[i+1] : v / tokens[i+1];
        return digits !== undefined ? Number(v).toFixed(Number(digits)).replace(/\.0+$/, '') : String(v);
      }),
    );
  }

  function buildSkills(skillTable, effectTable, idField) {
    const defs = new Map(load(skillTable).map((s) => [s._id, s]));
    const rows = groupBy(load(effectTable), idField);
    const out = {};
    for (const [sid, list] of rows) {
      const def = defs.get(sid);
      const byLevel = groupBy(list.sort((a, b) => a._id - b._id), '_level');
      const levels = {};
      const fmt = def ? txt(def._descriptionTextFormatID) : '';
      for (const [lv, effs] of byLevel) {
        const effects = effs.map(effect);
        levels[lv] = { effects, text: render(fmt, effects) };
      }
      out[sid] = {
        id: sid,
        name: def ? txt(def._nameTextID) : '',
        categories: def?._skillCategories ?? def?._displaySkillCategories ?? [],
        ...(def?._gekisouMissionType ? { missionType: def._gekisouMissionType } : {}),
        levels,
      };
    }
    return out;
  }

  const mcRaw = load('MasterMemberCard');
  const scRaw = load('MasterSupportCard');
  const used = (arr) => new Set(arr.filter(Boolean));
  const pick = (all, ids) => Object.fromEntries(Object.entries(all).filter(([k]) => ids.has(Number(k))));
  const skills = {
    leader: pick(buildSkills('MasterLeaderSkill', 'MasterLeaderSkillEffect', '_leaderSkillID'), used(mcRaw.map((c) => c._leaderSkillID))),
    live: pick(buildSkills('MasterLiveSkill', 'MasterLiveSkillEffect', '_liveSkillID'), used(mcRaw.map((c) => c._liveSkillID))),
    gekisou: pick(buildSkills('MasterGekisouSkill', 'MasterGekisouSkillEffect', '_gekisouSkillID'), used(mcRaw.map((c) => c._gekisouSkillID))),
    snap: pick(buildSkills('MasterSupportSkill', 'MasterSupportSkillEffect', '_supportSkillID'), used(scRaw.flatMap((c) => [c._supportSkillId01, c._supportSkillId02]))),
    gekisouSnap: pick(
      buildSkills('MasterGekisouSupportSkill', 'MasterGekisouSupportSkillEffect', '_gekisouSupportSkillID'),
      used(scRaw.flatMap((c) => [c._gekisouSupportSkillId01, c._gekisouSupportSkillId02])),
    ),
  };

  // ---------- 卡片與 Snap ----------
  const cards = mcRaw.map((c) => ({
    id: c._id,
    title: txt(c._subtitleTextID),
    characterId: c._characterID,
    bandId: charById.get(c._characterID)?.bandId ?? 0,
    rarity: RARITY[c._rarity] ?? String(c._rarity),
    rarityCode: c._rarity,
    type: c._cardType,
    statsMax: [c._performancePowerMax, c._technicPowerMax, c._visualPowerMax],
    levelGroup: c._memberCardLevelGroup,
    awakeGroup: c._memberCardAwakeGroup,
    rankGroup: c._memberCardRankGroup,
    tagIds: c._bestMusicTagIDs ?? [],
    leaderSkillId: c._leaderSkillID,
    liveSkillId: c._liveSkillID,
    gekisouSkillId: c._gekisouSkillID,
    releasedAt: twTime(c._startAt),
  }));
  const snaps = scRaw.map((s) => ({
    id: s._id,
    title: txt(s._descriptionTextID),
    name: txt(s._nameTextID),
    characterIds: s._characterIDs ?? [],
    rarity: RARITY[s._rarity] ?? String(s._rarity),
    rarityCode: s._rarity,
    type: s._cardType,
    statsMax: [s._performancePowerMax, s._technicPowerMax, s._visualPowerMax],
    levelGroup: s._supportCardLevelGroup,
    rankGroup: s._supportCardRankGroup,
    skillIds: [s._supportSkillId01, s._supportSkillId02].filter(Boolean),
    gekisouSkillIds: [s._gekisouSupportSkillId01, s._gekisouSupportSkillId02].filter(Boolean),
    releasedAt: twTime(s._startAt),
  }));
  // ---------- 歌曲與譜面 ----------
  const scoreRows = new Map(load('MasterLiveMusicScore').map((r) => [r._id, r]));
  const songs = load('MasterLiveMusic')
    .sort((a, b) => a._sortOrder - b._sortOrder)
    .map((m) => {
      const charts = {};
      [m._easyID, m._normalID, m._hardID, m._expertID].forEach((sid, i) => {
        const s = scoreRows.get(sid);
        if (!s) return;
        const c = { scoreId: sid, level: s._musicScoreLevel, displayLevel: s._musicScoreDisplayLevel, notes: s._fullComboCount, available: false };
        fillChart(c, m, DIFFS[i], s);
        charts[DIFFS[i]] = c;
      });
      return {
        id: m._id,
        title: txt(m._titleTextID),
        bandIds: m._bandIDs ?? [],
        musicType: m._musicType,
        tagIds: m._bestMusicTagIDs ?? [],
        // 激奏區間類型（1 = COMBO、2 = LUCK、3 = JUST；依技能對象推得；注意〈顏〉資料是 3 但實測畫面是 COMBO）
        gekisouMissions: [m._gekisouMission1, m._gekisouMission2, m._gekisouMission3],
        releasedAt: twTime(m._startAt),
        charts,
      };
    });

  // ---------- 活動（docs/event.md） ----------
  // 機械式轉換：活動清單與期間、每場基礎值（依分數評價 _scoreRank 2～7）、加速倍率、加成條件。
  // 加成怎麼套用（哪一種 _eventBonusType 算 pt、哪一種算道具）由 src/engine/event.js 決定（已用實打驗證，docs/event.md）。
  const itemRows = new Map(load('MasterItem').map((r) => [r._id, r]));
  const livePointRows = load('MasterLiveEventPoint');
  const liveRewardRows = load('MasterLiveEventReward');
  const chPointRows = load('MasterChallengeLiveEventPoint');
  const chRewardRows = load('MasterChallengeLiveEventReward');
  const effectRows = groupBy(load('MasterEventEffect'), '_eventId');
  const challengeMusicRows = groupBy(load('MasterChallengeMusic'), '_eventId');
  // 試煉演出活動（活動種類 2，活動 8 起）：試煉樂曲與「三首最高分總和」的報酬門檻
  const tryMusicRows = groupBy(load('MasterTryMusic'), '_eventId');
  const tryTotalRows = groupBy(load('MasterTryMusicTotalScoreReward'), '_eventId');
  const events = load('MasterEvent')
    .sort((a, b) => a._id - b._id)
    .map((e) => ({
      id: e._id,
      name: txt(e._nameTextId),
      type: e._eventType,
      startAt: twTime(e._startAt), // 台灣時間（UTC+8）
      endAt: twTime(e._endAt),
      displayEndAt: twTime(e._displayEndAt),
      musicId: e._musicId,
      rankingDisabled: !!e._isRankingDisabled,
      item: { id: e._eventItemId, name: txt(itemRows.get(e._eventItemId)?._nameTextId) },
      // 每場基礎值：[scoreRank] → 數值
      livePoint: byRank(livePointRows.filter((r) => r._group === e._liveEventPointGroup)),
      liveItem: byRank(liveRewardRows.filter((r) => r._eventGroup === e._liveEventRewardGroup && r._resourceId === e._eventItemId), '_resourceCount'),
      challengePoint: byRank(chPointRows.filter((r) => r._group === e._challengeLiveEventPointGroup)),
      challengeItem: byRank(chRewardRows.filter((r) => r._eventGroup === e._challengeLiveEventRewardGroup && r._resourceId === e._eventItemId), '_resourceCount'),
      // 挑戰樂曲（MasterChallengeMusic）：musicType＝挑戰演出時這首歌的屬性（可能和一般演出不同；例：活動 7〈鳴らす〉一般 3、挑戰 2）
      challengeMusics: (challengeMusicRows.get(e._id) || []).sort((a, b) => a._id - b._id).map((r) => ({ songId: r._liveMusicId, musicType: r._musicType })),
      // 試煉樂曲（MasterTryMusic）：musicType＝試煉樂曲時這首歌的屬性（活動 8〈ホワイトノイズ〉一般 3、試煉 2）。綜合力和挑戰演出同一套算法（event.js 的 challengeSong）
      trialMusics: (tryMusicRows.get(e._id) || []).sort((a, b) => a._id - b._id).map((r) => ({ songId: r._liveMusicId, musicType: r._liveMusicType })),
      trialTotalScoreSteps: (tryTotalRows.get(e._id) || []).map((r) => r._totalScore).sort((a, b) => a - b),
      // 加成條件：resource 2＝團員卡、3＝快照；bonusType 是 _eventBonusType 原值；values[rank-1] 萬分比（rank＝卡的覺醒／快照的開放上限）
      effects: (effectRows.get(e._id) || [])
        .sort((a, b) => a._id - b._id)
        .map((r) => {
          const o = { id: r._id, resource: r._resourceTypeConstraint, bonusType: r._eventBonusType, values: [1, 2, 3, 4, 5].map((i) => r[`_rank${i}EffectValue`]) };
          if (r._memberCardId) o.cardId = r._memberCardId;
          if (r._supportCardId) o.snapId = r._supportCardId;
          if (r._characterId) o.characterId = r._characterId;
          if (r._bandId) o.bandId = r._bandId;
          if (r._cardType) o.cardType = r._cardType;
          if (r._tagId) o.tagId = r._tagId;
          return o;
        }),
    }));
  // 每首歌的分數評價門檻（MasterLiveScoreRank，依歌曲的 _liveScoreRankGroup；四個難度共用同一組）
  const scoreRankGroups = groupBy(load('MasterLiveScoreRank'), '_group');
  const musicRows = new Map(load('MasterLiveMusic').map((m) => [m._id, m]));
  for (const s of songs) {
    const rows = scoreRankGroups.get(musicRows.get(s.id)?._liveScoreRankGroup) || [];
    s.scoreRanks = rows.sort((a, b) => a._liveScoreRank - b._liveScoreRank).map((r) => [r._liveScoreRank, r._requiredScore]);
  }
  return { bands, characters, cards, snaps, songs, skills, events, textRows, txt, target };
}
