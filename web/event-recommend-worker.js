import { chartData } from './chart-data.js?v=20261230-7';
import { createIndex, prepareChart, eventById } from '../src/engine/index.js?v=20261230-7';
import { buildAutoEntry, buildBalancedEntry, buildEventTableRow, buildEventTrial, buildEventChallenge } from '../src/engine/event-table.js?v=20261230-7';

// 一個 worker 只服務同一份卡庫和活動，跨歌曲共用卡片與快照的綜合力。
let idx, state, event;
const pairCache = { a: new Map() };

async function load(song) {
  return prepareChart(idx, await chartData(song.charts.expert));
}

self.onmessage = async ({ data }) => {
  try {
    if (data.game) {
      idx = createIndex(data.game);
      state = data.state;
      event = eventById(idx, data.eventId);
    }
    if (data.special) {
      const charts = new Map();
      for (const { songId } of [...(event.challengeMusics ?? []), ...(event.trialMusics ?? [])]) {
        const song = idx.songs.get(songId);
        if (song?.charts?.expert?.file && song.charts.expert.available !== false && !charts.has(songId))
          charts.set(songId, await load(song));
      }
      const get = id => charts.get(id);
      self.postMessage({ special: true, challenge: buildEventChallenge(idx, state, event, get),
        trial: buildEventTrial(idx, state, event, get) });
      return;
    }
    const song = idx.songs.get(data.id);
    if (data.norm) {
      const entry = buildAutoEntry(idx, state, song, await load(song), event, data, pairCache);
      self.postMessage({ id: song.id, entry });
      return;
    }
    if (data.minPoint != null) {
      const entry = buildBalancedEntry(idx, state, song, await load(song), event, data.minPoint, data.pointTeam, pairCache);
      if (!entry?.proven || entry.valuePoint + 1e-9 < data.minPoint) throw Error('未找到符合 pt 門檻的隊伍。');
      self.postMessage({ id: song.id, entry });
      return;
    }
    const row = buildEventTableRow(idx, state, song, await load(song), event, {
      pairCache, skipMix: true,
    });
    if (!row.point?.team || !row.item?.team) throw Error('找不到可用的活動隊伍。');
    self.postMessage({ row });
  } catch (err) {
    self.postMessage({ error: err.message || '無法產生活動推薦。' });
  }
};
