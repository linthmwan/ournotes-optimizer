// 把 validation/*.json（遊戲畫面抄錄）對應到資料 ID。測試與預設檔產生器共用。

const norm = (s) => String(s).replace(/\s+/g, '');

export function findCharacter(game, name) {
  // 「豐川祥子（Oblivionis）」→「豐川祥子」；資料裡是「Oblivionis / 豐川祥子」
  const n = norm(String(name).replace(/[（(].*?[）)]/g, ''));
  return game.characters.find((c) => norm(c.name) === n || norm(c.name).endsWith('/' + n) || norm(c.name).includes(n));
}

/** 編輯距離 ≤ 1（抄錄時可能抄錯一個字，例如「君臨樂團」vs 資料的「君臨樂園」） */
function within1(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) (i++, j++);
    else {
      if (++edits > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else (i++, j++);
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

export function findCard(game, character, title) {
  const ch = findCharacter(game, character);
  const mine = game.cards.filter((c) => c.characterId === ch?.id);
  return mine.find((c) => norm(c.title) === norm(title)) ?? (mine.filter((c) => within1(norm(c.title), norm(title))).length === 1 ? mine.find((c) => within1(norm(c.title), norm(title))) : undefined);
}

export function findSnap(game, title) {
  // 「～」的個數很難抄準，比對時去掉
  const loose = (s) => norm(s).replace(/[～~〜]+/g, '');
  const exact = game.snaps.find((s) => norm(s.title) === norm(title)) ?? game.snaps.find((s) => loose(s.title) === loose(title));
  if (exact) return exact;
  // 畫面截斷或「！」個數抄不準：去掉結尾的「！…」後用開頭比對，只接受唯一的候選
  const head = loose(title).replace(/[！!…]+$/g, '');
  const cands = head.length >= 3 ? game.snaps.filter((s) => loose(s.title).startsWith(head)) : [];
  return cands.length === 1 ? cands[0] : undefined;
}

/** 「4/5」→ 4 */
export const lvOf = (s) => (s ? Number(String(s).split('/')[0]) : undefined);

/** 覺醒圖示 → 資料的 rank（覺醒）。紫色星 = 5；金色星至少涵蓋 3 與 4（所以優先用隊長技能等級判斷，mvp-assumptions A5） */
export function rankOfAwakeIcon(icon) {
  if (/紫/.test(icon)) return 5;
  if (/金/.test(icon)) return 4;
  return undefined;
}

/**
 * 第二種抄錄格式（validation/2026-11-28-teams-2-3.json）：一個檔案多支隊伍，帳號資料沿用第一份抄錄。
 * 回傳 [{ name, state, team, observed, problems }]
 */
export function teamsFileToCases(game, v2, baseState) {
  return v2.teams.map((t) => {
    const state = JSON.parse(JSON.stringify(baseState));
    state.cards = {};
    state.snaps = {};
    const team = { slots: Array.from({ length: 5 }, () => ({ cardId: null, snapId: null })), leaderSlot: (t.leaderSlot ?? 3) - 1 };
    const problems = [];
    for (const s of t.slots) {
      const card = findCard(game, s.card.character, s.card.title);
      const snap = findSnap(game, s.snap.title);
      if (!card) problems.push(`找不到卡片 ${s.card.character}［${s.card.title}］`);
      if (!snap) problems.push(`找不到快照 ${s.snap.title}`);
      const ch = card ? card.characterId : null;
      if (ch && s.characterRank) state.account.characterRanks[ch] = s.characterRank;
      if (card) {
        state.cards[card.id] = {
          owned: true,
          level: s.card.level,
          awake: s.card['特訓'],
          rank: lvOf(String(s.card.leaderSkill || '').match(/Lv(\d)/)?.[1]) ?? rankOfAwakeIcon(s.card['覺醒圖示']),
          liveSkillLevel: lvOf(String(s.card.liveSkill || '').match(/Lv(\d)/)?.[1]),
        };
        team.slots[s.slot - 1].cardId = card.id;
        team.slots[s.slot - 1].detailOverride = s.card.stats.slice();
      }
      if (snap) {
        // 開放上限：「滿」= 最高突破；「未滿（少一階）」= 最高突破 − 1
        const maxRank = Math.max(...Object.keys(game.curves.snapRank[snap.rankGroup]).map(Number));
        const rank = /未滿|少一階/.test(s.snap['開放上限'] || '') ? maxRank - 1 : maxRank;
        state.snaps[snap.id] = { owned: true, level: s.snap.level, rank };
        team.slots[s.slot - 1].snapId = snap.id;
      }
    }
    return { name: t.teamName, state, team, observed: t.observed, slots: t.slots, problems };
  });
}

/** 把一份抄錄轉成 { state, team }（引擎格式）。 */
export function validationToState(game, v, { otherCardsOwned = false } = {}) {
  const state = {
    version: 1,
    cards: {},
    snaps: {},
    account: { bandItemLevels: {}, characterRanks: {}, tgwCardRank: 0 },
    defaults: { cardsOwned: otherCardsOwned, snapsOwned: otherCardsOwned },
  };
  const team = { slots: Array.from({ length: 5 }, () => ({ cardId: null, snapId: null })), leaderSlot: 2 };
  const problems = [];
  for (const s of v.observed.slots) {
    const card = findCard(game, s.card.character, s.card.title);
    const snap = findSnap(game, s.snap.title);
    if (!card) problems.push(`找不到卡片 ${s.card.character}［${s.card.title}］`);
    if (!snap) problems.push(`找不到快照 ${s.snap.title}`);
    if (card) {
      state.cards[card.id] = {
        owned: true,
        level: s.card.level,
        awake: s.card['特訓'],
        rank: lvOf(s.card.leaderSkill?.lv) ?? rankOfAwakeIcon(s.card['覺醒圖示']),
        liveSkillLevel: lvOf(s.card.liveSkill?.lv),
      };
      team.slots[s.slot - 1].cardId = card.id;
      team.slots[s.slot - 1].detailOverride = [s.card.pfm, s.card.tec, s.card.vis];
    }
    if (snap) {
      state.snaps[snap.id] = { owned: true, level: s.snap.level }; // 突破：滿（畫面顯示上限已開滿）
      team.slots[s.slot - 1].snapId = snap.id;
    }
  }
  team.leaderSlot = (v.observed.leaderSlot ?? 3) - 1;
  for (const band of Object.values(v.observed.account.characterRanks)) {
    for (const [name, rank] of Object.entries(band)) {
      const ch = findCharacter(game, name);
      if (ch) state.account.characterRanks[ch.id] = rank;
      else problems.push(`找不到角色 ${name}`);
    }
  }
  for (const band of Object.values(v.observed.account.bandItemLevels)) {
    for (const [name, lv] of Object.entries(band)) {
      const item = game.account.bandItems.find((b) => norm(b.name) === norm(name));
      if (item) state.account.bandItemLevels[item.id] = lv;
      else problems.push(`找不到樂團道具 ${name}`);
    }
  }
  // T.G.W CARD：遊戲畫面確認是 RANK 15（2026-11-28；資料表類型 7：RANK 11～15 都是 1000 = 10%）
  state.account.tgwCardRank = v.observed.account.tgwCardRank ?? 15;
  return { state, team, problems };
}
