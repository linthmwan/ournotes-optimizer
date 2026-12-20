// 暫定資料：社群主資料還沒更新時，把「從遊戲畫面抄下來的」新卡、新快照、新活動先加進轉檔結果。
//
// 檔案放在 data/provisional/*.json（格式見 docs/provisional-data.md 和現有的檔）。build-data.mjs 轉完主資料後呼叫 applyProvisional：
//   - 主資料裡已經有同名的團員卡（標題＋角色）、快照（標題）、活動（名稱）→ 那一筆暫定資料自動不用，印一行說明。
//     所以主資料更新之後不用手動刪檔；想知道暫定資料抄得準不準，看那時印出來的比對。
//   - 還沒有的 → 加進去，每一筆都標 provisional: true；game.meta.provisional 列出加了什麼。
// 團員卡和快照只知道「畫面上當下的數值」，滿級數值（statsMax）用引擎同一條公式反推：找出代進去會得到畫面數值的那個數。
// 技能不自己發明算法：只能「沿用現有技能的 id」、「照現有技能改樂團」（cloneOf＋bandId），或把效果逐條寫出來（levels，寫法要是引擎已經支援的）。
import fs from 'node:fs';
import path from 'node:path';
import { mulRateF32 } from '../src/engine/power.js';

const R = 10000;
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, ''));

/** 單調函式 f(m) 在 [1, hi] 裡等於 target 的所有整數 m（回傳 [最小, 最大]；沒有就 null）。 */
function solveRange(f, target, hi = 400000) {
  const first = (pred) => {
    let lo = 1;
    let up = hi + 1;
    while (lo < up) {
      const mid = (lo + up) >> 1;
      if (pred(f(mid))) up = mid;
      else lo = mid + 1;
    }
    return lo;
  };
  const a = first((v) => v >= target);
  const b = first((v) => v > target) - 1;
  return a <= b && f(a) === target ? [a, b] : null;
}

/** 區間裡「最整」的數：能被 100 整除的優先，其次 50、10，都沒有就取中間。 */
function roundest([a, b]) {
  for (const step of [100, 50, 10]) {
    const m = Math.ceil(a / step) * step;
    if (m <= b) return m;
  }
  return (a + b) >> 1;
}

/**
 * 從畫面數值反推團員卡的滿級數值。observed: { level, training（畫面的「特訓」0～5）, awakening（畫面的「覺醒」星數＝隊長技能等級）, stats: [pfm, tec, vis] }
 * 對到引擎的帳號狀態：特訓＝awake、覺醒＝rank（見 src/engine/power.js 的 cardBaseStats）。
 */
export function solveCardStatsMax(game, groups, observed) {
  const lv = game.curves.cardLevel[groups.levelGroup]?.[observed.level - 1];
  const aw = game.curves.cardAwake[groups.awakeGroup]?.[observed.training] ?? [0, 0, 0];
  const rk = game.curves.cardRank[groups.rankGroup]?.[observed.awakening]?.stat ?? [0, 0, 0];
  if (!lv) throw new Error(`成長曲線裡沒有 levelGroup ${groups.levelGroup} 的 Lv ${observed.level}`);
  return observed.stats.map((target, i) => {
    const range = solveRange((m) => mulRateF32(m, lv[i]) + mulRateF32(m, aw[i]) + mulRateF32(m, rk[i]), target);
    if (!range) throw new Error(`找不到滿級數值能算出畫面上的 ${target}（第 ${i + 1} 項；Lv ${observed.level}、特訓 ${observed.training}、覺醒 ${observed.awakening}）。成長曲線的分組可能選錯了。`);
    return { value: (range[0] + range[1]) >> 1, range };
  });
}

/** 從畫面百分比反推快照的滿級百分比（萬分比）。observed: { level, percents: [pfm, tec, vis]（萬分比，例 24.80% → 2480） } */
export function solveSnapStatsMax(game, levelGroup, observed) {
  const lv = game.curves.snapLevel[levelGroup]?.[observed.level - 1];
  if (!lv) throw new Error(`成長曲線裡沒有快照 levelGroup ${levelGroup} 的 Lv ${observed.level}`);
  return observed.percents.map((target, i) => {
    const range = solveRange((m) => Math.floor((m * lv[i]) / R), target, 20000);
    if (!range) throw new Error(`找不到滿級百分比能算出畫面上的 ${target / 100}%（第 ${i + 1} 項，Lv ${observed.level}）。`);
    return { value: roundest(range), range };
  });
}

