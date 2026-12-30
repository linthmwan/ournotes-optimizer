// 活動最佳化（src/engine/event-optimize.js）與活動模式的資料邏輯（web/event-model.js）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../src/engine/index.js';
import { searchEventFrontier, eventPolicy, customEventChoice } from '../src/engine/event-frontier.js';
import * as EM from '../web/event-model.js';
import { buildAccountState } from '../tools/account-state.mjs';
import { findCard, findSnap } from '../tools/validation-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const game = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/game.json'), 'utf8'));
const idx = E.createIndex(game);
const { state } = buildAccountState(game, ROOT, { asOf: '2026-11-30', tgwCardRank: 15 });
const v = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation/2026-11-30-event.json'), 'utf8'));
const event = E.eventById(idx, 7);
const chartOf = (id) => E.prepareChart(idx, JSON.parse(fs.readFileSync(path.join(ROOT, `web/data/charts/${id}/expert.json`), 'utf8')));
const t = v.teams['活動隊（play-1～3）'];
const userTeam = { leaderSlot: t.leaderSlot - 1, slots: t.slots.map((s) => ({ cardId: findCard(game, s.card.character, s.card.title).id, snapId: findSnap(game, s.snap.title).id })) };
const KISHI = 100069; // 起死開戦
const song = idx.songs.get(KISHI);
const pc = chartOf(KISHI);

test('120 種順序的分數（5 次引擎計算組出）＝ estimateScore(orderRange) 逐一相等', () => {
  const power = E.computeTeamPower(idx, state, userTeam, song);
  const os = E.teamOrderScores(idx, state, userTeam, pc, power, {});
  const ref = E.estimateScore(idx, state, userTeam, pc, power, { orderRange: true });
  assert.deepEqual(os.sorted, ref.range.scores);
  assert.equal(os.average, ref.total);
});

test('使用者的活動隊在〈起死開戦〉：引擎評價 A（120/120），每場 pt／獎章＝play-1 的 4837／6525（加速 5）', () => {
  const ev = E.evaluateEventTeam(idx, state, userTeam, song, pc, event, { boost: 5 });
  assert.deepEqual(ev.rankProbs.map((r) => [r.name, r.p]), [['A', 1]]);
  assert.equal(ev.bonus.point, 28700);
  assert.equal(ev.bonus.item, 33500);
  assert.equal(ev.expected.point, 4837);
  assert.equal(ev.expected.item, 6525);
  assert.equal(ev.expected.challengePoint, 150);
  assert.equal(ev.value.point, 50 * 3.87);
});

// 回歸：數字是 2026-11-30 的帳號狀態（當日抄錄，含 T.G.W 16 與反推的 millsage 等級）＋本期活動。帳號或模型變了要重新看。
test('活動編隊〈起死開戦〉pt：證明最佳 246.0（S 100%），比使用者的活動隊 193.5 多 27%', () => {
  const r = E.optimizeEventTeam(idx, state, song, pc, event, { objective: 'point', currentTeam: userTeam });
  assert.equal(r.proven, true);
  assert.equal(r.value.toFixed(1), '246.0');
  assert.equal(r.compare.current.value.toFixed(1), '193.5');
  assert.ok(r.value >= r.compare.scoreBest.value && r.value >= r.compare.bonusBest.value);
  assert.deepEqual(r.eval.rankProbs.map((x) => [x.name, x.p]), [['S', 1]]);
  assert.equal(r.eval.bonus.point, 22800);
});

test('活動編隊〈起死開戦〉獎章：證明最佳 391.5（S 100%＋獎章 335%），使用者的活動隊 261.0', () => {
  const r = E.optimizeEventTeam(idx, state, song, pc, event, { objective: 'item', currentTeam: userTeam });
  assert.equal(r.proven, true);
  assert.equal(r.value.toFixed(1), '391.5');
  assert.equal(r.compare.current.value.toFixed(1), '261.0');
  assert.equal(r.eval.bonus.item, 33500);
});

