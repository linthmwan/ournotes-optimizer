// 激奏舞台的實打紀錄（不碰 DOM，Node 測試直接用：tests/play-record.test.mjs）。
// 一場一份 JSON：畫面上的隊伍、當時的預估、結算畫面的數字，加上足以在 Node 重算這支隊伍的最小帳號資料。
// 紀錄不含任何玩家名稱或 ID。格式與使用方式見 docs/play-records.md。
import { computeTeamPower, estimateGekisouScore, stateFingerprint, cardLabel, MISSION_NAMES } from '../src/engine/index.js?v=20261230-7';
import { missionPattern } from '../src/engine/gekisou.js?v=20261230-7';

export const RECORD_FORMAT = 'ournotes-play-record';
export const RECORD_VERSION = 1;
export const RECORDS_KEY = 'ournotes-optimizer:play-records';
// 瀏覽器清單只是方便重新下載，下載的檔案才是正本。上限避免擠掉同一個儲存空間裡的卡庫與總表。
export const RECORDS_CAP = 100;
// 演出紀錄十格的合計本來就比「總分 − BONUS」少，每個判定約 7.6～8.4 分（七場實打，推測是各列分別捨去）。
export const ROWS_GAP = [6, 10];
// 實際 ÷ 模型離 1 多遠算相符、略有差距。激奏總分會隨技能發動順序浮動，三區合計約差一成，
// 所以比一般演出寬（workbench-model 的 NOISE_PCT 是 2%）。
export const CLOSE = 0.04, NEAR = 0.08;

const JUDGEMENTS = ['perfect', 'great', 'good', 'bad', 'miss'];
const SOURCES = ['schedule', 'manual', 'song'];
const SOURCE_TEXT = { schedule: '當期排程', manual: '手動指定', song: '這首歌的判定' };
// 各挑戰在畫面上比的成績。
const POINT_NAMES = ['', '最大激奏 COMBO', 'LUCK pt', '累計 JUST'];
const fmt = n => Math.round(n).toLocaleString('en-US');
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const isInt = v => Number.isInteger(v);
const validRank = v => isInt(v) && v >= 1 && v <= 5;
const count = v => isInt(v) && v >= 0;

// 遊戲日在台灣時間 03:00 換日，舞台排程也在這個時間換題，凌晨打的場次算前一天。
export const gameDay = (when = Date.now()) => new Date(+when + 5 * 3600000).toISOString().slice(0, 10);

// 2026-02-30 會被 Date.parse 進位成 3 月，所以轉回文字核對。
const isDay = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString().startsWith(v);

// 引擎會讀的養成欄位。只抄這些鍵，匯入檔夾帶的名稱、玩家 ID 或取得時間才不會跟著進紀錄。
const CARD_KEYS = ['owned', 'level', 'awake', 'rank', 'liveSkillLevel', 'gekisouSkillLevel'];
const SNAP_KEYS = ['owned', 'level', 'rank'];
const LEVEL_MAPS = ['bandItemLevels', 'characterRanks'];
const isValue = v => Number.isFinite(v) || typeof v === 'boolean';
// 手改的匯入檔可能把等級寫成 "50"。引擎會當數字用，這裡也轉成數字，不能略過而變成預設的滿等。
const value = v => typeof v === 'string' && v.trim() ? Number(v) : v;
const pickValues = (source, keys) => Object.fromEntries(keys.map(k => [k, value(source?.[k])]).filter(([, v]) => isValue(v)));

