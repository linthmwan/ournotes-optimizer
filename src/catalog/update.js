// 只使用不需登入的台港澳服公開目錄。此模組不讀卡庫，也不直接寫檔。
import { HANEOKA, fetchHaneoka, toMasterRows, checkKeptTables } from './haneoka.js?v=20261230-7';
import { convertCatalog, DIFFS } from './convert.js?v=20261230-7';
import { convertChart } from './chart.js?v=20261230-7';
import { gameTimeMs } from '../engine/event.js?v=20261230-7';

const assert = (ok, message) => { if (!ok) throw Error(message); };
const byId = items => new Map(items.map(x => [x.id, x]));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function getJSON(url) {
  for (let i = 0; i < 3; i++) {
    const res = await fetch(url, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(30000) });
    if (res.ok) return res.json();
    if (i === 2 || (res.status !== 429 && res.status < 500)) throw Error('圖鑑或譜面暫時無法讀取（HTTP ' + res.status + '）');
    await sleep(Math.min(30, Number(res.headers.get('Retry-After')) || 3) * 1000);
  }
}

function asset(path) {
  const url = new URL(path, HANEOKA);
  assert(url.origin === new URL(HANEOKA).origin && url.pathname.startsWith('/assets/intl/'), '圖鑑資源路徑異常');
  return url.href;
}

export async function downloadCatalog(base, progress = () => {}) {
  const api = await fetchHaneoka(async (url, what) => {
    progress(what + '…');
    const u = new URL(url);
    u.searchParams.set('server', 'intl');
    const result = await getJSON(u);
    await sleep(400);
    return result;
  });
  return prepareCatalog(base, api, getJSON, progress);
}

function verifyEffects(rows, base, fresh) {
  const fields = new Set(['_id','_eventId','_resourceTypeConstraint','_characterId','_bandId','_cardType','_tagId',
    '_memberCardId','_supportCardId','_eventBonusType', ...[1,2,3,4,5].map(n => '_rank'+n+'EffectValue')]);
  for (const r of rows.MasterEventEffect) {
    assert(Object.keys(r).every(k => fields.has(k)), '活動出現新加成條件，需要先更新計算程式');
  }
  const ids = { cardId: byId(fresh.cards), snapId: byId(fresh.snaps), bandId: byId(base.bands),
    cardType: byId(base.types), characterId: byId(base.characters) };
  const songs = byId(fresh.songs);
  for (const e of fresh.events) {
    assert([1,2].includes(e.type) && gameTimeMs(e.startAt) < gameTimeMs(e.endAt) && e.effects.length, '活動期間或種類異常');
    const rewards = [e.liveItem, e.livePoint];
    if (e.type === 1) rewards.push(e.challengeItem, e.challengePoint);
    for (const rates of rewards) assert([2,3,4,5,6,7].every(i => Number.isSafeInteger(rates[i]) && rates[i] > 0 && (i === 2 || rates[i] >= rates[i-1])), '活動報酬不完整');
    for (const x of e.effects) {
      assert(['2:0','2:2','3:1','3:2'].includes(x.resource + ':' + x.bonusType) &&
        x.values.every(n => Number.isSafeInteger(n) && n >= 0) &&
        Object.entries(ids).every(([key,map]) => !x[key] || map.has(x[key])), '活動加成條件或數值異常');
    }
    const tracks = e.type === 1 ? e.challengeMusics : e.trialMusics;
    assert(tracks.length && tracks.every(m => songs.has(m.songId) && (ids.cardType.has(m.musicType) || m.musicType === 99)), '活動樂曲或屬性不完整');
  }
}

// 新技能可以改變倍率和指定樂團，出現陌生的效果、觸發或累加規則時停止。
function verifySkills(base, fresh) {
  const targets = row => row?.targets?.map(t => [t.kind, Object.keys(t).sort()]);
  const shape = e => JSON.stringify([e.type, targets(e), e.trigger?.type, e.cumulative?.type, targets(e.cumulative),
    ...[e.condition, e.trigger?.condition, e.release].map(list => list?.map(c => [c.type, c.negate, targets(c)]))]);
  const effects = s => Object.values(s.levels).flatMap(l => l.effects);
  for (const [kind, list] of Object.entries(fresh.skills)) {
    const known = new Set(Object.values(base.skills[kind]).flatMap(effects).map(shape));
    for (const s of Object.values(list)) {
      assert([1,2,3,4,5].every(l => s.levels[l]?.effects.length) &&
        effects(s).every(e => known.has(shape(e)) && Number.isFinite(e.value)) &&
        !JSON.stringify(s).includes('"unknown":true'), '技能 ' + kind + ' #' + s.id + ' 有新規則，需要更新計算程式');
    }
  }
  const { curves } = base;
  const chars = byId(base.characters);
  for (const c of fresh.cards) {
    assert(c.statsMax.every(Number.isFinite) && fresh.skills.gekisou[c.gekisouSkillId] && chars.has(c.characterId) && curves.cardLevel[c.levelGroup] && curves.cardRank[c.rankGroup] &&
      curves.cardAwake[c.awakeGroup] && curves.cardLevelLimit[c.rarityCode] && fresh.skills.live[c.liveSkillId] &&
      (!c.leaderSkillId || fresh.skills.leader[c.leaderSkillId]), '團員卡 #' + c.id + ' 缺少養成或技能資料');
  }
  for (const s of fresh.snaps) {
    assert(s.statsMax.every(Number.isFinite) && s.gekisouSkillIds.every(id => fresh.skills.gekisouSnap[id]) &&
      s.characterIds.every(id => chars.has(id)) && curves.snapLevel[s.levelGroup] && curves.snapRank[s.rankGroup] &&
      s.skillIds.every(id => fresh.skills.snap[id]), '快照 #' + s.id + ' 缺少養成或技能資料');
  }
}