test('活動編隊〈起死開戦〉兩者各半：證明最佳 0.944（使用者的活動隊 0.727）', { timeout: 120000 }, () => {
  const r = E.optimizeEventTeam(idx, state, song, pc, event, { objective: 'mix', currentTeam: userTeam, maxNodes: 6_000_000 });
  assert.equal(r.proven, true);
  assert.equal(r.value.toFixed(3), '0.944');
  assert.equal(r.compare.current.value.toFixed(3), '0.727');
  assert.equal(r.norm.point.toFixed(1), '246.0');
  assert.equal(r.norm.item.toFixed(1), '391.5');
});

test('分枝定界＝暴力窮舉（6 張卡 × 5 張快照的小問題，pt 與獎章兩種目標）', { timeout: 300000 }, () => {
  const cardIds = [83, 84, 85, 42, 43, 54];
  const snapIds = [86, 87, 88, 41, 51];
  const perms = (a) => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((q) => [x, ...q])));
  const snapPerms = perms(snapIds);
  for (const objective of ['point', 'item']) {
    let best = -Infinity;
    for (let skip = 0; skip < cardIds.length; skip++) {
      const five = cardIds.filter((_, i) => i !== skip);
      if (new Set(five.map((id) => idx.cards.get(id).characterId)).size < 5) continue;
      for (let lead = 0; lead < 5; lead++) {
        const order = [five[lead], ...five.filter((_, i) => i !== lead)];
        for (const sp of snapPerms) {
          const slots = Array(5);
          slots[2] = { cardId: order[0], snapId: sp[0] };
          [0, 1, 3, 4].forEach((s, j) => (slots[s] = { cardId: order[j + 1], snapId: sp[j + 1] }));
          const ev = E.evaluateEventTeam(idx, state, { leaderSlot: 2, slots }, song, pc, event, {});
          best = Math.max(best, objective === 'point' ? ev.value.point : ev.value.item);
        }
      }
    }
    const r = E.optimizeEventTeam(idx, state, song, pc, event, { objective, cardIds, snapIds });
    assert.equal(r.proven, true, objective);
    assert.ok(Math.abs(r.value - best) < 1e-9, `${objective}：搜尋 ${r.value} vs 窮舉 ${best}`);
  }
});

test('鎖定：鎖住使用者活動隊的 5 張卡，推薦隊一定包含它們', () => {
  const locks = userTeam.slots.map((s) => ({ cardId: s.cardId }));
  const r = E.optimizeEventTeam(idx, state, song, pc, event, { objective: 'item', locks });
  const ids = new Set(r.team.slots.map((s) => s.cardId));
  for (const l of locks) assert.ok(ids.has(l.cardId));
  assert.ok(r.value >= 261 - 1e-9); // 至少不比使用者原本的快照差
});

// ---------------- web/event-model.js ----------------
test('活動狀態：期間內、結束後、資料之前', () => {
  const running = EM.eventStatus(idx, E.gameTimeMs('2026/11/30 18:00:00'));
  assert.equal(running.state, 'running');
  assert.equal(running.event.id, 7);
  assert.match(running.text, /11\/29 14:00 ～ 12\/8 13:59/);
  // 結束後：最後一期結束之後的時間，選到的是最後一期（是活動 8 還是更後面的，看資料更新到哪裡）
  const last = game.events.at(-1);
  const ended = EM.eventStatus(idx, E.gameTimeMs(last.endAt) + 86400000);
  assert.equal(ended.state, 'ended');
  assert.equal(ended.event.id, last.id);
  assert.match(ended.text, /已在 .+ 結束/);
  // 活動 7 和 8 之間的空檔（12/8 14:00～12/9 11:00，台灣時間）：還是算活動 7 已結束
  const gap = EM.eventStatus(idx, E.gameTimeMs('2026/12/09 10:00:00'));
  assert.deepEqual([gap.state, gap.event.id], ['ended', 7]);
  assert.match(gap.text, /已在 12\/8 13:59 結束/);
  // 下一期已在資料裡就說出開始時間，不能說還沒有。真的沒有才說沒有。
  assert.equal(gap.next.id, 8);
  assert.match(gap.text, /下一期〈.+〉12\/9 11:00 開始/);
  assert.doesNotMatch(gap.text, /還沒有/);
  assert.equal(ended.next, null);
  assert.match(ended.text, /下一期的資料還沒有/);
  // 最後一天改報小時、分鐘
  const left = ms => EM.eventStatus(idx, E.gameTimeMs(last.endAt) - ms).text;
  assert.match(left(25 * 3600000), /還有約 2 天/);
  assert.match(left(23.5 * 3600000), /還有約 23 小時/);
  assert.match(left(10 * 60000), /還有約 10 分鐘/);
  assert.match(left(1000), /還有不到 1 分鐘/);
  // 暫定資料的活動：狀態文字要說出來
  const prov = game.events.find((e) => e.provisional);
  if (prov) assert.match(EM.eventStatus(idx, E.gameTimeMs(prov.startAt) + 3600000).text, /暫定資料/);
  assert.equal(EM.eventStatus(idx, E.gameTimeMs('2026/01/01 00:00:00')).state, 'none');
});

