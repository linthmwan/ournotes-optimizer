// Haneoka 與 OtoNote 的唯讀預覽。預設只比對，不寫入帳號正本。
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createIndex, levelLimit, maxAwake, maxRank, maxSnapRank, snapLevelLimit } from '../src/engine/gamedata.js';

const readJSON = url => {
  try { return JSON.parse(fs.readFileSync(url, 'utf8').replace(/^\uFEFF/, '')); }
  catch { throw new Error('無法讀取 JSON，請確認路徑和格式'); }
};

export async function readTeamData(token, request = fetch) {
  if (!token?.startsWith('hnk_') || /\s/.test(token)) throw new Error('請在本機設定 HANEOKA_TOKEN（team:read）');
  let res;
  try {
    res = await request('https://haneoka.org/api/v1/team-data/intl', {
      headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(15000),
    });
  } catch { throw new Error('無法連線到 Haneoka'); }
  if (!res.ok) throw new Error('Haneoka HTTP ' + res.status + '，請確認服務狀態與 team:read 權限');
  try { return await res.json(); } catch { throw new Error('Haneoka 回應格式錯誤'); }
}

function integer(value, min, max, field) {
  if (typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value)) value = Number(value);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(field + ' 格式錯誤或超出範圍');
  return value;
}

// 將存檔中的累計 EXP 和點數按本機對應版本的主資料轉換。
function fromProgress(p, idx) {
  const { version, tables } = readJSON(new URL('../web/data/account-progress.json', import.meta.url));
  if (version !== idx.game.meta.rawVersion) throw new Error('等級表與主資料版本不一致，請執行 node tools/account-progress.mjs');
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

function fromOtoNote({ schemaVersion, source, growth, coverage }, idx) {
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
  }, idx);
}

function readInventory(data, idx) {
  if (data?.format === 'ournotes-growth-snapshot') return fromOtoNote(data, idx);
  if (data?.server !== 'intl' || !data.player) throw new Error('需要 Haneoka intl JSON 或 OtoNote 養成快照');
  if (data.schema === 'haneoka-game-save-v1') {
    const id = data.player._profileId;
    if (typeof id !== 'string' || !/^2\d{10}$/.test(id)) throw new Error('需要台港澳服的存檔');
    return fromProgress(data.player, idx);
  }
  if (data.schema != null || !Number.isSafeInteger(data.revision) || data.revision <= 0)
    throw new Error('沒有已儲存的卡庫或格式不支援');
  return data;
}

export function previewAccount(data, game, baseline) {
  const idx = createIndex(game);
  const { members, snaps, player } = readInventory(data, idx);
  if (!Array.isArray(members) || !Array.isArray(snaps)) throw new Error('缺少卡庫清單');
  const state = { version: 1, cards: {}, snaps: {}, account: {}, defaults: { cardsOwned: false, snapsOwned: false } };
  const problems = [], changes = [], warnings = [];
  function field(name, value, old, min, max) {
    if (value == null) { problems.push(name + ' 未記錄'); return; }
    const v = integer(value, min, max, name);
    if (old != null && v < old) problems.push(name + ' 低於本機資料');
    if (v !== old) changes.push(name + ' ' + (old ?? '無') + ' → ' + v);
    return v;
  }
  function cards(key, rows, catalog, snap) {
    const dest = state[key];
    for (const row of rows) {
      const id = integer(row.cardId, 1, Number.MAX_SAFE_INTEGER, key + ' ID');
      const card = catalog.get(id);
      if (!card || dest[id]) throw new Error(key + ' ID 未知或重複 ' + id);
      const get = (k, value, max) => field(key + '.' + id + '.' + k, value, baseline[key][id]?.[k], 1, max);
      const rank = get('rank', row.rank, snap ? maxSnapRank(idx, card) : maxRank(idx, card));
      const item = dest[id] = { owned: true, rank };
      if (!snap) {
        item.awake = get('awake', row.awake, maxAwake());
        item.liveSkillLevel = get('liveSkillLevel', row.liveSkillLevel, 5);
        // 一般演出不使用激奏。兩邊都未知時保持未填，不能丟掉已知等級。
        if (row.gekisoSkillLevel == null && baseline.cards[id]?.gekisouSkillLevel == null)
          warnings.push('卡片 ' + id + ' 的激奏技能未知，輸出不填');
        else item.gekisouSkillLevel = get('gekisouSkillLevel', row.gekisoSkillLevel, 5);
      }
      const limit = snap ? snapLevelLimit(idx, card, rank ?? maxSnapRank(idx, card)) : levelLimit(idx, card, item.awake ?? maxAwake());
      item.level = get('level', row.level, limit);
    }
    if (!rows.length) problems.push(key + ' 清單空白');
    for (const [id, old] of Object.entries(baseline[key])) {
      if (old.owned && !dest[id]) problems.push(key + '.' + id + ' 未出現在來源中');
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

async function main([source, option, ...rest]) {
  if (!source || (option && option !== '--export') || rest.length)
    throw new Error('用法 node tools/account-preview.mjs <檔案.json 或 --online> [--export]');
  const game = readJSON(new URL('../web/data/game.json', import.meta.url));
  const baseline = readJSON(new URL('../web/presets/my-account.json', import.meta.url)).state;
  const data = source === '--online' ? await readTeamData(process.env.HANEOKA_TOKEN) : readJSON(source);
  const { counts, changes, problems, warnings, bundle } = previewAccount(data, game, baseline);
  console.log('來源有 %d 張卡、%d 張快照。與本機預設帳號相比，%d 個欄位不同，%d 項待確認。', ...counts, changes.length, problems.length);
  for (const line of [...problems, ...warnings, ...changes].slice(0, 30)) console.log(line);
  if (!bundle) { console.log('資料不完整或有倒退，未產生檔案。'); process.exitCode = 2; return; }
  if (option === '--export') {
    const dir = new URL('../import/', import.meta.url);
    fs.mkdirSync(dir, { recursive: true });
    const file = 'account-preview-' + Date.now() + '.json';
    fs.writeFileSync(new URL(file, dir), JSON.stringify(bundle, null, 2), { flag: 'wx' });
    console.log('已另存 import/' + file + '。請確認來源帳號及新增卡片是否齊全再匯入。');
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; });
}