// 只帶這支隊伍的五張卡與五張快照。有沒有這筆資料會影響預設等級與「缺技能等級」的提醒，
// 所以沒填的欄位不補預設值。角色等級合計、樂團道具與 T.G.W 影響全隊，整份帳號加成都要帶。
export function teamState(state, team) {
  const pick = (all, ids, keys) => Object.fromEntries(ids.filter(id => id != null && isObj(all?.[id])).map(id => [id, pickValues(all[id], keys)]));
  const levels = map => pickValues(map, Object.keys(map ?? {}).filter(id => /^\d+$/.test(id)));
  const { account, defaults } = state ?? {};
  return {
    version: 1,
    cards: pick(state?.cards, team.slots.map(s => s.cardId), CARD_KEYS),
    snaps: pick(state?.snaps, team.slots.map(s => s.snapId), SNAP_KEYS),
    account: { ...Object.fromEntries(LEVEL_MAPS.map(k => [k, levels(account?.[k])])), ...pickValues(account, ['tgwCardRank']) },
    defaults: pickValues(defaults, ['cardsOwned', 'snapsOwned']),
  };
}

export const emptyActual = () => ({
  totalScore: null, gekisouBonus: null,
  judgements: Object.fromEntries(JUDGEMENTS.map(k => [k, null])), maxCombo: null,
  sections: [0, 1, 2].map(() => ({ rank: null, myPoints: null, bestPoints: null })),
});

// row 是畫面上那支隊伍的 { team, power, score }。
export const predictionOf = ({ power, score }) => ({
  power, total: score.total, play: score.play, bonus: score.bonus,
  sectionScores: [...score.sectionScores], sectionBonuses: [...score.sectionBonuses],
  points: [...score.points], rankPercents: [...score.rankPercents],
  warnings: [...score.warnings, ...score.unsupported],
});

/**
 * context：{ songId, difficulty, bandId, musicType, source, row, settings: { perfectRate, lifeAtActivation, justRate }, now }
 * 三區挑戰與假設名次取自 row.score，手動調整或挑戰優先的隊伍都以畫面顯示的那一排為準。
 */
export function buildRecord(idx, state, { songId, difficulty, bandId, musicType, source, row, settings, now = Date.now() }) {
  const song = idx.songs.get(songId), { team, score } = row;
  const table = idx.scoring.gekisouRankBonus[missionPattern(score.missions)];
  if (!song?.charts[difficulty] || !table) throw new Error('缺少樂曲或三區挑戰資料，無法記錄');
  return {
    format: RECORD_FORMAT, v: RECORD_VERSION, mode: 'arena',
    recordedAt: new Date(now).toISOString(), playedOn: gameDay(now),
    data: { rawVersion: idx.game.meta.rawVersion, builtAt: idx.game.meta.builtAt },
    song: { id: song.id, title: song.title, difficulty, notes: song.charts[difficulty].notes },
    // 名次倍率表跟著紀錄走：之後換了名次或主資料，仍能用當時的倍率重算 BONUS。
    stage: { bandId, musicType, missions: [...score.missions], source, rankTable: table.map(r => [...r]) },
    team: { leaderSlot: team.leaderSlot, slots: team.slots.map(s => ({ cardId: s.cardId, snapId: s.snapId ?? null })) },
    state: teamState(state, team),
    accountFingerprint: stateFingerprint(state),
    settings: { perfectRate: settings.perfectRate, lifeAtActivation: settings.lifeAtActivation, justRate: settings.justRate,
      ranksAssumed: [...score.ranks] },
    predicted: predictionOf(row),
    actual: emptyActual(),
  };
}

// 不查排程也不看現在時間：舞台屬性與三區挑戰都用紀錄裡的，舊紀錄才不會被今天的排程改掉。
export function replayRecord(idx, record, pc, ranks = record.settings.ranksAssumed) {
  const source = idx.songs.get(record.song.id);
  if (!source) throw new Error('目前的資料沒有樂曲 ' + record.song.id);
  if (pc.musicId !== source.id) throw new Error('樂曲與譜面不符');
  for (const { cardId, snapId } of record.team.slots) {
    if (!idx.cards.has(cardId)) throw new Error('目前的資料沒有卡片 ' + cardId);
    if (snapId != null && !idx.snaps.has(snapId)) throw new Error('目前的資料沒有快照 ' + snapId);
  }
  const { missions, musicType } = record.stage;
  const { perfectRate, lifeAtActivation, justRate } = record.settings;
  const power = computeTeamPower(idx, record.state, record.team, { ...source, musicType, gekisouMissions: missions });
  const score = estimateGekisouScore(idx, record.state, record.team, pc, power, { missions, ranks, perfectRate, lifeAtActivation, justRate });
  return { team: record.team, power: power.total, score };
}

