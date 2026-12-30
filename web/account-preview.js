import { createIndex, levelLimit, maxAwake, maxRank, maxSnapRank, snapLevelLimit } from '../src/engine/gamedata.js?v=20261230-7';

function integer(value, min, max, field) {
  if (typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value)) value = Number(value);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(field + ' 格式錯誤或超出範圍');
  return value;
}

// 換算等級前先查卡表。新卡查不到等級組，晚查就會變成「累計值無法核對」，看不出是缺哪張卡。
// unknownCard 讓各入口補上自己的更新方式，這裡只說缺什麼。
function checkKnown(members, snaps, idx) {
  const missing = [['團員卡', members, idx.cards], ['快照', snaps, idx.snaps]].flatMap(([label, ids, catalog]) => {
    const list = [...new Set(ids.map(id => integer(id, 1, Number.MAX_SAFE_INTEGER, label + '編號')))].filter(id => !catalog.has(id));
    return list.length ? [label + ' ' + list.slice(0, 5).map(id => '#' + id).join('、') + (list.length > 5 ? ' 等 ' + list.length + ' 張' : '')] : [];
  });
  if (missing.length) throw Object.assign(new Error('卡表還沒有' + missing.join('和') + '，可能是新卡，主資料尚未更新。'), { unknownCard: true });
}

// 將存檔中的累計 EXP 和點數按本機對應版本的主資料轉換。
function fromProgress(p, idx, levels) {
  const { version, tables } = levels;
  if (version !== idx.game.meta.rawVersion) throw new Error('等級表與主資料版本不一致，請執行 node tools/account-progress.mjs');
  checkKnown((p._memberCards ?? []).map(r => r._masterId), (p._supportCards ?? []).map(r => r._masterId), idx);
  function progress(exp, explicit, table, group) {
    if (exp == null) return explicit;
    const n = integer(exp, 0, Number.MAX_SAFE_INTEGER, table);
    const row = tables[table][group ?? 'all']?.find(([need]) => need <= n);
    if (!row || (explicit != null && Number(explicit) !== row[1])) throw new Error(table + ' 累計值與等級無法核對，請檢查主資料版本');
    return row[1];
  }
  function bonuses(rows, value) {
    const result = Object.create(null);
    for (const row of rows ?? []) {
      const id = integer(row._masterId, 1, Number.MAX_SAFE_INTEGER, '加成 ID');
      if (id in result) throw new Error('重複加成 ID');
      result[id] = value(row);
    }
    return result;
  }
  return {
    members: (p._memberCards ?? []).map(r => ({
      cardId: r._masterId, awake: r._awakeCount, rank: r._rank,
      level: progress(r._exp, r._level, 'MemberCardLevel', idx.cards.get(Number(r._masterId))?.levelGroup),
      liveSkillLevel: r._liveSkillLevel, gekisoSkillLevel: r._performanceSkillLevel,
    })),
    snaps: (p._supportCards ?? []).map(r => ({
      cardId: r._masterId, rank: r._rank,
      level: progress(r._exp, r._level, 'SupportCardLevel', idx.snaps.get(Number(r._masterId))?.levelGroup),
    })),
    player: {
      characterRanks: bonuses(p._characters, r => progress(r._exp, r._rank, 'CharacterRank')),
      bandItems: bonuses(p._bandItems, r => r._level),
      vipRank: progress(p._vip?._point, p.playerModifiers?.vipRank, 'Vip'),
    },
  };
}

