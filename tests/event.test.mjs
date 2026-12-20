// 活動 pt／活動道具：用實打抄錄（validation/2026-11-30-event.json）驗證 src/engine/event.js。
// 每欄加成 %、總和、每場活動 pt、道具、挑戰 pt 都要與遊戲完全相等。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../src/engine/index.js';
import { buildAccountState } from '../tools/account-state.mjs';
import { findCard, findSnap } from '../tools/validation-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const game = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/game.json'), 'utf8'));
const idx = E.createIndex(game);
const v = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation/2026-11-30-event.json'), 'utf8'));
const acct = buildAccountState(game, ROOT, { tgwCardRank: 15, asOf: '2026-11-30' });
const state = acct.state;
const event = E.eventAt(idx, E.gameTimeMs('2026/11/30 17:00:00'));
const RANK = { D: 2, C: 3, B: 4, A: 5, S: 6, SS: 7 };

/** 抄錄的隊伍 → 引擎格式；認不出來的格子留 null */
function teamOf(t) {
  return {
    leaderSlot: t.leaderSlot - 1,
    slots: t.slots.map((s) => ({
      cardId: s.card ? findCard(game, s.card.character, s.card.title)?.id ?? 'missing' : null,
      snapId: s.snap ? findSnap(game, s.snap.title)?.id ?? 'missing' : null,
    })),
  };
}