// ---- 格式檢查 ----
/** 接受 JSON 文字或物件。格式或版本不對就丟錯，多出來的欄位照樣保留。 */
export function parseRecord(input) {
  let r = input;
  if (typeof input === 'string') {
    try { r = JSON.parse(input.replace(/^\uFEFF/, '')); } catch { throw new Error('不是有效的 JSON'); }
  }
  const need = (ok, what) => { if (!ok) throw new Error('實打紀錄格式錯誤：' + what); };
  const num = Number.isFinite, blank = v => v === null || num(v);
  const triple = (v, test) => Array.isArray(v) && v.length === 3 && v.every(test);
  need(isObj(r) && r.format === RECORD_FORMAT, '不是 ' + RECORD_FORMAT + ' 檔');
  need(r.v === RECORD_VERSION, '不支援的版本 ' + r.v);
  need(r.mode === 'arena', '不支援的模式 ' + r.mode);
  need(typeof r.recordedAt === 'string' && num(Date.parse(r.recordedAt)), 'recordedAt');
  need(isDay(r.playedOn), 'playedOn 應為 YYYY-MM-DD');
  need(r.seq === undefined || (isInt(r.seq) && r.seq > 0), 'seq');
  need(isObj(r.data) && typeof r.data.rawVersion === 'string', 'data.rawVersion');
  need(isObj(r.song) && isInt(r.song.id) && typeof r.song.title === 'string' && typeof r.song.difficulty === 'string' &&
    isInt(r.song.notes) && r.song.notes > 0, 'song');
  need(isObj(r.stage) && isInt(r.stage.bandId) && isInt(r.stage.musicType) && SOURCES.includes(r.stage.source) &&
    triple(r.stage.missions, m => [1, 2, 3].includes(m)), 'stage');
  need(triple(r.stage.rankTable, row => Array.isArray(row) && row.length === 5 && row.every(num)), 'stage.rankTable');
  need(isObj(r.team) && isInt(r.team.leaderSlot) && r.team.leaderSlot >= 0 && r.team.leaderSlot < 5 &&
    Array.isArray(r.team.slots) && r.team.slots.length === 5 &&
    r.team.slots.every(s => isObj(s) && isInt(s.cardId) && (s.snapId == null || isInt(s.snapId))), 'team');
  need(new Set(r.team.slots.map(s => s.cardId)).size === 5, 'team 有重複的卡片');
  need(isObj(r.state) && ['cards', 'snaps', 'account', 'defaults'].every(k => isObj(r.state[k])), 'state');
  // 等級不是數字時引擎只會丟出看不懂的錯誤，在這裡指出是哪一格。
  const values = (row, keys, at) => {
    need(isObj(row), at);
    for (const k of keys) need(row[k] === undefined || isValue(row[k]), at + '.' + k + ' 應為數字');
  };
  for (const [group, keys] of [['cards', CARD_KEYS], ['snaps', SNAP_KEYS]]) {
    for (const [id, row] of Object.entries(r.state[group])) values(row, keys, 'state.' + group + '.' + id);
  }
  values(r.state.account, ['tgwCardRank'], 'state.account');
  for (const k of LEVEL_MAPS) {
    const map = r.state.account[k];
    if (map !== undefined) values(map, Object.keys(map ?? {}), 'state.account.' + k);
  }
  need(typeof r.accountFingerprint === 'string', 'accountFingerprint');
  need(isObj(r.settings) && ['perfectRate', 'lifeAtActivation', 'justRate'].every(k => num(r.settings[k])) &&
    triple(r.settings.ranksAssumed, validRank), 'settings');
  const p = r.predicted;
  need(isObj(p) && ['power', 'total', 'play', 'bonus'].every(k => num(p[k])) &&
    ['sectionScores', 'points', 'rankPercents'].every(k => triple(p[k], num)) &&
    (p.sectionBonuses === undefined || triple(p.sectionBonuses, num)) &&
    Array.isArray(p.warnings) && p.warnings.every(w => typeof w === 'string'), 'predicted');
  const a = r.actual;
  need(isObj(a) && blank(a.totalScore) && blank(a.gekisouBonus) && blank(a.maxCombo) &&
    isObj(a.judgements) && JUDGEMENTS.every(k => blank(a.judgements[k])) &&
    triple(a.sections, s => isObj(s) && blank(s.rank) && blank(s.myPoints) && blank(s.bestPoints)), 'actual');
  need(a.rows === undefined || (Array.isArray(a.rows) && a.rows.length === 5 &&
    a.rows.every(x => isObj(x) && blank(x.cardScore) && blank(x.snapScore)) &&
    [0, 1, 2, 3, 4].every(slot => a.rows.some(x => x.slot === slot))), 'actual.rows');
  need(a.skillOrder === undefined || (Array.isArray(a.skillOrder) && a.skillOrder.every(num)), 'actual.skillOrder');
  need(a.notes === undefined || typeof a.notes === 'string', 'actual.notes');
  return r;
}

