# 資料格式草案：卡片與 Snap

> **2026-12-23 註：** 這份是 2026-11-28～30 的早期文件，之後沒有更新。標成「缺」「❌」「待驗證」的項目有不少已經實作或驗證，現況以 [README](../README.md) 與 [mvp-assumptions.md](mvp-assumptions.md) 為準。

> **2026-11-28 實測修正**（`validation/2026-11-28-mygo-team.json`）：
> - **快照的數值是百分比**，不是固定值。`SnapDef.statsMax` 的意義是「滿等時的百分比（萬分比）」，例：3100 = 31%。
> - 遊戲裡的「**特訓**」（1～5）= 本文的 `awakeCount`（`MasterMemberCardAwake`），決定等級上限；遊戲裡的「**覺醒**」（星星）= 本文的 `rank`（`MasterMemberCardRank`），決定隊長技能等級。下文 `OwnedCard.awakeCount` 請讀成「特訓」、`rank` 請讀成「覺醒」。
> - 角色等級加成是**固定值**（每級 +5，加在每項數值上），不是萬分比。
> - 實際的計算公式見 `src/engine/power.js` 與 `docs/mvp-assumptions.md` 的 B 區。

狀態：**草案**（2026-11-28），根據社群繁中版主資料（master-db-tc）的實際欄位設計，還沒有實測驗證。

## 設計原則

1. **定義和持有狀態分開**：卡片「是什麼」（來自遊戲主資料，所有人一樣）和玩家「練到哪」（等級、覺醒、突破）分開存。
2. **成長表獨立存放**：等級倍率、覺醒、突破都是共用的成長表，卡片只記住自己用哪一組。
3. **保留原始 ID**：每個欄位都能追溯回遊戲主資料，方便遊戲更新時比對。
4. **單位統一**：遊戲用萬分比（例如 `4086` = 40.86%），載入時就轉成小數，計算時不用再換算。
5. **代碼轉成有意義的名稱，但保留原始代碼**：例如 `type: "紅赤"`、`typeCode: 1`；還不知道意義的先保留代碼。

---

## 1. 卡片定義 `CardDef`（來源：`MasterMemberCard`）

```ts
CardDef {
  id: number                    // _id
  characterId: number           // _characterID
  bandId: number                // 由 MasterCharacter._bandID 推得
  rarity: "R" | "SR" | "SSR" | "BD"   // _rarity：2 / 3 / 4 / 20（推測，待確認）
  type: CardType                // _cardType：1～5（對應五種類型，名稱待確認）
  statsMax: { performance, technique, visual }   // _performancePowerMax 等（滿等、未覺醒、未突破）
  curves: {
    level: number               // _memberCardLevelGroup → MasterMemberCardLevel
    awake: number               // _memberCardAwakeGroup → MasterMemberCardAwake
    rank: number                // _memberCardRankGroup → MasterMemberCardRank
  }
  bestMusicTagIds: number[]     // _bestMusicTagIDs：🆕 擅長的歌曲標籤（可能有加成）
  skills: {
    leader: number              // _leaderSkillID
    live: number                // _liveSkillID
    gekisou: number             // _gekisouSkillID
  }
  releasedAt: string            // _startAt
}
```

## 2. Snap 定義 `SnapDef`（來源：`MasterSupportCard`）

```ts
SnapDef {
  id: number
  characterIds: number[]        // _characterIDs：🆕 一張 Snap 可以有 1～5 個角色
  rarity: "R" | "SR" | "SSR" | "特殊"  // _rarity：2 / 3 / 4 / 10（10 的意義待確認）
  type: CardType                // _cardType
  statsMax: { performance, technique, visual }
  curves: {
    level: number               // _supportCardLevelGroup → MasterSupportCardLevel
    rank: number                // _supportCardRankGroup → MasterSupportCardRank
  }
  supportSkills: number[]       // _supportSkillId01、_supportSkillId02（0 = 沒有）
  gekisouSupportSkills: number[]// _gekisouSupportSkillId01、02
  releasedAt: string
}
```

## 3. 成長表

```ts
LevelCurve  { group, level, statRate }          // MasterMemberCardLevel / MasterSupportCardLevel
                                                // 例：Lv1 = 0.4086（滿等數值的 40.86%）
AwakeCurve  { group, awakeCount, statBonus }    // MasterMemberCardAwake：每次覺醒 +0.025
CardRank    { group, rank, statBonus,           // MasterMemberCardRank（突破）
              leaderSkillLevel,                 //   突破決定隊長技能等級
              musicTypeBonus, musicTagBonus }   //   🆕 歌曲類型／標籤加成
SnapRank    { group, rank, limitLevel,          // MasterSupportCardRank
              skillLevels[], typeLinkBonus }    //   類型一致加成：rank2 = +5%、rank3 = +10%…
LevelLimit  { rarity, awakeCount, limitLevel }  // MasterMemberCardLevelLimit：覺醒決定等級上限
```

## 4. 玩家持有狀態

```ts
OwnedCard {
  cardId: number
  level: number
  awakeCount: number            // 1～5
  rank: number                  // 突破階段（隊長技能等級由這裡決定，不另外存）
  liveSkillLevel: number
  gekisouSkillLevel: number
}

OwnedSnap {
  snapId: number
  level: number
  rank: number                  // 決定等級上限、Snap 技能等級、類型一致加成
}
```

## 4b. 玩家帳號層級的狀態（🆕 2026-11-28 盤點後新增）

這些不屬於某張卡，而是整個帳號的養成，**會影響所有卡的數值**。詳見 [factor-checklist.md](factor-checklist.md)。

```ts
PlayerState {
  bandItemLevels: { [bandItemId]: number }      // 樂團道具，25 個（每個樂團 5 個）
  characterRanks: { [characterId]: number }     // 角色等級，26 人（總等級由加總推得）
  tgwCardRank: number                           // T.G.W CARD 等級（遊戲內部叫 VIP）
}
```

## 4c. 歌曲定義（🆕 需要的欄位，完整格式之後設計）

```ts
SongDef {
  id, bandIds[], musicType, bestMusicTagIds[],  // 歌曲類型／標籤加成要用
  charts: { easy, normal, hard, expert }        // 指向譜面
  gekisouMissions: number[]                     // 撃奏任務
}
```

## 5. 數值計算（假設，M1 要驗證）

```
卡片數值 = 滿等數值 × 等級倍率 × (1 + 覺醒加成 + 突破加成)
```

- 加成是相加還是相乘？四捨五入在哪一步？→ **要用模擬器上的實際數字對照**
- Snap 的數值怎麼併入成員？類型一致加成乘在哪？→ 待驗證

---

## 待確認問題

1. `_rarity` 的 20（卡片）和 10（Snap）是什麼？推測卡片 20 = BD。
2. `_cardType` 1～5 分別是哪個類型（紅赤、紺碧、翡翠、山吹、紫苑）？
3. 數值公式的加成方式和四捨五入。
4. **多角色 Snap**：多個角色是「任一在隊伍中」還是「全部在隊伍中」才有效果？
5. **歌曲標籤加成**：`_bestMusicTagIDs` 和突破表的 `_musicTagBonusRate` 怎麼運作？
6. 技能的資料格式（效果、條件、對象）另外設計，見之後的 `skill` 草案。