/**
 * 反推出來的滿級數值有時不只一個（遊戲用單精度浮點數算，相鄰兩個滿級數值可能算出同一個畫面數值）。
 * 同稀有度的現有卡三項總和都一樣的話（SSR 101132、SR 52083），就挑總和也一樣的那一組；挑不出來就取各自區間的中間。
 * 回傳 { values, by: 'unique' | 'sum' | 'middle' }。
 */
export function pickBySum(solved, sums) {
  const mid = solved.map((s) => s.value);
  if (solved.every((s) => s.range[0] === s.range[1])) return { values: mid, by: 'unique' };
  if (sums.size === 1) {
    const [target] = sums;
    const [a, b, c] = solved.map((s) => s.range);
    for (let x = a[0]; x <= a[1]; x++) for (let y = b[0]; y <= b[1]; y++) {
      const z = target - x - y;
      if (z >= c[0] && z <= c[1]) return { values: [x, y, z], by: 'sum' };
    }
  }
  return { values: mid, by: 'middle' };
}

/** 把物件裡所有 bandId === from 的地方換成 to；文字裡的樂團名稱也一起換。 */
function swapBand(node, from, to, names) {
  if (Array.isArray(node)) return node.map((x) => swapBand(x, from, to, names));
  if (node && typeof node === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(node)) out[k] = k === 'bandId' && v === from ? to : swapBand(v, from, to, names);
    return out;
  }
  return typeof node === 'string' ? node.split(names[from]).join(names[to]) : node;
}

/**
 * 把 dir 底下的暫定資料併進 game（直接改 game）。回傳 { added: [...說明], superseded: [...說明] }。
 * 沒有資料夾或沒有檔案時什麼都不做。
 */