export const serializeRecord = record => JSON.stringify(parseRecord(record), null, 2) + '\n';

// 同一天同一首歌可能打好幾場，seq 在存進清單時編號，重新下載仍是同一個檔名。
export const recordFileName = r => 'arena-' + r.playedOn + '-' + r.song.id + '-' + (r.seq ?? 1) + '.json';

export const recordLabel = r => r.playedOn + '　' + r.song.title + ' ・ ' + r.song.difficulty.toUpperCase() +
  ' ・ ' + [...new Set(r.stage.missions)].map(m => MISSION_NAMES[m]).join('／') +
  '　實際 ' + (r.actual.totalScore == null ? '—' : fmt(r.actual.totalScore)) + ' ／ 預估 ' + fmt(r.predicted.total);

// ---- 實打成績的檢查 ----
/** 回傳 [{ level: 'error' | 'warn', text }]。error 會擋下存檔，warn 只提醒。 */
export function validateActual(record) {
  const a = record.actual, { notes } = record.song, out = [], missing = [], skipped = [];
  const error = text => out.push({ level: 'error', text }), warn = text => out.push({ level: 'warn', text });
  // 有填就必須是 0 以上的整數。回傳這一格能不能拿來做後面的核對，沒填的記到 list。
  const check = (value, label, list) => {
    if (value == null) { list?.push(label); return false; }
    if (!count(value)) { error(label + '應為 0 以上的整數'); return false; }
    return true;
  };
  if (!isDay(record.playedOn)) error('遊玩日期應為 YYYY-MM-DD');
  const total = check(a.totalScore, '總分', missing), bonus = check(a.gekisouBonus, '激奏 BONUS', missing);
  if (total && bonus && a.gekisouBonus > a.totalScore) error('激奏 BONUS 不會比總分高，請確認兩格沒有填反');
  const judged = JUDGEMENTS.map(k => check(a.judgements[k], k.toUpperCase()));
  const filled = JUDGEMENTS.filter(k => a.judgements[k] != null).length;
  if (judged.every(Boolean)) {
    const sum = JUDGEMENTS.reduce((s, k) => s + a.judgements[k], 0);
    if (sum !== notes) warn('五項判定合計 ' + fmt(sum) + '，這張譜面有 ' + fmt(notes) + ' 個判定，請再核對');
    if (a.judgements.bad + a.judgements.miss > 0) warn('有 BAD／MISS。模型假設全連，這場的分數會低於預估');
  } else if (filled < 5) skipped.push(filled ? '部分判定數' : '判定數');
  if (check(a.maxCombo, '最大 COMBO') && a.maxCombo > notes) error('最大 COMBO 不會超過譜面的 ' + fmt(notes) + ' 個判定');
  a.sections.forEach((s, i) => {
    const zone = '第 ' + (i + 1) + ' 區';
    if (s.rank == null) missing.push(zone + '名次');
    else if (!validRank(s.rank)) error(zone + '名次應為 1～5');
    const mine = check(s.myPoints, zone + '我的成績', skipped), best = check(s.bestPoints, zone + ' BEST PERFORMER', skipped);
    if (!mine || !best || !validRank(s.rank)) return;
    if (s.myPoints > s.bestPoints) warn(zone + '我的成績高於 BEST PERFORMER，請確認兩格沒有填反');
    else if (s.rank === 1 && s.myPoints < s.bestPoints) warn(zone + '填第 1 名，成績卻低於 BEST PERFORMER，請再核對');
  });
  if (a.rows) {
    const values = a.rows.flatMap(x => [x.cardScore, x.snapScore]);
    if (values.some(v => v != null && !count(v))) error('演出紀錄的分數應為 0 以上的整數');
    else if (values.some(v => v == null)) skipped.push('部分演出紀錄');
    else if (total && bonus) {
      const sum = values.reduce((s, v) => s + v, 0), play = a.totalScore - a.gekisouBonus;
      const [low, high] = ROWS_GAP.map(x => x * record.song.notes);
      if (play - sum < low || play - sum > high) warn('演出紀錄十格合計 ' + fmt(sum) + '，通常比總分 − BONUS 的 ' + fmt(play) + ' 少 ' + fmt(low) + '～' + fmt(high) +
        '，現在' + (sum > play ? '多 ' : '少 ') + fmt(Math.abs(sum - play)) + '，請檢查有沒有抄錯');
    }
  }
  if (a.skillOrder && (a.skillOrder.length !== 5 || [0, 1, 2, 3, 4].some(slot => !a.skillOrder.includes(slot)))) {
    error('技能發動順序請填五個不重複的格子編號（1～5）');
  }
  if ((a.notes ?? '').length > 200) error('備註請控制在 200 字內');
  // 沒填的欄位各併成一行，表單剛打開時不會被十幾條訊息淹沒。
  if (missing.length) out.unshift({ level: 'error', text: '還沒填：' + missing.join('、') });
  if (skipped.length) warn('未填：' + skipped.join('、') + '。可以先存，但這幾項無法拿來驗證');
  return out;
}

