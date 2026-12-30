// 自動編隊（搜尋演算法）的驗收：新版不比舊版差、在小案例上等於窮舉的最佳解、拆解模型與引擎一致。
// 不涉及分數／綜合力係數（那些在 validation.test.mjs 驗）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../src/engine/index.js';
import { optimizeTeamLegacy } from '../src/engine/optimize-legacy.js';
import { assignSnapsExact } from '../src/engine/optimize.js';
import * as VL from '../tools/validation-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const game = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/game.json'), 'utf8'));
const idx = E.createIndex(game);
const state = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/presets/my-account.json'), 'utf8')).state;
const chartOf = (id) => E.prepareChart(idx, JSON.parse(fs.readFileSync(path.join(ROOT, `web/data/charts/${id}/expert.json`), 'utf8')));
const expertIds = fs.readdirSync(path.join(ROOT, 'web/data/charts')).map(Number).filter((id) => fs.existsSync(path.join(ROOT, `web/data/charts/${id}/expert.json`)));

test('快照指派（合成資料 300 組）：assignSnapsExact 等於暴力窮舉的最佳值', () => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let t = 0; t < 300; t++) {
    const nSnaps = 3 + Math.floor(rnd() * 6); // 3～8 張（含少於 5 張的情況）
    const rows = Array.from({ length: 5 }, () => ({
      list: Array.from({ length: nSnaps }, (_, sid) => ({ sid, a: Math.floor(rnd() * 5000), q: rnd() < 0.3 ? 0 : rnd() * 40 })),
    }));
    const P0 = 50000 + rnd() * 50000;
    const Q0 = 300 + rnd() * 300;
    let best = P0 * Q0;
    const used = new Set();
    const rec = (k, A, B) => {
      if (k === 5) {
        best = Math.max(best, (P0 + A) * (Q0 + B));
        return;
      }
      rec(k + 1, A, B);
      for (const x of rows[k].list) {
        if (used.has(x.sid)) continue;
        used.add(x.sid);
        rec(k + 1, A + x.a, B + x.q);
        used.delete(x.sid);
      }
    };
    rec(0, 0, 0);
    const r = assignSnapsExact(rows, P0, Q0);
    const ids = r.sids.filter((x) => x !== null);
    assert.equal(new Set(ids).size, ids.length, '快照不可重複');
    assert.ok(Math.abs(r.P * r.Q - best) <= 1e-9 * best, `第 ${t} 組：${r.P * r.Q} vs ${best}`);
  }
});

test('小案例窮舉（7 張卡〔含同角色 2 張〕× 5 張快照 × 隊長 × 全部快照排列，用引擎實算）：新版自動編隊等於最佳解', () => {
  const song = idx.songs.get(100001);
  const pc = chartOf(100001);
  const { findCard } = VL;
  const rikiOther = findCard(game, '椎名立希', '想要守護的心跳').id;
  const cardIds = [54, 52, 72, 53, 68, 51, rikiOther];
  assert.ok(cardIds.every((id) => state.cards[id]));
  const snapIds = [56, 55, 51, 53, 59];
  // 快照的 a、q 都不會是負的 → 5 張快照配 5 格時全部裝上一定不比空著差，只需窮舉排列
  const perms = (a) => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((r) => [x, ...r])));
  const snapPerms = perms(snapIds);
  let best = -1;
  let bestTeam = null;
  let subsets = 0;
  const pick = (start, acc) => {
    if (acc.length === 5) {
      subsets++;
      for (let li = 0; li < 5; li++) {
        const slots = [...acc];
        [slots[2], slots[li]] = [slots[li], slots[2]]; // 隊長放中間
        for (const sp of snapPerms) {
          const team = { slots: slots.map((cardId, i) => ({ cardId, snapId: sp[i] })), leaderSlot: 2 };
          const v = E.evaluateTeam(idx, state, team, song, pc).score.total;
          if (v > best) {
            best = v;
            bestTeam = team;
          }
        }
      }
      return;
    }
    for (let i = start; i < cardIds.length; i++) {
      if (acc.some((x) => idx.cards.get(x).characterId === idx.cards.get(cardIds[i]).characterId)) continue;
      acc.push(cardIds[i]);
      pick(i + 1, acc);
      acc.pop();
    }
  };
  pick(0, []);
  assert.equal(subsets, 11); // C(7,5)=21，扣掉同時含兩張立希的 10 組
  const r = E.optimizeTeam(idx, state, song, pc, { cardIds, snapIds });
  assert.equal(r.proven, true);
  assert.equal(r.stats.mismatch, 0);
  assert.equal(r.score.total, best, `窮舉最佳 ${best}：${JSON.stringify(bestTeam)}；新版 ${JSON.stringify(r.team)}`);
});