test('依日期選到本期活動〈光，自指縫間灑落。〉（MasterEvent 7）；期間外選最近開始的', () => {
  assert.equal(event.id, 7);
  assert.equal(event.item.id, 3000004);
  assert.equal(E.eventAt(idx, E.gameTimeMs('2026/11/28 12:00:00')).id, 6); // 活動 6 結束、7 還沒開始
  assert.equal(E.eventAt(idx, E.gameTimeMs('2026/10/01 00:00:00')).id, 1);
  assert.equal(E.eventAt(idx, E.gameTimeMs('2026/09/01 00:00:00')), null);
  // 活動 8 起可能是暫定資料（data/provisional）或主資料；這裡只確認前七期都在、而且活動 7 期間內選到的是 7
  assert.deepEqual(game.events.filter((e) => e.id <= 7).map((e) => e.id), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(E.eventAt(idx, E.gameTimeMs('2026/12/08 14:00:00')).id, 7);
});

test('2026-11-30 帳號變動檔：5 張卡、3 張快照都對應到資料，詳情頁數值＝主資料', () => {
  assert.equal(acct.deltaCards.length, 5);
  assert.equal(acct.deltaSnaps.length, 3);
  const diffs = [];
  for (const r of acct.deltaCards) {
    assert.ok(r.card, `${r.character}［${r.title}］`);
    assert.deepEqual(r.problems, []);
    const got = E.cardBaseStats(idx, E.resolveCard(idx, state, r.card.id));
    if (got.join() !== r.stats.join()) diffs.push([r.title, got, r.stats]);
  }
  for (const r of acct.deltaSnaps) {
    assert.ok(r.snap, r.title);
    assert.deepEqual(r.problems, []);
    const got = E.snapPercents(idx, E.resolveSnap(idx, state, r.snap.id));
    if (got.join() !== r.percents.join()) diffs.push([r.title, got, r.percents]);
  }
  assert.deepEqual(diffs, []);
});

for (const [name, t] of Object.entries(v.teams)) {
  test(`活動加成：${name} 的每欄 pt／道具 % 與總和＝遊戲畫面`, () => {
    const team = teamOf(t);
    assert.ok(!JSON.stringify(team).includes('missing'), '抄錄的卡／快照都要找得到');
    const b = E.teamEventBonus(idx, state, team, event);
    t.slots.forEach((s, i) => {
      // label null＝畫面上沒有標籤（0%）；認不出來的格子（card/snap null）引擎當空格，也是 0
      if (s.card || s.pointLabel != null) assert.equal(b.slots[i].point, (s.pointLabel ?? 0) * 100, `第 ${s.slot} 欄 pt`);
      if (s.snap || s.itemLabel != null) assert.equal(b.slots[i].item, (s.itemLabel ?? 0) * 100, `第 ${s.slot} 欄道具`);
    });
    assert.equal(b.point, t.pointTotal * 100);
    assert.equal(b.item, t.itemTotal * 100);
  });
}

for (const p of v.plays) {
  const ev = p.event.point != null ? p.event : { ...p.event, ...p.eventInferred };
  test(`${p.id}〈${p.song.title}〉：評價 ${p.result.rank}、活動 pt ${ev.point}、道具 ${ev.item}、挑戰 pt ${ev.challengePoint}${p.event.point == null ? '（由累計反推）' : ''}`, () => {
    // 評價：分數 → MasterLiveScoreRank 的門檻
    assert.equal(E.scoreRankOf(idx, p.song.id, p.result.score), RANK[p.result.rank]);
    assert.equal(E.scoreRankName(idx, RANK[p.result.rank]), p.result.rank);
    // 判定數＝譜面（判定總數）
    const r = p.result;
    assert.equal(r.perfect + r.great + r.good + r.bad + r.miss, idx.songs.get(p.song.id).charts[p.song.difficulty].notes);
    // 加成用引擎算的（上面已驗證＝畫面）
    const bonus = E.teamEventBonus(idx, state, teamOf(v.teams[p.team]), event);
    assert.equal(bonus.point, p.event.pointBonusShown * 100);
    assert.equal(bonus.item, p.event.itemBonusShown * 100);
    const got = E.liveEventReward(idx, event, { songId: p.song.id, score: r.score, boost: p.boost, bonus });
    assert.equal(got.point, ev.point, '活動 pt');
    assert.equal(got.item, ev.item, '活動道具');
    assert.equal(got.challengePoint, ev.challengePoint, '挑戰 pt');
  });
}

test('累計 pt／持有道具／挑戰 pt 前後場接得上（rec0 → play-1 → rec → play-2 → play-3 → play-4）', () => {
  const order = ['rec0', 'play-1', 'rec', 'play-2', 'play-3', 'play-4'].map((id) => v.plays.find((p) => p.id === id));
  for (let i = 1; i < order.length; i++) {
    const cur = order[i];
    if (cur.event.pointTotalAfter == null) continue; // play-2 沒錄到；play-3 跟 rec 比（含 play-2 反推值）
    const prev = order[i - 1].event.pointTotalAfter != null ? order[i - 1] : order[i - 2];
    const between = order.slice(order.indexOf(prev) + 1, i + 1).map((p) => (p.event.point != null ? p.event : p.eventInferred));
    const sum = (k) => between.reduce((s, e) => s + e[k], 0);
    assert.equal(cur.event.pointTotalAfter - prev.event.pointTotalAfter, sum('point'), `${cur.id} 累計 pt`);
    assert.equal(cur.event.itemHeldAfter - prev.event.itemHeldAfter, sum('item'), `${cur.id} 持有道具`);
    assert.equal(cur.event.challengeHeldAfter - prev.event.challengeHeldAfter, sum('challengePoint'), `${cur.id} 挑戰 pt`);
  }
});

test('捨去在最後：floor(50 × 25 × 3.87) = 4837（先捨去再乘倍率會是 4825）', () => {
  const got = E.liveEventReward(idx, event, { rank: 5, boost: 5, bonus: { point: 28700, item: 33500 } });
  assert.equal(got.point, 4837);
  assert.equal(Math.floor(50 * 3.87) * 25, 4825);
});

test('加速倍率表 10 列＝5n；0 個是 1 倍；挑戰 pt 不吃活動加成', () => {
  assert.deepEqual(game.eventCommon.liveBoost.map((r) => [r.count, r.eventPointRate, r.rewardRate]), Array.from({ length: 10 }, (_, i) => [i + 1, 5 * (i + 1), 5 * (i + 1)]));
  assert.deepEqual(E.liveBoostRate(idx, 0), { eventPointRate: 1, rewardRate: 1 });
  const a = E.liveEventReward(idx, event, { rank: 6, boost: 0, bonus: { point: 0, item: 6400 } });
  const b = E.liveEventReward(idx, event, { rank: 6, boost: 0, bonus: { point: 99900, item: 99900 } });
  assert.equal(a.challengePoint, 8);
  assert.equal(b.challengePoint, 8);
});

test('快照的樂團條件：登場角色有該樂團角色就符合，多人同樂團只算一次', () => {
  const kv = findSnap(game, '事前預約KV'); // 燈、祥子、阿拉蕾、螢、蕾葉（只有螢是 millsage）、紺碧
  const pair = findSnap(game, '分享喜悅'); // 凪＆茉幌（兩人都是 millsage）、紺碧、活動指定快照 88
  assert.equal(E.snapEventBonus(idx, state, event, kv.id).value, 3200 + 1800);
  assert.equal(E.snapEventBonus(idx, state, event, pair.id).value, 2500 + 3200 + 1800);
});

// ---------------- 綜合力與分數（引擎既有計算，對照影片） ----------------
// 綜合力：2026-11-30 的卡／快照＋帳號層級變動（validation/2026-11-30-account-levels.json：T.G.W 16 口述、
// millsage 角色等級與樂團道具由 rec0 的綜合力詳情反推）。五場活動隊（含 Odd Dice）全部＝遊戲。
// 變動檔套用前（只有 T.G.W 15 與 11-28 的等級）差約 22,500，見 docs/event.md。
const BREAKDOWN_NAME = { member: '團員', leader: '隊長技能', snap: '快照', bandItem: '樂團道具', characterRank: '角色等級', typeLink: '屬性連結', musicType: '屬性加成', musicTag: '拿手樂曲', tgw: 'T.G.W CARD加成' };
for (const p of v.plays.filter((x) => x.team !== '綜合（rec）')) {
  test(`綜合力：${p.id}〈${p.song.title}〉引擎＝遊戲 ${p.powerInGame.toLocaleString()}`, () => {
    const r = E.computeTeamPower(idx, state, teamOf(v.teams[p.team]), idx.songs.get(p.song.id));
    assert.deepEqual(r.unsupported, []);
    assert.equal(r.total, p.powerInGame);
  });
}

test('綜合力詳情（rec0〈Odd Dice〉）：九項明細與三項總值全部＝遊戲', () => {
  const b = v.powerBreakdown;
  const r = E.computeTeamPower(idx, state, teamOf(v.teams[b.team]), idx.songs.get(b.song.id));
  for (const [key, name] of Object.entries(BREAKDOWN_NAME)) assert.equal(r.breakdown[key], b.breakdown[name], `明細「${name}」`);
  assert.deepEqual(r.totalByStat, [b.totalByStat.pfm, b.totalByStat.tec, b.totalByStat.vis]);
  assert.equal(r.total, b.total);
});

test('帳號層級變動：T.G.W 16（口述）只解釋約 20,800；不套用變動檔時差約 22,500', () => {
  const before = buildAccountState(game, ROOT, { tgwCardRank: 15, asOf: '2026-11-28' }).state;
  // 11-28 的等級＋11-30 的卡／快照（變動檔只拿卡與快照）
  const cardsSnaps = { ...state, account: before.account };
  const t = teamOf(v.teams['活動隊（play-1～3）']);
  const song = idx.songs.get(100069); // 起死開戦
  const gap = (st) => E.computeTeamPower(idx, st, t, song).total - 919646;
  assert.equal(gap(cardsSnaps), -22598);
  const tgw16 = { ...cardsSnaps, account: { ...before.account, tgwCardRank: 16 } };
  assert.equal(gap(tgw16), -1832); // 剩下的是樂團道具 +3 級與角色等級
  assert.equal(gap(state), 0);
});

// 分數：落在 120 種技能順序的範圍內（全 COMBO 的四場；rec0 有 MISS，另外用斷連擊模型）
for (const p of v.plays.filter((x) => x.team !== '綜合（rec）' && !x.result.bad && !x.result.miss)) {
  const team = teamOf(v.teams[p.team]);
  const song = idx.songs.get(p.song.id);
  const chart = JSON.parse(fs.readFileSync(path.join(ROOT, `web/data/charts/${p.song.id}/${p.song.difficulty}.json`), 'utf8'));
  const pc = E.prepareChart(idx, chart);
  const r = p.result;
  test(`分數：${p.id}〈${p.song.title}〉實際 ${r.score} 落在 120 種技能順序的範圍內`, (t) => {
    const s = E.estimateScore(idx, state, team, pc, E.computeTeamPower(idx, state, team, song), { perfectRate: r.perfect / (r.perfect + r.great), orderRange: true });
    const rank = E.scoreRankOf(idx, p.song.id, r.score);
    const reach = s.range.scores.filter((x) => x >= E.scoreRankThreshold(idx, p.song.id, rank)).length;
    t.diagnostic(`平均 ${s.total}、範圍 ${s.range.min}～${s.range.max}、與平均差 ${((r.score / s.total - 1) * 100).toFixed(2)}%；120 種順序裡 ${reach} 種達到 ${p.result.rank}`);
    assert.ok(r.score >= s.range.min && r.score <= s.range.max, `範圍 ${s.range.min}～${s.range.max}`);
    assert.deepEqual(s.warnings, []);
  });
}

// rec0〈Odd Dice〉：BAD 1＋MISS 8。影片讀到的 COMBO 段長 379／152／26／5／301／27／2／63（7 個歸零點），
// 但 9 個斷連擊、段長合計應為 956（讀到 955）→ 有 2 個歸零點是連續兩個斷連擊、某一段多 1（第一段 379 由最大 COMBO 固定）。
// 196 種符合的排法全部算：實際分數要在多數排法的 120 種順序範圍內。位置未知時（舊的抽樣）實際在範圍外，所以位置很重要。
test('斷連擊模型（rec0〈Odd Dice〉，位置由影片讀出）：實際 4,290,670 在大多數符合的排法的範圍內', (t) => {
  const p = v.plays.find((x) => x.id === 'rec0');
  const team = teamOf(v.teams[p.team]);
  const song = idx.songs.get(p.song.id);
  const pc = E.prepareChart(idx, JSON.parse(fs.readFileSync(path.join(ROOT, `web/data/charts/${p.song.id}/expert.json`), 'utf8')));
  const power = E.computeTeamPower(idx, state, team, song);
  const r = p.result;
  const seg = p.comboSegments.observed;
  assert.equal(r.perfect + r.great + r.good + r.bad + r.miss, pc.n);
  let inside = 0;
  let n = 0;
  const means = [];
  for (let a = 0; a < 7; a++) for (let b = a; b < 7; b++) for (let plus = 1; plus < 8; plus++) {
    const m = Array(7).fill(1);
    m[a]++;
    m[b]++;
    const s = seg.slice();
    s[plus]++;
    const at = [];
    let i = 0;
    for (let k = 0; k < 8; k++) {
      i += s[k];
      if (k < 7) for (let j = 0; j < m[k]; j++) at.push(i++);
    }
    assert.equal(i, pc.n);
    const e = E.estimateWithJudgements(idx, state, team, pc, power, { judgements: { great: r.great, good: r.good, bad: r.bad, miss: r.miss }, breakAt: at });
    n++;
    means.push(e.total);
    if (r.score >= e.range.min && r.score <= e.range.max) inside++;
  }
  t.diagnostic(`${inside}/${n} 種排法的範圍包含實際分數；平均 ${Math.min(...means)}～${Math.max(...means)}（實際高 ${((r.score / Math.max(...means) - 1) * 100).toFixed(2)}～${((r.score / Math.min(...means) - 1) * 100).toFixed(2)}%）`);
  assert.equal(n, 196);
  assert.ok(inside / n >= 0.75, `只有 ${inside}/${n}`);
});

// ---------------- 2026-12-01 帳號影片（validation/2026-12-01-account-*.json/tsv） ----------------
test('2026-12-01 團員詳情：54 張卡都對應到資料，216 個數值＝主資料；25 個樂團道具都讀到', () => {
  const now = buildAccountState(game, ROOT, { tgwCardRank: 15, asOf: '2026-12-01' });
  const rows = now.deltaCards.filter((r) => r.date === '2026-12-01');
  assert.equal(rows.length, 54);
  const diffs = [];
  for (const r of rows) {
    assert.ok(r.card, `${r.character}［${r.title}］`);
    assert.deepEqual(r.problems.filter((p) => !p.startsWith('屬性不符')), []);
    const got = E.cardBaseStats(idx, E.resolveCard(idx, now.state, r.card.id));
    if (got.join() !== r.stats.join()) diffs.push([r.title, got, r.stats]);
  }
  assert.deepEqual(diffs, []);
  const L = JSON.parse(fs.readFileSync(path.join(ROOT, 'validation/2026-12-01-account-levels.json'), 'utf8'));
  assert.equal(Object.keys(L.bandItemLevels).length, 25);
  assert.equal(now.state.account.tgwCardRank, 16);
  // millsage 5 件的等級和＝11-30 由綜合力明細反推的 63
  assert.equal([401, 402, 403, 404, 405].reduce((s, id) => s + now.state.account.bandItemLevels[id], 0), 63);
});

test('rec（16:54）MyGO 隊：卡與快照補認出來後，用 12-01 的帳號狀態綜合力差 −101（角色等級沒有畫面，記錄、不硬湊）', () => {
  const now = buildAccountState(game, ROOT, { tgwCardRank: 15, asOf: '2026-12-01' }).state;
  const id = v.teams['綜合（rec）'].identification20261201;
  const t = v.teams['綜合（rec）'];
  const slots = t.slots.map((s, i) => {
    const extra = id.slots.find((x) => x.slot === s.slot);
    const card = extra?.card ?? s.card;
    const snap = extra?.snap ?? s.snap;
    return { cardId: findCard(game, card.character, card.title).id, snapId: findSnap(game, snap.title).id };
  });
  const r = E.computeTeamPower(idx, now, { leaderSlot: t.leaderSlot - 1, slots }, idx.songs.get(100070));
  assert.deepEqual(r.unsupported, []);
  assert.equal(r.total - 1408155, -101);
});