// ---- 模型與實際的比較 ----
const ratio = (actual, model) => Number.isFinite(actual) && Number.isFinite(model) && model > 0 ? actual / model : null;
const pair = (model, actual) => ({ model, actual: actual ?? null, ratio: ratio(actual, model) });

/**
 * 實際 ÷ 模型。predicted／ranks 預設是紀錄當時的預估與假設名次，回放工具改傳目前引擎依實際名次重算的結果。
 * 名次沒猜中時 BONUS 會差一截，那不是模型誤差：bonusAtRanks 用實際名次的倍率重算各區 BONUS。
 */
export function compareRecord(record, { predicted = record.predicted, ranks = record.settings.ranksAssumed } = {}) {
  const a = record.actual, j = a.judgements, table = record.stage.rankTable;
  const entered = a.sections.map(s => s.rank);
  const ranked = entered.every(validRank);
  // 引擎用未取整的區間分算 BONUS。名次相同的區直接沿用原值，其餘才用紀錄裡取整後的區間分重算。
  const sectionBonus = (rank, i) => rank === ranks[i] && predicted.sectionBonuses ? predicted.sectionBonuses[i]
    : Math.floor(predicted.sectionScores[i] * table[i][rank - 1] / 100);
  const bonusAtRanks = ranked ? entered.reduce((sum, rank, i) => sum + sectionBonus(rank, i), 0) : null;
  const play = Number.isFinite(a.totalScore) && Number.isFinite(a.gekisouBonus) ? a.totalScore - a.gekisouBonus : null;
  const hits = j.perfect + j.great + j.good;
  return {
    ranksAssumed: [...ranks], ranks: ranked ? entered : null,
    total: pair(predicted.total, a.totalScore),
    play: pair(predicted.play, play),
    bonus: pair(predicted.bonus, a.gekisouBonus),
    totalAtRanks: ranked ? pair(predicted.play + bonusAtRanks, a.totalScore) : null,
    bonusAtRanks: ranked ? pair(bonusAtRanks, a.gekisouBonus) : null,
    sections: a.sections.map((s, i) => ({ mission: record.stage.missions[i], rankAssumed: ranks[i], rank: s.rank ?? null,
      points: pair(predicted.points[i], s.myPoints), bestPoints: s.bestPoints ?? null })),
    // 和「輸入實際判定數」同一個定義：沒斷連擊的判定裡 PERFECT 佔多少。
    perfectRate: { model: record.settings.perfectRate, actual: JUDGEMENTS.every(k => count(j[k])) && hits > 0 ? j.perfect / hits : null },
  };
}