function fromOtoNote({ schemaVersion, source, growth, coverage }, idx, levels) {
  if (schemaVersion !== 1 || !growth || !coverage) throw new Error('需要 OtoNote 第 1 版養成快照及讀取範圍');
  const legacy = source?.region === 'TW/HK/MO' && source.serverId == null;
  if ((!legacy && source?.serverId !== 'global-hmt') ||
      (source.region != null && !['global', 'TW/HK/MO'].includes(source.region)) ||
      (source.edition != null && source.edition !== 'global')) throw new Error('需要台港澳服的 OtoNote 快照');
  function rows(group, map) {
    if (coverage[group] !== 'observed') return [];
    const list = growth[group];
    if (!Array.isArray(list) || list.some(r => !r || typeof r !== 'object' || Array.isArray(r)))
      throw new Error('OtoNote ' + group + ' 格式錯誤');
    return list.map(map);
  }
  // 僅取養成欄位。OtoNote 的激奏等級使用 gekisouSkillLevel，與 performanceSkillLevel 分開。
  return fromProgress({
    _memberCards: rows('memberCards', r => ({
      _masterId: r.masterId, _exp: r.exp, _rank: r.cardRank, _awakeCount: r.awakeCount,
      _liveSkillLevel: r.liveSkillLevel, _performanceSkillLevel: r.gekisouSkillLevel,
    })),
    _supportCards: rows('supportCards', r => ({ _masterId: r.masterId, _exp: r.exp, _rank: r.cardRank })),
    _characters: rows('characterRanks', r => ({ _masterId: r.characterId, _exp: r.exp })),
    _bandItems: rows('bandItems', r => ({ _masterId: r.masterId, _level: r.level })),
    _vip: coverage.tgw === 'observed' ? { _point: growth.tgw?.point } : undefined,
  }, idx, levels);
}

// OtoNote 網站「我的養成」匯出的備份已經是等級，不要再用 EXP 換算。
function fromPersonalGrowth({ schemaVersion, region, serverId, inventory, account }) {
  if (schemaVersion !== 1 || region !== 'global' || serverId !== 'global-hmt')
    throw Error('請選擇台港澳服的 OtoNote 第 1 版養成備份。');
  if (!account || !inventory?.growth || Object.keys(account.bandItemTotals ?? {}).length)
    throw Error('請在 OtoNote 同步完整卡庫與各項樂團道具後再匯出。');
  function rows(kind) {
    const ids = inventory[kind + 'CardIds'];
    if (!Array.isArray(ids)) throw Error('養成備份缺少持有清單。');
    return ids.map(key => {
      const match = typeof key === 'string' && /^(member|support)-card-([1-9]\d*)$/.exec(key);
      const g = inventory.growth[key];
      if (!match || match[1] !== kind || !g) throw Error('卡片編號或養成紀錄不完整。');
      return { cardId: match[2], level: g.level, rank: g.rank, awake: g.awake,
        liveSkillLevel: g.skillLevel, gekisoSkillLevel: g.gekisouSkillLevel };
    });
  }
  return { members: rows('member'), snaps: rows('support'),
    player: { characterRanks: account.characterRanks, bandItems: account.bandItems, vipRank: account.tgwCardRank } };
}

function readInventory(data, idx, levels) {
  if (data?.format === 'otonote-personal-growth') return fromPersonalGrowth(data);
  if (data?.format === 'ournotes-growth-snapshot') return fromOtoNote(data, idx, levels);
  if (data?.server !== 'intl' || !data.player) throw new Error('需要 Haneoka intl JSON 或 OtoNote 養成快照');
  if (data.schema === 'haneoka-game-save-v1') {
    const id = data.player._profileId;
    if (typeof id !== 'string' || !/^2\d{10}$/.test(id)) throw new Error('需要台港澳服的存檔');
    return fromProgress(data.player, idx, levels);
  }
  if (data.schema != null || !Number.isSafeInteger(data.revision) || data.revision <= 0)
    throw new Error('沒有已儲存的卡庫或格式不支援');
  return data;
}