test('每欄標籤＝遊戲畫面（卡 50/75/32/70/60、快照 50/50/75/90/70）', () => {
  const L = EM.slotLabels(idx, state, userTeam, event);
  assert.deepEqual(L.slots.map((s) => s.point), [50, 75, 32, 70, 60]);
  assert.deepEqual(L.slots.map((s) => s.item), [50, 50, 75, 90, 70]);
  assert.equal(L.point, 287);
  assert.equal(L.item, 335);
  assert.equal(L.slots[2].isLeader, true);
});

test('加速數改變時的每場報酬：A 100% → 0 個 193／261、5 個 4837／6525、10 個 9675／13050', () => {
  const probs = [{ rank: 5, p: 1 }];
  const bonus = { point: 28700, item: 33500 };
  assert.deepEqual(EM.rewardAtBoost(idx, event, probs, bonus, 0), { point: 193, item: 261, challengePoint: 6 });
  assert.deepEqual(EM.rewardAtBoost(idx, event, probs, bonus, 5), { point: 4837, item: 6525, challengePoint: 150 });
  assert.deepEqual(EM.rewardAtBoost(idx, event, probs, bonus, 10), { point: 9675, item: 13050, challengePoint: 300 });
  assert.equal(EM.ranksText([{ rank: 5, name: 'A', p: 0.05 }, { rank: 6, name: 'S', p: 0.95 }]), 'S 95%・A 5%');
});

test('全曲目排行：依目標排序、乘上加速倍率', () => {
  const table = {
    songs: [
      { id: 1, title: 'a', level: 20, point: { value: 200, proven: true, ranks: [[6, 1]] }, item: { value: 300, proven: true, ranks: [[6, 1]] } },
      { id: 2, title: 'b', level: 21, point: { value: 240, proven: true, ranks: [[6, 1]] }, item: { value: 250, proven: false, ranks: [[5, 1]] } },
    ],
  };
  assert.deepEqual(EM.topSongs(table, 'point').map((r) => r.id), [2, 1]);
  assert.deepEqual(EM.topSongs(table, 'item').map((r) => r.id), [1, 2]);
  assert.equal(EM.topSongs(table, 'point', 5)[0].point, 240 * 25);
  assert.equal(EM.topSongs(table, 'item')[1].proven, false);
});