export async function prepareCatalog(base, api, readChart, progress = () => {}) {
  const rows = toMasterRows(api);
  const boost = (list, field, key) => list.map(x => ({ [field]: x[key], _eventPointRate: x.eventPointRate, _liveMusicRewardRate: x.rewardRate }));
  assert(!checkKeptTables({
    MasterLiveMusicBoostBonus: boost(base.eventCommon.liveBoost, '_consumedLiveBoostCount', 'count'),
    MasterChallengeMusicBoostBonus: boost(base.eventCommon.challengeBoost, '_consumedChallengePointCount', 'cost'),
  }, api).length, '加速倍率已變更，需要重新核對');
  const bytes = new TextEncoder().encode(JSON.stringify(Object.keys(rows).sort().map(k => [k, rows[k]])));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const digest = Array.from(new Uint8Array(hash, 0, 8), b => b.toString(16).padStart(2,'0')).join('');
  if (base.meta.source.masterDigest === digest) return null;
  const oldSongs = byId(base.songs), oldEvents = byId(base.events);
  const pending = [];
  const fresh = convertCatalog(key => rows[key] ?? [], (c, m, diff) => {
    const old = oldSongs.get(m._id)?.charts[diff];
    if (old?.available && old.notes === c.notes && old.scoreId === c.scoreId) {
      Object.assign(c, { ...old, ...c, available: true });
    } else {
      const d = Object.values(api.songs[m._id].difficulty).find(x => x.scoreId === c.scoreId);
      assert(d?.difficultyName === diff && Number.isSafeInteger(m._id), '歌曲譜面編號異常');
      pending.push({ c, id: m._id, diff, url: asset(d.file) });
    }
  }, base);
  const added = {};
  const art = { ...base.catalogArt }, titles = { ...base.catalogTitles };
  for (const key of ['cards','snaps','songs','events']) {
    const latest = byId(fresh[key]), prior = byId(base[key]);
    assert([...prior.keys()].every(id => latest.has(id)), '公開目錄暫時缺少既有資料，請稍後重試');
    const extra = fresh[key].filter(x => !prior.has(x.id));
    fresh[key] = [...base[key].map(x => latest.get(x.id)), ...extra];
    added[key] = extra.length;
    if (key === 'events') continue;
    for (const { id } of extra) {
      const item = api[key][id];
      const url = key === 'songs' ? item.jacketThumbUrl : item.images?.thumbnail;
      if (url?.startsWith('/assets/intl/')) art[key.slice(0,-1) + '-' + id] = asset(url);
      if (key === 'songs') titles[id] = [item.musicTitle[0], item.musicTitle[2], item.musicTitle[1]];
    }
  }
  for (const e of fresh.events) if (e.type === 2) {
    const old = oldEvents.get(e.id);
    e.trialTotalScoreSteps = old?.trialTotalScoreSteps ?? [];
    if (old && old.trialMusics.length === e.trialMusics.length && old.trialMusics.every(x =>
      e.trialMusics.some(y => x.songId === y.songId && x.musicType === y.musicType))) e.trialMusics = old.trialMusics;
  }
  verifyEffects(rows, base, fresh);
  verifySkills(base, fresh);
  for (const s of fresh.songs) assert(DIFFS.every(d => s.charts[d]?.notes > 0) && s.scoreRanks.length === 6 &&
    s.scoreRanks.every(([rank,n],i) => rank === i+2 && Number.isSafeInteger(n) && (i === 0 || n > s.scoreRanks[i-1][1])), '歌曲資料不完整');
  const charts = [];
  for (const { c, id, diff, url } of pending) {
    progress('核對新譜面 ' + (charts.length + 1) + ' / ' + pending.length);
    const chart = convertChart(await readChart(url), id, diff, c.notes);
    Object.assign(c, { available: true, file: 'charts/' + id + '/' + diff + '.json', chartJudgements: chart.totalJudgements, inline: chart });
    charts.push(chart);
  }
  const skills = {};
  for (const key of Object.keys(fresh.skills)) skills[key] = { ...base.skills[key], ...fresh.skills[key] };
  const now = new Date().toISOString();
  const meta = { ...base.meta, builtAt: now, masterVersion: 'haneoka-' + digest,
    source: { ...base.meta.source, masterFetchedAt: now.slice(0,10), masterDigest: digest } };
  const { cards, snaps, songs, events } = fresh;
  const game = { ...base, cards, snaps, songs, events, skills, meta, catalogArt: art, catalogTitles: titles };
  const message = '已更新活動 ' + added.events + ' 期、團員卡 ' + added.cards + ' 張、快照 ' + added.snaps +
    ' 張、歌曲 ' + added.songs + ' 首、譜面 ' + charts.length + ' 張。';
  return { game, message, charts };
}