export function applyProvisional(game, dir) {
  const report = { added: [], superseded: [] };
  if (!fs.existsSync(dir)) return report;
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  const meta = { files: [], cards: [], snaps: [], events: [], skills: [] };
  const charId = (name) => {
    const c = game.characters.find((x) => x.name.split(' / ').pop() === name || x.name === name);
    if (!c) throw new Error(`暫定資料：找不到角色「${name}」`);
    return c.id;
  };
  const bandId = (name) => {
    const b = game.bands.find((x) => x.name === name);
    if (!b) throw new Error(`暫定資料：找不到樂團「${name}」`);
    return b.id;
  };
  const typeId = (name) => {
    const t = game.types.find((x) => x.name === name);
    if (!t) throw new Error(`暫定資料：找不到屬性「${name}」`);
    return t.id;
  };
  const bandNames = Object.fromEntries(game.bands.map((b) => [b.id, b.name]));
  const RARITY = { R: 2, SR: 3, SSR: 4 };

  for (const file of files) {
    const doc = readJson(path.join(dir, file));
    const where = `data/provisional/${file}`;
    let used = false;

    // ── 技能 ──
    for (const [kind, list] of Object.entries(doc.skills ?? {})) {
      const table = game.skills[kind];
      if (!table) throw new Error(`${where}：沒有「${kind}」這種技能`);
      for (const s of list) {
        if (table[s.id]) throw new Error(`${where}：技能 ${kind} ${s.id} 的 id 和主資料撞了，換一個`);
        let skill;
        if (s.cloneOf !== undefined) {
          const src = table[s.cloneOf];
          if (!src) throw new Error(`${where}：技能 ${kind} ${s.id} 要照 ${s.cloneOf} 做，但主資料沒有 ${s.cloneOf}`);
          skill = s.bandId ? swapBand(structuredClone(src), s.bandId[0], s.bandId[1], bandNames) : structuredClone(src);
          skill.id = s.id;
          if (s.name) skill.name = s.name;
        } else {
          if (!s.levels) throw new Error(`${where}：技能 ${kind} ${s.id} 沒有 cloneOf 也沒有 levels`);
          skill = { id: s.id, name: s.name, categories: s.categories ?? [], ...(s.missionType ? { missionType: s.missionType } : {}), levels: s.levels };
        }
        skill.provisional = true;
        if (s.seenLevels) skill.seenLevels = s.seenLevels;
        table[s.id] = skill;
        meta.skills.push({ kind, id: s.id, name: skill.name });
        used = true;
      }
    }

    // ── 團員卡 ──
    const cardIdByTitle = new Map();
    for (const c of doc.cards ?? []) {
      const characterId = charId(c.character);
      const existing = game.cards.find((x) => x.title === c.title && x.characterId === characterId);
      if (existing) {
        cardIdByTitle.set(c.title, existing.id);
        const guess = c.statsMax ?? null;
        report.superseded.push(`團員卡［${c.title}］${c.character}：主資料已經有了（id ${existing.id}，滿級數值 ${existing.statsMax.join('／')}${guess ? `；暫定資料寫的是 ${guess.join('／')}` : ''}），不用暫定資料。`);
        continue;
      }
      if (game.cards.some((x) => x.id === c.id)) throw new Error(`${where}：團員卡 id ${c.id} 和主資料撞了，換一個`);
      const like = game.cards.find((x) => x.rarity === c.rarity && x.id !== c.id);
      if (!like) throw new Error(`${where}：主資料裡沒有 ${c.rarity} 的卡可以參考成長曲線`);
      const groups = { levelGroup: like.levelGroup, awakeGroup: like.awakeGroup, rankGroup: like.rankGroup };
      const solved = solveCardStatsMax(game, groups, c.observed);
      const picked = pickBySum(solved, new Set(game.cards.filter((x) => x.rarity === c.rarity && !x.provisional).map((x) => x.statsMax.reduce((a, b) => a + b, 0))));
      for (const [key, tableKey] of [['leaderSkillId', 'leader'], ['liveSkillId', 'live'], ['gekisouSkillId', 'gekisou']]) {
        if (!game.skills[tableKey][c[key]]) throw new Error(`${where}：團員卡［${c.title}］的 ${key} ${c[key]} 不存在`);
      }
      game.cards.push({
        id: c.id, title: c.title, characterId, bandId: bandId(c.band), rarity: c.rarity, rarityCode: RARITY[c.rarity], type: typeId(c.type),
        statsMax: picked.values, ...groups, tagIds: [bandId(c.band)],
        leaderSkillId: c.leaderSkillId, liveSkillId: c.liveSkillId, gekisouSkillId: c.gekisouSkillId, releasedAt: c.releasedAt,
        provisional: true, statsMaxRange: solved.map((s) => s.range),
      });
      cardIdByTitle.set(c.title, c.id);
      meta.cards.push({ id: c.id, title: c.title, character: c.character });
      report.added.push(`團員卡 ${c.rarity}［${c.title}］${c.character}（滿級數值反推為 ${picked.values.join('／')}${picked.by === 'sum' ? '；有一項不只一個可能，用「三項總和和同稀有度的卡一樣」挑的' : picked.by === 'middle' ? `；有幾項不只一個可能（${solved.map((s) => `${s.range[0]}～${s.range[1]}`).join('／')}），取中間` : ''}）`);
      used = true;
    }

    // ── 快照 ──
    const snapIdByTitle = new Map();
    for (const s of doc.snaps ?? []) {
      const existing = game.snaps.find((x) => x.title === s.title);
      if (existing) {
        snapIdByTitle.set(s.title, existing.id);
        report.superseded.push(`快照［${s.title}］：主資料已經有了（id ${existing.id}，滿級 ${existing.statsMax.map((v) => v / 100).join('／')}%，技能 ${existing.skillIds.join(',')}），不用暫定資料。`);
        continue;
      }
      if (game.snaps.some((x) => x.id === s.id)) throw new Error(`${where}：快照 id ${s.id} 和主資料撞了，換一個`);
      const like = game.snaps.find((x) => x.rarity === s.rarity);
      if (!like) throw new Error(`${where}：主資料裡沒有 ${s.rarity} 的快照可以參考成長曲線`);
      const solved = solveSnapStatsMax(game, like.levelGroup, s.observed);
      for (const id of s.skillIds) if (!game.skills.snap[id]) throw new Error(`${where}：快照［${s.title}］的技能 ${id} 不存在`);
      for (const id of s.gekisouSkillIds ?? []) if (!game.skills.gekisouSnap[id]) throw new Error(`${where}：快照［${s.title}］的激奏技能 ${id} 不存在`);
      game.snaps.push({
        id: s.id, title: s.title, name: s.name, characterIds: s.characters.map(charId), rarity: s.rarity, rarityCode: RARITY[s.rarity], type: typeId(s.type),
        statsMax: solved.map((x) => x.value), levelGroup: like.levelGroup, rankGroup: like.rankGroup, skillIds: s.skillIds, gekisouSkillIds: s.gekisouSkillIds ?? [], releasedAt: s.releasedAt,
        provisional: true, statsMaxRange: solved.map((x) => x.range),
      });
      snapIdByTitle.set(s.title, s.id);
      meta.snaps.push({ id: s.id, title: s.title });
      report.added.push(`快照 ${s.rarity}［${s.title}］${s.name}（滿級 ${solved.map((x) => x.value / 100).join('／')}%）`);
      used = true;
    }

    // ── 活動 ──
    for (const e of doc.events ?? []) {
      const existing = game.events.find((x) => x.name === e.name || x.id === e.id);
      if (existing) {
        const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        const strip = (rows) => rows.map((r) => ({ resource: r.resource, bonusType: r.bonusType, values: r.values, key: r.cardId ? `card:${game.cards.find((c) => c.id === r.cardId)?.title}` : r.snapId ? `snap:${game.snaps.find((s) => s.id === r.snapId)?.title}` : r.bandId ? `band:${r.bandId}` : `type:${r.cardType}` }));
        const mine = e.effects.map((r) => ({ resource: r.resource, bonusType: r.bonusType, values: r.values, key: r.card ? `card:${r.card}` : r.snap ? `snap:${r.snap}` : r.band ? `band:${bandId(r.band)}` : `type:${typeId(r.type)}` }));
        const sortKey = (r) => `${r.resource}:${r.bonusType}:${r.key}`;
        const eq = same([...strip(existing.effects)].sort((a, b) => sortKey(a).localeCompare(sortKey(b))), [...mine].sort((a, b) => sortKey(a).localeCompare(sortKey(b))));
        report.superseded.push(`活動 ${existing.id}〈${existing.name}〉：主資料已經有了，不用暫定資料。暫定資料抄的加成條件和主資料${eq ? '完全相同' : '不一樣——看一下是哪裡抄錯'}。`);
        continue;
      }
      const tables = game.events.find((x) => x.id === e.copyTablesFrom);
      if (!tables) throw new Error(`${where}：活動 ${e.id} 要沿用活動 ${e.copyTablesFrom} 的 pt 表，但找不到那個活動`);
      const effects = e.effects.map((r, i) => {
        const row = { id: 900000 + e.id * 100 + i, resource: r.resource, bonusType: r.bonusType, values: r.values };
        if (r.card) {
          if (!cardIdByTitle.has(r.card)) throw new Error(`${where}：活動 ${e.id} 的加成寫了團員卡［${r.card}］，但這份檔裡沒有這張卡`);
          row.cardId = cardIdByTitle.get(r.card);
        } else if (r.snap) {
          if (!snapIdByTitle.has(r.snap)) throw new Error(`${where}：活動 ${e.id} 的加成寫了快照［${r.snap}］，但這份檔裡沒有這張快照`);
          row.snapId = snapIdByTitle.get(r.snap);
        } else if (r.band) row.bandId = bandId(r.band);
        else if (r.type) row.cardType = typeId(r.type);
        else throw new Error(`${where}：活動 ${e.id} 第 ${i + 1} 列加成沒有寫對象`);
        return row;
      });
      game.events.push({
        id: e.id, name: e.name, type: tables.type, startAt: e.startAt, endAt: e.endAt, displayEndAt: e.displayEndAt ?? e.endAt, musicId: null, rankingDisabled: true,
        item: { id: null, name: e.itemName ?? '活動道具' }, livePoint: tables.livePoint, liveItem: tables.liveItem, challengeMusics: [], effects,
        provisional: true, kindOnScreen: e.kindOnScreen, trialMusics: e.trialMusics ?? [], assumptions: e.assumptions ?? [],
      });
      game.events.sort((a, b) => a.id - b.id);
      meta.events.push({ id: e.id, name: e.name });
      report.added.push(`活動 ${e.id}〈${e.name}〉（${e.kindOnScreen ?? '種類不明'}；一般演出的 pt／道具表沿用活動 ${e.copyTablesFrom}）`);
      used = true;
    }
    if (used) meta.files.push(file);
  }
  if (meta.files.length) game.meta.provisional = meta;
  return report;
}