export function verdict(r) {
  if (r == null) return { level: 'none', text: '缺資料' };
  const d = Math.abs(r - 1), text = (d * 100).toFixed(1) + '%';
  if (d <= CLOSE) return { level: 'ok', text: '相符（差 ' + text + '）' };
  return { level: d <= NEAR ? 'near' : 'off', text: (d <= NEAR ? '略有差距，' : '') + '實際比模型' + (r > 1 ? '高 ' : '低 ') + text };
}

/** 給畫面與回放工具共用的比較文字：[{ label, text, level }]。 */
export function comparisonLines(cmp) {
  const line = (label, p) => {
    const v = verdict(p.ratio);
    return { label, level: v.level, text: p.actual == null ? '模型 ' + fmt(p.model) + '，尚未填實際值'
      : '實際 ' + fmt(p.actual) + ' ÷ 模型 ' + fmt(p.model) + (p.ratio == null ? '' : ' ＝ ' + p.ratio.toFixed(3) + '　' + v.text) };
  };
  const moved = cmp.ranks?.some((rank, i) => rank !== cmp.ranksAssumed[i]);
  const names = ranks => ranks.join('・') + ' 名';
  const out = [moved ? line('總分（BONUS 依實際名次重算）', cmp.totalAtRanks) : line('總分', cmp.total), line('演出分（總分 − BONUS）', cmp.play)];
  if (moved) {
    out.push(line('激奏 BONUS（實際名次 ' + names(cmp.ranks) + '）', cmp.bonusAtRanks));
    out.push({ ...line('激奏 BONUS（假設名次 ' + names(cmp.ranksAssumed) + '）', cmp.bonus), level: 'none' });
  } else out.push(line('激奏 BONUS', cmp.bonus));
  cmp.sections.forEach((s, i) => {
    const row = line('第 ' + (i + 1) + ' 區 ' + POINT_NAMES[s.mission], s.points);
    // JUST 看手感、LUCK 看抽選，單區差很多是常態，只列差距不評分。COMBO 計數是固定的，照常評。
    if (s.mission !== 1 && s.points.ratio != null) {
      const p = s.points, d = ((p.ratio - 1) * 100).toFixed(1);
      row.level = 'none';
      row.text = '實際 ' + fmt(p.actual) + ' ÷ 模型 ' + fmt(p.model) + ' ＝ ' + p.ratio.toFixed(3) + '　差 ' + (p.ratio > 1 ? '+' : '') + d + '%（單場起伏大，僅供參考）';
    }
    const rank = s.rank == null ? '' : '　第 ' + s.rank + ' 名' + (s.rank === s.rankAssumed ? '' : '（假設第 ' + s.rankAssumed + ' 名）');
    out.push({ ...row, text: row.text + rank + (s.bestPoints == null ? '' : '　BEST PERFORMER ' + fmt(s.bestPoints)) });
  });
  const pr = cmp.perfectRate, pct = v => (v * 100).toFixed(1) + '%';
  out.push({ label: 'PERFECT 率', level: pr.actual == null ? 'none' : Math.abs(pr.actual - pr.model) <= 0.005 ? 'ok' : 'near',
    text: pr.actual == null ? '設定 ' + pct(pr.model) + '，未填判定數' : '判定數換算 ' + pct(pr.actual) + '，設定 ' + pct(pr.model) });
  return out;
}

