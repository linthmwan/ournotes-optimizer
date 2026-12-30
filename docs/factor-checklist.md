# 影響分數的因素：完整清單

> **2026-12-23 註：** 這份是 2026-11-28～30 的早期文件，之後沒有更新。標成「缺」「❌」「待驗證」的項目有不少已經實作或驗證，現況以 [README](../README.md) 與 [mvp-assumptions.md](mvp-assumptions.md) 為準。

建立日期：2026-11-28
目的：確保最佳化計算**沒有遺漏任何因素**。

## 怎麼保證不遺漏（三層防護）

1. **資料面：逐欄位盤點**
   把 253 個主資料表全部下載，逐一列出欄位，挑出所有跟數值、分數、加成有關的表（本文件）。
   規則：**相關資料表的每個欄位，不是對應到我們的資料格式，就是明確標記「忽略」並寫下理由。** 之後會寫成自動檢查腳本，遊戲更新多了新欄位或新表時會直接報警。
2. **對照競品**
   看現有工具要求玩家輸入什麼。例如 Goddess Sakiko 要求輸入「角色等級、樂團道具、T.G.W CARD」，這就幫我們找到了 T.G.W CARD 這個因素。
3. **實測兜底**
   - M1：算出的綜合力必須和遊戲畫面**完全一樣**。有任何差距，就代表漏了數值類的因素
   - M2：預測分數和實際分數比對。系統性的誤差代表漏了分數類的因素

---

## A. 綜合力（隊伍數值）

| # | 因素 | 資料表 | 玩家要輸入 | 資料格式 | 狀態 |
|---|---|---|---|---|---|
| A1 | 卡片滿等數值 | `MasterMemberCard` | — | ✅ CardDef | 已設計 |
| A2 | 卡片等級倍率 | `MasterMemberCardLevel` | 等級 | ✅ LevelCurve | 已設計 |
| A3 | 覺醒加成 | `MasterMemberCardAwake` | 覺醒次數 | ✅ AwakeCurve | 已設計 |
| A4 | 突破加成（數值） | `MasterMemberCardRank` | 突破階段 | ✅ CardRank | 已設計 |
| A5 | 等級上限 | `MasterMemberCardLevelLimit` | — | ✅ LevelLimit | 已設計（用來檢查輸入） |
| A6 | Snap 數值 | `MasterSupportCard`、`MasterSupportCardLevel` | Snap 等級 | ✅ SnapDef | 已設計 |
| A7 | Snap 類型一致加成 | `MasterSupportCardRank._cardTypeLinkBonusRate` | Snap 突破 | ✅ SnapRank | 已設計 |
| A8 | **樂團道具** | `MasterBandItem`、`MasterBandItemLevel`、`MasterBandItemSkillEffect` | 每個道具的等級（25 個） | ❌ **缺** | 要加進玩家狀態 |
| A9 | **角色等級** | `MasterCharacterRank._bonus`（每級 +5，最高 245） | 每個角色的等級（26 人） | ❌ **缺** | 要加進玩家狀態 |
| A10 | **角色總等級** | `MasterCharacterTotalRank._bonus`（最高 280） | 由角色等級加總推得 | ❌ **缺** | 要加進計算 |
| A11 | **T.G.W CARD**（遊戲內部叫 VIP） | `MasterVipRankBonus`（9 種加成類型） | T.G.W CARD 等級 | ❌ **缺** | 要確認哪種類型加數值 |
| A12 | 隊長技能（數值類） | `MasterLeaderSkillEffect` | 由突破決定等級 | ⏳ 技能格式未設計 | |
| A13 | Snap 技能（數值類） | `MasterSupportSkillEffect` | 由 Snap 突破決定等級 | ⏳ 技能格式未設計 | |

## B. 歌曲相關加成

| # | 因素 | 資料表 | 狀態 |
|---|---|---|---|
| B1 | **歌曲類型加成** | `MasterMemberCardRank._musicTypeBonusRate` × `MasterLiveMusic._musicType` | ❌ 缺，要加進 SongDef |
| B2 | **歌曲標籤加成** | `MasterMemberCardRank._musicTagBonusRate` × 卡片／歌曲的 `_bestMusicTagIDs` | ❌ 缺，要加進 SongDef |
| B3 | 歌曲的樂團 | `MasterLiveMusic._bandIDs` | ❌ 缺（撃奏アリーナ只能用該樂團的成員） |

## C. 分數計算

| # | 因素 | 資料表 | 狀態 |
|---|---|---|---|
| C1 | 計分常數 | `MasterLiveSettings.note_score_adjustment_factor = 3` | ✅ 已知 |
| C2 | 判定倍率 | `MasterLiveJudgementParameter` | ✅ 已知 |
| C3 | **音符類型倍率**：有些音符只有 10% 分數（推測是長押的中段、滑條的節點） | `MasterLiveNoteParameter` | ❌ 缺，要搭配譜面 |
| C4 | 連擊加成（兩種：500／400 combo 封頂） | `MasterLiveComboScoreBonus` | ⚠️ 要確認哪種情況用哪種 |
| C5 | Live 技能 | `MasterLiveSkillEffect`（70 筆） | ⏳ 技能格式未設計 |
| C6 | 技能發動時間點 | 譜面 `events.skills` | ⏳ 譜面格式未設計 |
| C7 | LIFE 對分數的影響？ | `MasterLiveSettings.note_score_life_onus_factor = 0.3` | ❓ 意義不明，要實測 |
| C8 | 輔助模式扣分 | `MasterLiveSettings.assist_score_percent = 90` | ✅ 已知（開輔助只拿 90%） |