test(`全部 ${expertIds.length} 首 EXPERT 譜面：新版自動編隊的預估平均 ≥ 舊版（貪婪快照），且都已證明最佳、拆解與引擎一致`, () => {
  const pairCache = { a: new Map() };
  const worse = [];
  for (const id of expertIds) {
    const song = idx.songs.get(id);
    const pc = chartOf(id);
    const o = optimizeTeamLegacy(idx, state, song, pc, {});
    const n = E.optimizeTeam(idx, state, song, pc, { pairCache });
    assert.equal(n.proven, true, `${song.title} 沒有證明最佳`);
    assert.equal(n.stats.mismatch, 0, `${song.title} 拆解不一致`);
    const again = E.evaluateTeam(idx, state, n.team, song, pc).score.total;
    assert.equal(again, n.score.total);
    if (n.score.total < o.score.total) worse.push(`${song.title}：${n.score.total} < ${o.score.total}`);
  }
  assert.deepEqual(worse, []);
});

test('鎖定（小案例窮舉）：鎖「卡＋快照」與「只鎖快照」時，新版自動編隊等於滿足鎖定的最佳解', () => {
  const song = idx.songs.get(100001);
  const pc = chartOf(100001);
  const rikiOther = VL.findCard(game, '椎名立希', '想要守護的心跳').id;
  const cardIds = [54, 52, 72, 53, 68, 51, rikiOther];
  const snapIds = [56, 55, 51, 53, 59];
  const weak = Object.keys(state.snaps).map(Number).find((id) => !snapIds.includes(id) && idx.snaps.get(id).rarity === 'R');
  assert.ok(weak, '需要一張弱的持有快照');
  const allSnaps = [...snapIds, weak];
  const perms = (a, k) => (k === 0 ? [[]] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)], k - 1).map((r) => [x, ...r])));
  const snapPerms = perms(allSnaps, 5); // 6 張取 5 張排列：快照不會讓分數變低，5 格都裝一定不比空著差
  const cases = [
    [{ cardId: 51, snapId: 56 }], // 鎖燈＋夜海
    [{ snapId: weak }], // 一定要裝弱快照
    [{ cardId: rikiOther }, { cardId: 53, snapId: weak }, { snapId: 59 }],
  ];
  for (const locks of cases) {
    let best = -1;
    const pick = (start, acc) => {
      if (acc.length === 5) {
        for (let li = 0; li < 5; li++) {
          const slots = [...acc];
          [slots[2], slots[li]] = [slots[li], slots[2]];
          for (const sp of snapPerms) {
            const ok = locks.every((l) => {
              if (l.cardId != null && l.snapId != null) return slots.some((c, i) => c === l.cardId && sp[i] === l.snapId);
              if (l.cardId != null) return slots.includes(l.cardId);
              return sp.includes(l.snapId);
            });
            if (!ok) continue;
            const v = E.evaluateTeam(idx, state, { slots: slots.map((cardId, i) => ({ cardId, snapId: sp[i] })), leaderSlot: 2 }, song, pc).score.total;
            if (v > best) best = v;
          }
        }
        return;
      }
      for (let i = start; i < cardIds.length; i++) {
        if (acc.some((x) => idx.cards.get(x).characterId === idx.cards.get(cardIds[i]).characterId)) continue;
        acc.push(cardIds[i]);
        pick(i + 1, acc);
        acc.pop();
      }
    };
    pick(0, []);
    const r = E.optimizeTeam(idx, state, song, pc, { cardIds, snapIds: allSnaps, locks });
    assert.equal(r.proven, true);
    assert.equal(r.stats.mismatch, 0);
    for (const l of locks) {
      if (l.cardId != null && l.snapId != null) assert.ok(r.team.slots.some((s) => s.cardId === l.cardId && s.snapId === l.snapId));
      else if (l.cardId != null) assert.ok(r.team.slots.some((s) => s.cardId === l.cardId));
      else assert.ok(r.team.slots.some((s) => s.snapId === l.snapId));
    }
    assert.equal(r.score.total, best, JSON.stringify(locks));
  }
});

