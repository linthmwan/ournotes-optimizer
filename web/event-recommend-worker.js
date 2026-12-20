import { createIndex, prepareChart, eventById } from '../src/engine/index.js';
import { quickEventSearch } from '../src/engine/event-quick.js?v=20261220-2';
import { buildEventTrial, buildEventChallenge } from '../src/engine/event-table.js';

self.onmessage = async ({data: {game, state, eventId, first}}) => {
  try {
    const idx = createIndex(game);
    const event = eventById(idx,eventId);
    const search = quickEventSearch(idx,state,event);
    const songs = game.songs.filter(s => s.charts?.expert && s.charts.expert.available !== false);
    songs.sort((a,b) => Number(b.id===first)-Number(a.id===first));
    if (!songs.length) throw Error('找不到 EXPERT 譜面。');
    const special = new Set([...(event.challengeMusics ?? []), ...(event.trialMusics ?? [])].map(m=>m.songId));
    const charts = new Map();
    async function load(song) {
      const res = await fetch('data/' + song.charts.expert.file);
      if (!res.ok) throw Error('讀取譜面失敗，請檢查連線。');
      const pc = prepareChart(idx,await res.json());
      if (special.has(song.id)) charts.set(song.id,pc);
      return pc;
    }
    // 先提供目前選曲，再分批讀譜，避免同時發出整份歌單的請求。
    let done = 0;
    while (done < songs.length) {
      const batch = songs.slice(done,done + (done ? 5 : 1));
      const pcs = await Promise.all(batch.map(load));
      const rows = batch.map((s,i) => search(s,pcs[i]));
      done += rows.length;
      self.postMessage({rows,total:songs.length});
    }
    const get = id => charts.get(id);
    const challenge = buildEventChallenge(idx,state,event,get);
    const trial = buildEventTrial(idx,state,event,get);
    self.postMessage({complete:true,challenge,trial});
  } catch (err) {
    self.postMessage({error:err.message || '無法產生活動推薦。'});
  }
};