## D. 撃奏

| # | 因素 | 資料表 | 狀態 |
|---|---|---|---|
| D1 | 撃奏技能 | `MasterGekisouSkillEffect` | ⏳ 技能格式未設計 |
| D2 | 撃奏 Snap 技能 | `MasterGekisouSupportSkillEffect`（1240 筆） | ⏳ |
| D3 | LUCK 基礎分與抽選 | `MasterLiveGekisouLuckBasePoint`、`MasterLiveGekisouLuckBonusLot` | ❌ 缺，**有隨機性** |
| D4 | LUCK 量表與 RUSH | `MasterLiveSettings`：量表上限 140、RUSH 70、RUSH 分數 +10% | ✅ 已知數值 |
| D5 | JUST 判定 | `gekisou_just_timing_skill_base_factor = 8`、`gekisou_judgement_accuracy_one_percent_ms = 3` | ✅ 未擴窗 ±2ms，擴窗以此相乘；畫面百分比每 3ms 少 1%，只供顯示（[gekisou.md](gekisou.md)）。`base_factor` 用於另一種效果（13001），目前沒有卡使用 |
| D6 | 撃奏任務與排名加成 | `MasterLiveMusic._gekisouMission1~3`、`MasterLiveGekisouRankingScoreBonus` | ❌ 缺 |

## E. 技能系統（共用，最複雜）

| # | 因素 | 資料表 | 狀態 |
|---|---|---|---|
| E1 | 效果類型（代碼） | 各 `*SkillEffect._skillEffectType`：隊長 8 種、Live 2 種、Snap 6 種、撃奏 7 種 | ❌ 代碼意義待解 |
| E2 | 發動條件 | `MasterSkillCondition`（32 種條件類型）、`MasterSkillConditionSet` | ❌ 代碼意義待解 |
| E3 | 累積條件 | `MasterSkillCumulativeCondition` | ❌ |
| E4 | 作用對象：可指定角色／樂團／類型／標籤／判定／歌曲類型／撃奏任務／技能類別 | `MasterSkillTarget` | ❌ |
| E5 | 觸發方式與時機 | `_skillTriggerType`、`_skillTriggerConditionGroup`、`_gekisouSupportSkillExecTiming` | ❌ |
| E6 | 效果階段 | `MasterSkillEffectSetting._phase` | ❌ |
| E7 | 次數限制、上限值 | `_effectLimitCount`、`_maxEffectValue`、`_effectExecuteLimitCount` | ❌ |

## F. 活動

| # | 因素 | 資料表 | 狀態 |
|---|---|---|---|
| F1 | 活動加成：依角色／樂團／類型／標籤／指定卡片或 Snap，加成值隨突破 1～5 變化 | `MasterEventEffect`（3 種加成類型） | ❌ 缺 |
| F2 | 活動 Pt 依分數等級 | `MasterLiveEventPoint`、`MasterChallengeLiveEventPoint` | ❌ 缺 |
| F3 | Live Boost 倍率 | `MasterLiveMusicBoostBonus` | ❌ 缺 |
| F4 | 分數等級門檻 | `MasterLiveScoreRank` | ❌ 缺 |

## G. 目前資料是空的（未來可能啟用）

| 因素 | 資料表 | 備註 |
|---|---|---|
| 回憶（Memory）系統 | `MasterMemoryMemberLevel`、`MasterMemoryMusic*`、`MasterMemorySupportLevel` | 繁中版目前 0 筆。日服可能已經有，**啟用後會是新的加成來源** |

## H. 確認不影響分數（忽略）

故事、轉蛋、商店、任務、登入獎勵、語音、背景、服裝、聊天、季票任務、離線獎勵、稱號（`MasterDegree` 只有圖片和條件，沒有加成欄位）、角色好感度（只有劇情和獎勵）。

## 對戰模式（之後再處理）

`MasterArenaSupportItemEffect`、`MasterArenaLeagueRegulation`、`MasterBattleLivePlace`：對戰的調整規則。

---

## 待確認問題（2026-11-28 實測後更新）

1. ~~「特訓」對應哪個欄位？~~ ✅ 遊戲「特訓」= `MasterMemberCardAwake`（決定等級上限），遊戲「覺醒」（星星）= `MasterMemberCardRank`（決定隊長技能等級）。兩者是獨立項目。
2. T.G.W CARD：✅ 類型 7 是綜合力加成（實測帳號 10%）；⏳ 實際等級沒抄到。
3. ~~角色等級加成的單位~~ ✅ **固定值**，每級 +5 加在每項數值上；角色總等級也是固定值（719 級 → +65）。
4. 兩種連擊加成類型分別用在什麼情況？⏳
5. A3（快照數值）：✅ 快照是**百分比**，以「卡片詳情頁數值 + 角色等級加成」為基數。
6. A7（屬性連結）：⚠️ 實測滿突破＋同屬性是 25%，表上最高 20%，多出 5% 推測是基礎值。