test('120 種發動順序的分數：min／max 與 orderRange 一致，平均與預估平均相差 ≤ 1，且由低到高排序', () => {
  const song = idx.songs.get(100001);
  const pc = chartOf(100001);
  const team = { slots: [[54, 56], [52, 55], [72, 51], [53, 53], [68, 59]].map(([cardId, snapId]) => ({ cardId, snapId })), leaderSlot: 2 };
  const ev = E.evaluateTeam(idx, state, team, song, pc, { orderRange: true });
  const xs = ev.score.range.scores;
  assert.equal(xs.length, 120);
  assert.ok(xs.every((x, i) => i === 0 || xs[i - 1] <= x));
  assert.equal(xs[0], ev.score.range.min);
  assert.equal(xs[119], ev.score.range.max);
  assert.ok(Math.abs(xs.reduce((a, b) => a + b, 0) / 120 - ev.score.total) <= 1);
  // 帳號預設檔的快照值，帳號變動時要更新：11-28（T.G.W 15）1,412,491／9,522,527／9,380,655～9,643,706；11-30（T.G.W 16）1,442,016／9,721,574／9,576,737～9,845,287；
  // 12-01（validation/2026-12-01-account-*：樂團道具、覺醒、新卡）：
  assert.deepEqual([ev.power.total, ev.score.total, ev.score.range.min, ev.score.range.max], [1503102, 10133395, 9982423, 10262348]);
});

test('鎖定未持有的卡：照鎖定編入並說明，持有的卡不加說明', () => {
  const song = idx.songs.get(100001);
  const pc = chartOf(100001);
  const cardIds = [54, 52, 72, 53, 68, 51];
  const snapIds = [56, 55, 51, 53, 59];
  const st = structuredClone(state);
  const id = game.cards.find((c) => !cardIds.some((x) => idx.cards.get(x).characterId === c.characterId)).id;
  const solve = (locks) => E.optimizeTeam(idx, st, song, pc, { cardIds, snapIds, locks });
  st.cards[id] = { owned: false };
  const r = solve([{ cardId: id }]);
  assert.ok(r.team.slots.some((s) => s.cardId === id));
  assert.ok(r.proven);
  assert.ok(r.notes.some((s) => s.includes(E.cardLabel(idx, idx.cards.get(id))) && s.includes('未持有') && s.includes('滿等')));
  st.cards[id] = { owned: false, level: 1 };
  assert.ok(solve([{ cardId: id }]).notes.some((s) => s.includes('目前填寫的養成')));
  assert.ok(!solve([{ cardId: 54 }]).notes.some((s) => s.includes('未持有')));
});

test('卡片夠多但不同角色少於 5 人：說明無法組隊；鎖定的卡補足人數時可以組隊', () => {
  const song = idx.songs.get(100001);
  const pc = chartOf(100001);
  const cardIds = [51, 52, 53, 54].flatMap((x) => game.cards.filter((c) => c.characterId === idx.cards.get(x).characterId).slice(0, 2).map((c) => c.id));
  assert.equal(cardIds.length, 8);
  const r = E.optimizeTeam(idx, state, song, pc, { cardIds, snapIds: [56] });
  assert.equal(r.team, null);
  assert.deepEqual(r.notes, ['持有的角色少於 5 人，無法組隊']);
  const fifth = game.cards.find((c) => !cardIds.some((x) => idx.cards.get(x).characterId === c.characterId)).id;
  assert.ok(E.optimizeTeam(idx, state, song, pc, { cardIds, snapIds: [56], locks: [{ cardId: fifth }] }).team);
});

test('突破上限依各自的資料表計算，換了新資料不沿用舊值', () => {
  const card = game.cards[0];
  const top = E.maxRank(idx, card);
  const table = idx.curves.cardRank[card.rankGroup];
  const more = { ...idx, curves: { ...idx.curves, cardRank: { ...idx.curves.cardRank, [card.rankGroup]: { ...table, [top + 1]: table[top] } } } };
  assert.equal(E.maxRank(more, card), top + 1);
  assert.equal(E.maxRank(idx, card), top);
});