export function previewAccount(data, game, baseline, levels) {
  const idx = createIndex(game);
  const { members, snaps, player } = readInventory(data, idx, levels);
  if (!Array.isArray(members) || !Array.isArray(snaps)) throw new Error('缺少卡庫清單');
  checkKnown(members.map(r => r.cardId), snaps.map(r => r.cardId), idx);
  const state = { version: 1, cards: {}, snaps: {}, account: {}, defaults: { cardsOwned: false, snapsOwned: false } };
  const problems = [], changes = [], warnings = [];
  // changes 供開發比對，維持欄位代碼。problems 會直接顯示給使用者，要寫成看得懂的名稱。
  function label(name) {
    const [key, id, prop] = name.split('.');
    if (key === 'characterRanks') return idx.characters.get(Number(id)).name + '的角色等級';
    if (key === 'bandItemLevels') return '樂團道具' + idx.bandItems.get(Number(id)).name;
    if (key === 'tgwCardRank') return 'T.G.W Rank';
    const snap = key === 'snaps';
    return (snap ? '快照 #' : '團員卡 #') + id + '〈' + (snap ? idx.snaps : idx.cards).get(Number(id)).title + '〉的' +
      { level: '等級', rank: snap ? '突破' : '覺醒', awake: '特訓', liveSkillLevel: '演出技能等級', gekisouSkillLevel: '激奏技能等級' }[prop];
  }
  function field(name, value, old, min, max) {
    if (value == null) { problems.push(label(name) + '未記錄'); return; }
    const v = integer(value, min, max, label(name));
    if (old != null && v < old) problems.push(label(name) + '低於本機資料（' + old + ' → ' + v + '）');
    if (v !== old) changes.push(name + ' ' + (old ?? '無') + ' → ' + v);
    return v;
  }
  function cards(key, rows, catalog, snap) {
    const dest = state[key], kind = snap ? '快照' : '團員卡';
    for (const row of rows) {
      const id = Number(row.cardId);
      const card = catalog.get(id);
      if (dest[id]) throw new Error(kind + ' #' + id + ' 重複，請重新匯出養成資料。');
      const get = (k, value, max) => field(key + '.' + id + '.' + k, value, baseline[key][id]?.[k], 1, max);
      const rank = get('rank', row.rank, snap ? maxSnapRank(idx, card) : maxRank(idx, card));
      const item = dest[id] = { owned: true, rank };
      if (!snap) {
        item.awake = get('awake', row.awake, maxAwake());
        item.liveSkillLevel = get('liveSkillLevel', row.liveSkillLevel, 5);
        // 一般演出不使用激奏。兩邊都未知時保持未填，不能丟掉已知等級。
        if (row.gekisoSkillLevel == null && baseline.cards[id]?.gekisouSkillLevel == null)
          warnings.push('團員卡 #' + id + ' 的激奏技能未知，輸出不填');
        else item.gekisouSkillLevel = get('gekisouSkillLevel', row.gekisoSkillLevel, 5);
      }
      const limit = snap ? snapLevelLimit(idx, card, rank ?? maxSnapRank(idx, card)) : levelLimit(idx, card, item.awake ?? maxAwake());
      item.level = get('level', row.level, limit);
    }
    if (!rows.length) problems.push(kind + '清單空白');
    for (const [id, old] of Object.entries(baseline[key])) {
      if (old.owned && !dest[id]) problems.push(kind + ' #' + id + ' 未出現在來源中');
    }
  }
  cards('cards', members, idx.cards, false);
  cards('snaps', snaps, idx.snaps, true);
  function bonuses(key, input, catalog, min, limit) {
    const dest = state.account[key] = {};
    for (const id of Object.keys(input ?? {})) {
      if (!catalog.has(Number(id)) || String(Number(id)) !== id) throw new Error(key + ' 有未知 ID，請核對主資料');
    }
    for (const [id, item] of catalog) {
      dest[id] = field(key + '.' + id, input?.[id], baseline.account[key][id], min, limit(item));
    }
  }
  bonuses('characterRanks', player.characterRanks, idx.characters, 1, () => game.account.characterRankMax);
  bonuses('bandItemLevels', player.bandItems, idx.bandItems, 0, item => item.maxLevel);
  state.account.tgwCardRank = field('tgwCardRank', player.vipRank, baseline.account.tgwCardRank, 0, game.account.tgwCardRankMax);
  return { counts: [members.length, snaps.length], changes, problems, warnings, bundle: problems.length ? null : { state } };
}