test('pt 損失限制：逐一核對 5 位隊長及 720 種快照配置，含剛好達標的邊界', () => {
  const cardIds = [1,2,3,4,5], snapIds = [1,2,3,4,5,60];
  const song = { ...idx.songs.get(100006), scoreRanks: [[6,0],[7,1427477]] };
  const sample = E.createIndex({ ...game, songs:[song] });
  const chart = chartOf(song.id), full = E.emptyState();
  // 弱快照給較多獎章，製造需要在評價與獎章間取捨的條件。
  const fixture = { ...E.eventById(idx,9), effects:snapIds.map((snapId,i) => ({
    id:i, resource:3, bonusType:1, snapId, values:Array(5).fill([10000,7500,5000,4000,3000,0][i]),
  })) };
  const perms = a => a.length===1 ? [a] : a.flatMap(x => perms(a.filter(y=>x!==y)).map(t=>[x,...t]));
  const values = [];
  for (const snaps of perms(snapIds)) {
    const slots = cardIds.map((cardId,i) => ({cardId,snapId:snaps[i]}));
    for (let leaderSlot=0;leaderSlot<5;leaderSlot++) {
      const ev = E.evaluateEventTeam(sample,full,{leaderSlot,slots},song,chart,fixture);
      values.push({...ev.value,mean:ev.score.total});
    }
  }
  const maxPoint = Math.max(...values.map(v=>v.point));
  const at = floor => Math.max(...values.filter(v=>v.point+1e-9>=floor).map(v=>v.item));
  assert.ok(at(0)>at(maxPoint));
  // 同一批合法隊伍同時核對所有非支配點、兩個端點和每個整數門檻。
  const { frontier } = searchEventFrontier(sample,full,song,chart,fixture,{cardIds,snapIds});
  const units = x => Math.round(x * 1200000);
  const expected = [];
  const triples = values.map(v => [units(v.point),units(v.item),v.mean]);
  for (const t of triples.sort((a,b) => b[0]-a[0] || b[1]-a[1] || b[2]-a[2])) {
    if (!expected.length || t[1] > expected.at(-1)[1]) expected.push(t);
  }
  assert.deepEqual(frontier.map(x => [units(x.valuePoint),units(x.valueItem),x.mean]),expected);
  const policy = eventPolicy(frontier);
  assert.equal(customEventChoice(policy,'point'),frontier[0]);
  assert.equal(customEventChoice(policy,'item'),frontier.at(-1));
  for (let loss = 0; loss <= 100; loss++) {
    const choice = customEventChoice(policy,'mix',loss);
    assert.ok(choice.valuePoint + 1e-9 >= choice.minPoint);
    assert.equal(units(choice.valueItem),units(at(maxPoint*(100-loss)/100)));
  }
  for (const pointLoss of [0,5,6.25,10,100]) {
    const r = E.optimizeEventTeam(sample,full,song,chart,fixture,{objective:'mix',cardIds,snapIds,pointLoss});
    assert.ok(r.proven);
    assert.equal(r.maxPoint,maxPoint);
    assert.equal(r.minPoint,maxPoint*(100-pointLoss)/100);
    assert.ok(r.eval.value.point+1e-9>=r.minPoint);
    assert.ok(Math.abs(r.eval.value.item-at(r.minPoint))<1e-9);
  }
  const none = E.optimizeEventTeam(sample,full,song,chart,fixture,{objective:'item',cardIds,snapIds,minPoint:maxPoint+1});
  assert.equal(none.team,null);
  // 獨立列出 101 個手動設定，核對一次搜尋得到的比例，含全曲基準不同於本曲的情況。
  for (const norm of [undefined, {point:1000,item:at(0)}, {point:100,item:500}]) {
    const point = norm?.point ?? maxPoint, item = norm?.item ?? at(0);
    let best = -Infinity, loss;
    for (let i=0;i<=100;i++) {
      const score = (100-i)/100 + at(point*(100-i)/100)/item;
      if (score > best + 1e-10) { best=score; loss=i; }
    }
    const auto = E.optimizeEventTeam(sample,full,song,chart,fixture,{
      objective:'mix',cardIds,snapIds,pointLoss:'auto',norm,maxNodes:1,
    });
    assert.ok(auto.proven);
    assert.equal(auto.autoLoss,loss);
    if (point>=maxPoint && item>=at(0)) {
      const fast = customEventChoice(eventPolicy(frontier,point,item),'mix','auto');
      assert.equal(fast.autoLoss,loss);
      assert.equal(units(fast.valueItem),units(auto.eval.value.item));
    }
    assert.equal(auto.minPoint,point*(100-loss)/100);
    assert.ok(Math.abs(auto.eval.value.item-at(auto.minPoint))<1e-9);
  }
});