// ---- 表單 ----
/** 對話框上方的唯讀資訊，回放工具也印同一份。回傳文字列。 */
export function recordFacts(idx, record) {
  const { song, stage, team, predicted: p, settings } = record;
  const level = idx.songs.get(song.id)?.charts[song.difficulty]?.displayLevel;
  const type = stage.musicType === 99 ? '無屬性' : idx.types.get(stage.musicType)?.name ?? '屬性 ' + stage.musicType;
  return {
    title: song.title + ' ・ ' + song.difficulty.toUpperCase() + (level == null ? '' : ' Lv.' + level),
    stage: (idx.bands.get(stage.bandId)?.name ?? '樂團 ' + stage.bandId) + ' ・ ' + type + ' ・ ' +
      stage.missions.map(m => MISSION_NAMES[m]).join(' → ') + '（' + SOURCE_TEXT[stage.source] + '）',
    members: team.slots.map(({ cardId, snapId }, i) => {
      const card = idx.cards.get(cardId), snap = snapId == null ? null : idx.snaps.get(snapId);
      return (i + 1) + (i === team.leaderSlot ? ' 隊長' : '') + '　' + (card ? cardLabel(idx, card) : '卡片 ' + cardId) +
        ' ／ ' + (snapId == null ? '無快照' : snap?.title ?? '快照 ' + snapId);
    }),
    predicted: ['預估總分 ' + fmt(p.total) + ' ＝ 演出 ' + fmt(p.play) + ' ＋ 激奏 BONUS ' + fmt(p.bonus) + '　綜合力 ' + fmt(p.power),
      ...stage.missions.map((m, i) => '第 ' + (i + 1) + ' 區 ' + POINT_NAMES[m] + ' ' + fmt(p.points[i]) + '　區間分 ' + fmt(p.sectionScores[i]) +
        ' × ' + p.rankPercents[i] + '%（假設第 ' + settings.ranksAssumed[i] + ' 名）')],
  };
}

/** 表單欄位，畫面照這份產生輸入框。id 就是 applyInputs 的鍵，沒寫 type 的都是整數。 */
export function actualFields(idx, record) {
  const { notes } = record.song;
  // 演出紀錄的列不一定照站位排，欄位標上角色名稱方便對照。
  const who = cardId => (idx.characters.get(idx.cards.get(cardId)?.characterId)?.name ?? '').replace(/^.*\/\s*/, '');
  return [
    { legend: '結算畫面', fields: [
      { id: 'totalScore', label: '總分（含激奏 BONUS）', required: true },
      { id: 'gekisouBonus', label: '激奏 BONUS', required: true },
      { id: 'playedOn', label: '遊玩日期（03:00 換日）', type: 'date', value: record.playedOn, required: true }] },
    { legend: '判定數（譜面共 ' + fmt(notes) + '）', fields: [
      ...JUDGEMENTS.map(k => ({ id: k, label: k.toUpperCase(), max: notes })),
      { id: 'maxCombo', label: '最大 COMBO', max: notes }] },
    ...record.stage.missions.map((m, i) => ({ legend: '第 ' + (i + 1) + ' 區 ' + MISSION_NAMES[m], fields: [
      { id: 'rank' + i, label: '名次（1～5）', min: 1, max: 5, required: true },
      { id: 'myPoints' + i, label: '我的' + POINT_NAMES[m] },
      { id: 'bestPoints' + i, label: 'BEST PERFORMER' }] })),
    { legend: '演出紀錄與技能順序', optional: true, fields: [
      ...record.team.slots.flatMap(({ cardId }, i) => [
        { id: 'cardScore' + i, label: '第 ' + (i + 1) + ' 格 ' + who(cardId) + ' 角色分數' },
        { id: 'snapScore' + i, label: '第 ' + (i + 1) + ' 格 ' + who(cardId) + ' 快照分數' }]),
      { id: 'skillOrder', label: '技能發動順序（格子編號，例 3 1 2 5 4）', type: 'text' },
      { id: 'notes', label: '備註（不要寫其他玩家的名稱或 ID）', type: 'text', maxlength: 200 }] },
  ];
}

