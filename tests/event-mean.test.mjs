// 小卡庫全枚舉。只共用計分引擎，不用搜尋器的候選清單、分數上界或支配剪枝。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine/index.js';
import { searchEventFrontier, eventPolicy, customEventChoice } from '../src/engine/event-frontier.js';

const read = file => JSON.parse(readFileSync(new URL('../web/data/' + file, import.meta.url)));
const idx = E.createIndex(read('game.json'));
const D = 120 * 10000;
const asInts = e => [Math.round(e.valuePoint * D), Math.round(e.valueItem * D), e.mean];

// 每個案例各自建立帳號，不讀取預設檔或個人匯出。省略的養成欄位採遊戲資料的最高等級。
const cases = [
  { name:'同加成混團', song:100058, cards:[52,53,72,87,60,68], snaps:[28,51,53,59,89], gear:42 },
  { name:'純團與混團競爭', song:100001, cards:[93,52,53,54,55,60], snaps:[61,97,98,51,53], gear:30, perfectRate:0.96 },
  { name:'新手，快照不足', song:100075, cards:[1,2,3,4,5,6], snaps:[2,8], gear:1, level:12, rank:1, perfectRate:0.83 },
  { name:'同角色多張卡，綁定一組', song:100071, cards:[51,93,52,53,87,72,96], snaps:[51,53,61,89,97,100],
    gear:35, locks:[{cardId:52,snapId:51}], perfectRate:0.91 },
  { name:'不同突破，分開鎖卡及快照', song:100004, cards:[94,56,57,58,59,52], snaps:[28,53,59,61,98,100],
    gear:28, ranks:[5,3,4,5,2,5], locks:[{cardId:94},{snapId:61}], lifeAtActivation:600 },
  { name:'無快照，舊活動', song:100069, cards:[83,84,85,42,43,54], snaps:[], event:7, gear:18, perfectRate:0.73 },
];

function account(cfg) {
  const state = E.emptyState();
  state.defaults = { cardsOwned:false, snapsOwned:false };
  for (const item of idx.game.account.bandItems) state.account.bandItemLevels[item.id] = cfg.gear;
  for (const [list, dest] of [[cfg.cards, state.cards], [cfg.snaps, state.snaps]]) {
    list.forEach((id, i) => {
      const rank = cfg.ranks?.[i] ?? cfg.rank ?? 5;
      dest[id] = { owned:true, level:cfg.level, rank };
      if (dest === state.cards) Object.assign(dest[id], { awake:rank, liveSkillLevel:rank });
    });
  }
  return state;
}

function exhaustive(cfg, state, song, pc, event, opts) {
  const groups = new Map();
  const slots = [], used = new Set(), chars = new Set();
  let count = 0;
  // 同一組非隊長的排列只換顯示位置，120 種順序的集合相同。
  function assign(i) {
    if (i === 5) {
      if (opts.locks.some(l => !slots.some(s => (l.cardId == null || s.cardId === l.cardId) &&
        (l.snapId == null || s.snapId === l.snapId)))) return;
      const bonus = E.teamEventBonus(idx,state,{slots},event);
      for (let leaderSlot = 0; leaderSlot < 5; leaderSlot++) {
        const team = {slots,leaderSlot};
        const power = E.computeTeamPower(idx,state,team,song);
        const os = E.teamOrderScores(idx,state,team,pc,power,opts);
        let p = 0, i = 0;
        for (const score of os.scores) {
          const rank = E.scoreRankOf(idx,song.id,score);
          p += event.livePoint[rank];
          i += event.liveItem[rank];
        }
        p *= 10000 + bonus.point;
        i *= 10000 + bonus.item;
        count++;
        const key = p + '/' + i;
        const old = groups.get(key);
        if (!old || os.average > old[2]) groups.set(key,[p,i,os.average]);
      }
      return;
    }
    for (const snapId of [null,...cfg.snaps]) {
      if (used.has(snapId)) continue;
      if (snapId != null) used.add(snapId);
      slots[i].snapId = snapId;
      assign(i+1);
      used.delete(snapId);
    }
  }
  function choose(start) {
    if (slots.length === 5) { assign(0); return; }
    for (let i = start; i < cfg.cards.length; i++) {
      const cardId = cfg.cards[i], ch = idx.cards.get(cardId).characterId;
      if (chars.has(ch)) continue;
      chars.add(ch);
      slots.push({cardId,snapId:null});
      choose(i+1);
      slots.pop();
      chars.delete(ch);
    }
  }
  choose(0);
  const all = [...groups.values()].sort((a,b)=>b[0]-a[0] || b[1]-a[1]);
  const expected = [];
  for (const t of all) if (!expected.length || t[1] > expected.at(-1)[1]) expected.push(t);
  return { expected, count };
}

for (const cfg of cases) test('同收益最高平均分全枚舉 · ' + cfg.name, t => {
  const state = account(cfg);
  const event = E.eventById(idx,cfg.event ?? 10), song = idx.songs.get(cfg.song);
  const pc = E.prepareChart(idx,read(song.charts.expert.file));
  const opts = {locks:cfg.locks ?? [],perfectRate:cfg.perfectRate ?? 1,lifeAtActivation:cfg.lifeAtActivation ?? 1000};
  const {expected,count} = exhaustive(cfg,state,song,pc,event,opts);
  const {frontier} = searchEventFrontier(idx,state,song,pc,event,opts);
  t.diagnostic([song.title, count + ' 隊', expected.length + ' 組收益', 'pt 隊平均 ' + frontier[0].mean,
    '獎章隊平均 ' + frontier.at(-1).mean, '跨評價 ' + frontier.filter(f=>f.ranks.length>1).length].join(' · '));
  assert.ok(count>0);
  if (cfg.song === 100071) assert.ok(frontier.length > 1 && frontier.some(e => e.ranks.length > 1));
  assert.deepEqual(frontier.map(asInts),expected);
  const policy = eventPolicy(frontier);
  for (let loss=0;loss<=100;loss++) {
    const want = expected.filter(([p])=>p*100 >= expected[0][0]*(100-loss)).at(-1);
    assert.deepEqual(asInts(customEventChoice(policy,'mix',loss)),want);
  }
  for (const e of frontier) {
    assert.ok(e.proven && e.scoreProven);
    const ev = E.evaluateEventTeam(idx,state,e.team,song,pc,event,opts);
    const ref = E.estimateScore(idx,state,e.team,pc,ev.power,{...opts,orderRange:true});
    assert.deepEqual(ev.scores120,ref.range.scores);
    assert.equal(e.mean,ref.total);
  }
});
