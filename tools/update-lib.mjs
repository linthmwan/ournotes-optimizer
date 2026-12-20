// update-data.mjs 用到的、不連網的部分：解開 tar、比較兩份 game.json、檢查一個活動有沒有引擎沒見過的東西。
// 分開放是為了能單獨測（tests/update-data.test.mjs）。
import fs from 'node:fs';
import path from 'node:path';

/** 版本字串（1.2.0.103.010ffb65）的大小比較：前面的數字段逐段比數字，其餘比字串 */
export function compareVersions(a, b) {
  const pa = String(a).split('.');
  const pb = String(b).split('.');
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '';
    const y = pb[i] ?? '';
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny && Number(x) !== Number(y)) return Number(x) - Number(y);
    if (!(nx && ny) && x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/**
 * 解開 tar（已解壓縮的 Buffer）。只回傳一般檔案；pax／GNU 長檔名會套用到下一個檔案。
 * 路徑不檢查，呼叫端要自己過濾（下載回來的東西一律當成不可信的資料）。
 * @returns {{ path: string, data: Buffer }[]}
 */
export function untar(buf) {
  const out = [];
  const str = (b) => {
    const z = b.indexOf(0);
    return b.subarray(0, z < 0 ? b.length : z).toString('utf8');
  };
  let pos = 0;
  let longName = null;
  while (pos + 512 <= buf.length) {
    const h = buf.subarray(pos, pos + 512);
    if (h.every((x) => x === 0)) break;
    const size = parseInt(str(h.subarray(124, 136)).trim() || '0', 8);
    if (!Number.isFinite(size) || size < 0) throw new Error(`tar 檔頭壞了（位置 ${pos}）`);
    const type = String.fromCharCode(h[156] || 48);
    const prefix = str(h.subarray(345, 500));
    const name = longName ?? (prefix ? `${prefix}/` : '') + str(h.subarray(0, 100));
    const body = buf.subarray(pos + 512, pos + 512 + size);
    if (body.length !== size) throw new Error(`tar 檔案不完整：${name} 應該有 ${size} bytes`);
    longName = null;
    if (type === 'L') longName = str(body);
    else if (type === 'x') {
      // pax：一行一筆「長度 key=value\n」
      const m = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(body.toString('utf8'));
      if (m) longName = m[1];
    } else if (type === '0') out.push({ path: name, data: Buffer.from(body) });
    pos += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

/** 只留「安全的相對路徑」：每一段都是英數、底線、點、減號，不是 . 或 .. */
export const safeRelPath = (p) => {
  const parts = String(p).split('/').filter(Boolean);
  return parts.length && parts.every((s) => /^[A-Za-z0-9_.-]+$/.test(s) && s !== '.' && s !== '..') ? parts.join('/') : null;
};

const byId = (rows) => new Map((rows ?? []).map((r) => [r.id, r]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * 兩份 game.json 差在哪裡（給人看的摘要用）。
 * @returns {{ versions, added: {cards, snaps, songs, events, characters}, removed: {...}, changedCards, changedSnaps, scoringChanged: string[], eventCommonChanged: string[], accountChanged: string[] }}
 */
export function diffGame(before, after) {
  const out = { versions: [before?.meta?.rawVersion ?? null, after.meta?.rawVersion ?? null], added: {}, removed: {}, changed: {} };
  for (const key of ['characters', 'cards', 'snaps', 'songs', 'events']) {
    const a = byId(before?.[key]);
    const b = byId(after[key]);
    out.added[key] = [...b.values()].filter((r) => !a.has(r.id));
    // 暫定資料（provisional）被主資料取代時 id 會換，不算「主資料刪了東西」
    out.removed[key] = [...a.values()].filter((r) => !b.has(r.id) && !r.provisional);
    out.changed[key] = [...b.values()].filter((r) => a.has(r.id) && !same(a.get(r.id), r));
  }
  const keysChanged = (x, y) => [...new Set([...Object.keys(x ?? {}), ...Object.keys(y ?? {})])].filter((k) => !same(x?.[k], y?.[k]));
  out.scoringChanged = before ? keysChanged(before.scoring, after.scoring) : [];
  out.eventCommonChanged = before ? keysChanged(before.eventCommon, after.eventCommon) : [];
  out.accountChanged = before ? keysChanged(before.account, after.account) : [];
  out.curvesChanged = before ? keysChanged(before.curves, after.curves) : [];
  return out;
}

// 到活動 7 為止見過、而且用實打驗證過算法的東西（docs/event.md）。新活動出現這以外的，結果就不能直接信。
export const VERIFIED = {
  // 1＝前七期（有挑戰演出）；2＝試煉演出活動（活動 8）：加成標籤、試煉樂曲的綜合力對過畫面（validation/2026-12-09-event8-*.json）
  eventTypes: [1, 2],
  // 「資源:加成種類」：2＝團員卡、3＝快照；0＝pt 加成、1＝道具加成、2＝能力值加成（挑戰演出）
  effectCombos: ['2:0', '3:1', '2:2', '3:2'],
  effectColumns: ['_id', '_eventId', '_resourceTypeConstraint', '_characterId', '_bandId', '_cardType', '_tagId', '_memberCardId', '_supportCardId', '_eventBonusType', '_rank1EffectValue', '_rank2EffectValue', '_rank3EffectValue', '_rank4EffectValue', '_rank5EffectValue'],
  scoreRanks: ['2', '3', '4', '5', '6', '7'],
};

/**
 * 檢查一個活動有沒有引擎沒見過的東西。
 * @param game  轉好的 game.json
 * @param event game.events 裡的一筆
 * @param opts.rawEvent / opts.rawEffects  原始的 MasterEvent 那一列、MasterEventEffect 屬於這個活動的列（有給才檢查原始欄位）
 * @param opts.chartsDir  web/data（檢查挑戰樂曲有沒有譜面檔）
 * @returns {{ problems: string[], notes: string[] }} problems＝結果可能不對；notes＝只是告知
 */
export function checkEvent(game, event, opts = {}) {
  const problems = [];
  const notes = [];
  const songs = byId(game.songs);
  if (!VERIFIED.eventTypes.includes(event.type)) problems.push(`活動種類是 ${event.type}，之前見過的只有 1（有挑戰演出）和 2（試煉演出活動）。這種活動的 pt 算法沒有驗證過。`);
  if (event.type === 2) notes.push('這一期是試煉演出活動（沒有挑戰演出）。加成標籤和試煉樂曲的綜合力對過遊戲畫面；一般演出每場的活動 pt／道具（基礎值表和前七期不同）還沒有用結算畫面對過。');
  if (!(event.effects ?? []).length) problems.push('這個活動沒有任何加成條件（MasterEventEffect 沒有它的列）。可能是主資料還沒放進來。');
  const combos = [...new Set((event.effects ?? []).map((e) => `${e.resource}:${e.bonusType}`))].filter((c) => !VERIFIED.effectCombos.includes(c));
  if (combos.length) problems.push(`加成條件出現沒見過的組合（資源:加成種類）：${combos.join('、')}。引擎會直接忽略這些列，加成會算少。`);
  // 挑戰演出的基礎值：有挑戰樂曲，或資料裡有這兩張表的其中一張時才檢查（試煉演出活動沒有挑戰演出）
  const hasChallenge = (event.challengeMusics ?? []).length > 0 || Object.keys(event.challengePoint ?? {}).length > 0 || Object.keys(event.challengeItem ?? {}).length > 0;
  for (const [label, key] of [['一般演出 pt', 'livePoint'], ['一般演出道具', 'liveItem'], ...(hasChallenge ? [['挑戰演出 pt', 'challengePoint'], ['挑戰演出道具', 'challengeItem']] : [])]) {
    const ranks = Object.keys(event[key] ?? {});
    if (!VERIFIED.scoreRanks.every((r) => ranks.includes(r))) problems.push(`「${label}」的每場基礎值不完整（應該有評價 2～7 六筆，現在有 ${ranks.length} 筆：${ranks.join(',') || '無'}）。`);
  }
  if (!(event.challengeMusics ?? []).length) notes.push('這個活動沒有挑戰樂曲。');
  // 暫定資料（tools/provisional.mjs）：從遊戲畫面抄的，不是主資料
  if (event.provisional) {
    notes.push('這一期是暫定資料（從遊戲畫面抄的，data/provisional）；主資料更新後會自動換成正式資料。');
    for (const a of event.assumptions ?? []) notes.push(`暫定資料的假設：${a}`);
  }
  // 試煉樂曲（試煉演出活動）：綜合力和挑戰演出同一套算法
  for (const m of event.trialMusics ?? []) {
    const song = m.songId ? songs.get(m.songId) : null;
    if (!song) {
      problems.push(`試煉樂曲〈${m.title ?? m.songId}〉不在歌曲資料裡（${m.note ?? '主資料和譜面庫還沒有'}），這首算不出分數。`);
      continue;
    }
    if (!(m.musicType >= 1 && m.musicType <= 5)) problems.push(`試煉樂曲〈${song.title}〉的屬性是 ${m.musicType}，不是五種屬性（1～5）之一。`);
    const file = song.charts?.expert?.file;
    if (!file || (opts.chartsDir && !fs.existsSync(path.join(opts.chartsDir, file)))) problems.push(`試煉樂曲〈${song.title}〉還沒有 EXPERT 譜面資料，這首算不出分數。`);
  }
  for (const cm of event.challengeMusics ?? []) {
    const song = songs.get(cm.songId);
    if (!song) {
      problems.push(`挑戰樂曲 ${cm.songId} 不在歌曲資料裡。`);
      continue;
    }
    if (!(cm.musicType >= 1 && cm.musicType <= 5)) problems.push(`挑戰樂曲〈${song.title}〉的屬性是 ${cm.musicType}，不是五種屬性（1～5）之一。活動 4 出現過 99，但沒有那一期的畫面可以驗證；引擎會當成「沒有任何卡符合屬性」，如果遊戲其實是「全部都算」，挑戰演出的綜合力會算少。打之前先對一次遊戲的綜合力。`);
    const file = song.charts?.expert?.file;
    if (!file || (opts.chartsDir && !fs.existsSync(path.join(opts.chartsDir, file)))) problems.push(`挑戰樂曲〈${song.title}〉還沒有 EXPERT 譜面資料（社群譜面庫還沒更新），這首算不出分數。`);
  }
  if (opts.rawEffects?.length) {
    const cols = [...new Set(opts.rawEffects.flatMap((r) => Object.keys(r)))].filter((c) => !VERIFIED.effectColumns.includes(c));
    if (cols.length) problems.push(`MasterEventEffect 多了沒見過的欄位：${cols.join('、')}。可能是新的加成條件，引擎沒有讀它。`);
  }
  if (opts.rawEvent) {
    for (const k of ['_gekisouLiveRankingEventPointGroup', '_gekisouLiveRankingEventRewardGroup']) {
      if (opts.rawEvent[k]) notes.push(`這期有激奏排名的活動 pt（${k}＝${opts.rawEvent[k]}），工具不算這部分。`);
    }
  }
  return { problems, notes };
}

/** 沒有 EXPERT 譜面檔的歌（新歌、譜面庫還沒跟上） */
export function songsWithoutChart(game, chartsDir, difficulty = 'expert') {
  return game.songs.filter((s) => {
    const f = s.charts?.[difficulty]?.file;
    return !f || !fs.existsSync(path.join(chartsDir, f));
  });
}
