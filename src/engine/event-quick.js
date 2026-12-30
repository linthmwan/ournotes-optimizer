// 網頁快速推薦。先用不同的加成權重產生候選，再以該曲 120 種技能順序的實際報酬選隊。
// 權重只影響候選搜尋，報酬與自選歌曲共用 evaluateEventTeam。此搜尋不證明全域最佳。
import { makePairTable, makePowerModel, LEADER_SLOT } from './optimize.js?v=20261230-7';
import { ownedCardIds, ownedSnapIds } from './state.js?v=20261230-7';
import { cardEventBonus, snapEventBonus } from './event.js?v=20261230-7';
import { evaluateEventTeam, objectiveValue } from './event-optimize.js?v=20261230-7';

export function quickEventSearch(idx, state, event) {
  const cards = ownedCardIds(idx, state), snaps = ownedSnapIds(idx, state);
  const character = id => idx.cards.get(id).characterId;
  if (new Set(cards.map(character)).size < 5) throw Error('持有的角色不足五人，請確認卡庫。');
  const pt = new Map(cards.map(id => [id, cardEventBonus(idx,state,event,id).value / 10000]));
  const item = new Map(snaps.map(id => [id, snapEventBonus(idx,state,event,id).value / 10000]));
  const shared = { a: new Map(), sig: new Map() };
  const models = new Map();

  return function search(song, pc) {
    const band = song.bandIds.join(',');
    if (!models.has(band)) models.set(band, makePowerModel(idx, state, song, cards));
    const model = models.get(band);
    const pairs = makePairTable(idx, state, pc, {}, cards, snaps, shared);
    // 分數與 P × Q 成正比。以高分隊的 P/Q 把技能權重換算到綜合力尺度。
    const top5 = f => cards.map(f).sort((a,b) => b-a).slice(0,5).reduce((a,b) => a+b,0);
    const power = top5(id => model.upperMemberPower(id,id) + pairs.get(id).amax);
    const ratio = power / (pc.prefix[pc.n] + top5(id => pairs.get(id).q0 + pairs.get(id).qmax));
    const leaders = cards.map(leader => ({
      leader, members: cards.map(id => ({id, ch: character(id), base: model.upperMemberPower(id,leader) + pairs.get(id).q0 * ratio})),
    }));
    const teams = new Map();
    // 逐步提高獎章和 pt 的比重，涵蓋衝評價、衝加成及兩者之間的隊伍。
    for (const sw of [0, .025, .05, .08, .12, .2, .4, 1]) {
      for (const row of pairs.values()) {
        for (const x of row.list) x.weight = x.a + ratio * x.q + sw * power * item.get(x.sid);
        row.list.sort((a,b) => b.weight-a.weight);
      }
      for (const cw of [0, .04, .08, .12, .18, .25, .4, .8, 2]) {
        const candidates = [];
        for (const {leader,members} of leaders) {
          for (const m of members) m.weight = m.base + (pairs.get(m.id).list[0]?.weight ?? 0) + cw * power * pt.get(m.id);
          members.sort((a,b) => b.weight-a.weight);
          const seen = new Set([character(leader)]), ids = [leader];
          for (const m of members) {
            if (seen.has(m.ch)) continue;
            seen.add(m.ch);
            ids.push(m.id);
            if (ids.length === 5) break;
          }
          const used = new Set();
          let value = model.teamPower(leader, ids);
          const slots = ids.map(cardId => {
            const row = pairs.get(cardId);
            const snap = row.list.find(x => !used.has(x.sid));
            if (snap) used.add(snap.sid);
            value += row.q0 * ratio + (snap?.weight ?? 0) + cw * power * pt.get(cardId);
            return {cardId, snapId: snap?.sid ?? null};
          });
          [slots[0],slots[LEADER_SLOT]] = [slots[LEADER_SLOT],slots[0]];
          candidates.push({value,slots});
        }
        for (const {slots} of candidates.sort((a,b) => b.value-a.value).slice(0,3)) {
          teams.set(JSON.stringify(slots), {leaderSlot: LEADER_SLOT,slots});
        }
      }
    }
    const results = Array.from(teams.values(), team => ({
      team, ev: evaluateEventTeam(idx,state,team,song,pc,event),
    }));
    const norm = {};
    function best(goal) {
      const value = r => objectiveValue(r.ev,goal,0.5,norm);
      const winner = results.reduce((a,b) => value(b)>value(a) || (value(b)===value(a) && b.ev.score.total>a.ev.score.total) ? b : a);
      const {team,ev} = winner;
      norm[goal] = value(winner);
      return {team, proven:false, value:norm[goal], power:ev.power.total, mean:ev.score.total,
        bonus:{point:ev.bonus.point,item:ev.bonus.item}, ranks:ev.rankProbs.map(x=>[x.rank,x.p]),
        valuePoint:ev.value.point, valueItem:ev.value.item};
    }
    return {id:song.id,title:song.title,bandIds:song.bandIds,level:song.charts.expert.displayLevel,
      thresholds:song.scoreRanks,point:best('point'),item:best('item'),mix:best('mix')};
  };
}