/** 把輸入框的字串套回紀錄，空白＝沒填。回傳新的紀錄，不改原本那份。 */
export function applyInputs(record, values) {
  const text = id => String(values[id] ?? '').trim();
  const num = id => text(id) === '' ? null : Number(text(id).replaceAll(',', ''));
  const actual = {
    totalScore: num('totalScore'), gekisouBonus: num('gekisouBonus'),
    judgements: Object.fromEntries(JUDGEMENTS.map(k => [k, num(k)])), maxCombo: num('maxCombo'),
    sections: [0, 1, 2].map(i => ({ rank: num('rank' + i), myPoints: num('myPoints' + i), bestPoints: num('bestPoints' + i) })),
  };
  const rows = record.team.slots.map((_, slot) => ({ slot, cardScore: num('cardScore' + slot), snapScore: num('snapScore' + slot) }));
  if (rows.some(x => x.cardScore != null || x.snapScore != null)) actual.rows = rows;
  // 畫面上的格子從 1 起算，紀錄與引擎的 skillOrder 一樣從 0 起算：skillOrder[k] 是第 k 個發動的格子。
  const order = text('skillOrder').match(/\d/g);
  if (order) actual.skillOrder = order.map(d => d - 1);
  if (text('notes')) actual.notes = text('notes');
  // 清空日期要讓檢查擋下來，不能悄悄存成預設的那天。
  return { ...record, playedOn: values.playedOn == null ? record.playedOn : text('playedOn'), actual };
}

// ---- 瀏覽器清單 ----
// storage 是 localStorage 介面（getItem／setItem）。讀不到、內容壞掉都當成空清單，壞掉的單筆略過。
export function listRecords(storage) {
  try {
    const rows = JSON.parse(storage.getItem(RECORDS_KEY));
    if (!Array.isArray(rows)) return [];
    return rows.flatMap(r => { try { return [parseRecord(r)]; } catch { return []; } })
      .sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt));
  } catch { return []; }
}

function writeRecords(storage, list) {
  try { storage.setItem(RECORDS_KEY, JSON.stringify(list)); return true; } catch { return false; }
}

/** 編上 seq 後放到清單最前面。stored 為 false 表示瀏覽器沒存進去（空間已滿或停用），呼叫端仍應讓使用者下載。 */
export function saveRecord(storage, record) {
  const list = listRecords(storage);
  const same = list.filter(r => r.playedOn === record.playedOn && r.song.id === record.song.id);
  const saved = { ...record, seq: 1 + Math.max(0, ...same.map(r => r.seq ?? 1)) };
  return { record: saved, stored: writeRecords(storage, [saved, ...list].slice(0, RECORDS_CAP)) };
}

export function removeRecord(storage, record) {
  const same = r => r.recordedAt === record.recordedAt && r.song.id === record.song.id && r.seq === record.seq;
  return writeRecords(storage, listRecords(storage).filter(r => !same(r)));
}
