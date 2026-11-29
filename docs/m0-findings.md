# M0 調查結果：遊戲檔案

調查日期：2026-11-28
環境：MuMu Player（Android 15，Google Play 版），透過 ADB 讀取，**不需要 root**。

## 遊戲套件

| 項目 | 值 |
|---|---|
| 套件名 | `com.bilibili.sirius`（這個地區的版本由 bilibili 代理） |
| 版本 | 1.2.0（versionCode 104） |
| 引擎 | Unity（IL2CPP）+ Addressables |
| 資料位置 | `/sdcard/Android/data/com.bilibili.sirius/files/`（總共約 2.9 GB） |

> ⚠️ 這是 bilibili 代理的版本，卡片、活動的進度可能和日服或你 iPad 上玩的伺服器不同，之後要確認。

## 資料夾與加密狀態

| 資料夾 | 內容 | 數量／大小 | 加密 |
|---|---|---|---|
| `Master/` | 主資料表（卡片、技能、歌曲、計分參數…） | 254 個 `.bin`，3.2 MB | 🔒 **有加密** |
| `EncryptedBundles/` | 卡片圖、**譜面**、Snap、劇情等 | 4,910 個 bundle，1.9 GB | 🔒 **有加密** |
| `Addressables/` | 影片、語音、Live2D、試聽音樂 | 919 個檔案，940 MB | ✅ 標準 UnityFS，**但沒有我們要的資料** |

**判斷 Master 有加密的依據：**
- 熵值約 7.9～7.98 bits/byte（接近完全隨機；明文資料通常遠低於這個值）
- 254 個檔案中有 253 個的大小剛好是 16 的倍數（區塊加密的特徵）
- 每個檔案的前 48 bytes 完全相同（推測是固定金鑰加密相同的檔頭，未驗證）
- 找不到任何可讀的字串

**譜面的位置：** `EncryptedBundles/..._live_assets_live_musicscore_{歌曲ID}_{歌曲ID}_{難度}_...bundle`
- 歌曲 ID 從 0007 到 0097 左右，難度後綴 00～03（應該是 4 種難度）
- 都在加密資料夾裡

## 結論

**觸發 M0 停損點：主資料和譜面都有加密。** 要不要繼續，需要正式決定（見 decisions.md D7）。

## 不解密也拿得到的收穫：資料表名稱

光是檔名就透露了遊戲的資料結構，可以直接拿來設計我們的資料格式（M1）。

### 卡片（成員）
- `MasterMemberCard`、`MasterMemberCardLevel`、`MasterMemberCardLevelLimit`、`MasterMemberCardRank`、`MasterMemberCardAwake`、`MasterMemberCardAwakeResource`
- → 卡片有**等級表**、**等級上限**、**稀有度／階級**、**覺醒**四個維度

### Snap（推測遊戲內部叫 SupportCard）
- `MasterSupportCard`、`MasterSupportCardLevel`、`MasterSupportCardRank`
- `MasterSupportSkill`、`MasterSupportSkillEffect`
- `MasterGekisouSupportSkill`、`MasterGekisouSupportSkillEffect`

### 技能
- 隊長：`MasterLeaderSkill`、`MasterLeaderSkillEffect`
- Live：`MasterLiveSkill`、`MasterLiveSkillEffect`
- 撃奏：`MasterGekisouSkill`、`MasterGekisouSkillEffect`
- 共用：`MasterSkillCondition`、`MasterSkillConditionSet`、`MasterSkillCumulativeCondition`、`MasterSkillTarget`、`MasterSkillLevelResource`（52 KB，最大的技能表）、`MasterSkillEffectSetting`
- → **技能的「條件」和「對象」是獨立的資料表**，可以組合。我們的資料格式也應該把 效果／條件／對象 拆開

### 計分相關
- `MasterLiveComboScoreBonus`：**連擊加成是查表的**，不是公式
- `MasterLiveJudgementParameter`、`MasterLiveJudgementTiming`、`MasterLiveNoteParameter`
- `MasterLiveSettings`、`MasterLiveScoreRank`
- `MasterLiveGekisouLuckBasePoint`、`MasterLiveGekisouLuckBonusLot`：撃奏 LUCK 的基礎分和抽選表
- `MasterLiveGekisouRankingScoreBonus`

### 歌曲
- `MasterLiveMusic`、`MasterLiveMusicScore`（每首歌每個難度的資訊）、`MasterLiveMusicBoostBonus`

### 🆕 之前不知道的加成來源
- `MasterBandItem`、`MasterBandItemLevel`、`MasterBandItemSkillEffect`：**樂團道具**，有等級、有效果，類似前作的「區域道具」
- `MasterBandRank`、`MasterBandTypeRank`：樂團等級、樂團類型等級，**可能也有數值加成**
- `MasterCharacterRank`、`MasterCharacterTotalRank`：角色等級，可能有加成
- `MasterMemoryMusic*`、`MasterMemoryMemberLevel`：回憶相關，用途不明

→ 這些都要加進 `game-mechanics.md` 的待確認清單。

### 活動
- `MasterEvent`、`MasterEventEffect`、`MasterEventPickUpCard`（活動加成卡）
- `MasterLiveEventPoint`、`MasterChallengeLiveEventPoint`、`MasterGekisouLiveRankingEventPoint`

## 社群既有資源（2026-11-28 搜尋，GitHub API 確認）

### 資料
| 專案 | 內容 | 最後更新 | 授權 |
|---|---|---|---|
| [bandori-sirius/master-db-tc](https://github.com/bandori-sirius/master-db-tc) | **繁中版（台港澳）主資料，JSON 格式**。檔名和我們在模擬器上看到的 `Master*.bin` 完全對應（包含 bilibili 專屬的 `MasterBili*`） | 2026-11-27 | 未標示 |
| [ryougishiiki/our-notes-chartdb](https://github.com/ryougishiiki/our-notes-chartdb) | 從官方 CDN 產生的**譜面資料庫**（正規化後的譜面資料） | 2026-11-27 | 未標示 |
| [haneoka.org](https://haneoka.org/intl/en/)（[haneoka-gakuen/haneoka](https://github.com/haneoka-gakuen/haneoka)） | 粉絲資料庫：歌曲、卡片、劇情、活動，涵蓋日服、國際、中文、韓文版 | 2026-11-27 | 待確認 |
| [elfi00zt/OurNotesDataBase](https://github.com/elfi00zt/OurNotesDataBase) | 日文非官方資料庫網站 | 2026-11-20 | 未標示 |

> 搜尋結果中的 `haneoka-gakuen/ournotes-masterdata`（日服 + 國際版解碼主資料）目前回傳 404，可能已改名、轉私人或被下架。

### 社群資料的完整程度（2026-11-28 實際下載檢查）

**master-db-tc（主資料）：完整解碼。**
- 253 / 254 個資料表，只少了 `MasterManifest`（索引檔，不需要）
- 版本 `master 83001eae…`、resources `1.2.0.100.b79e3879`、app 1.2.0、伺服器 TW/HK/MO，**跟模擬器上的版本完全一致**
- 每次遊戲更新都會自動跟進（GitHub Actions，最近一次 11/27）
- 欄位名稱完整保留，例如 `_performancePowerMax`、`_leaderSkillID`、`_skillEffectType`、`_activationTimeSecond`
- 資料量：卡片 85 張、Snap 88 張、譜面 400 個（100 首 × 4 難度）
- **唯一的缺口：** 列舉值是數字（例如效果類型 `1000`、`2000`、`15000`，條件類型 `1000`～`8000`），代表什麼意思要自己對照 `MasterText` 的說明文字或實測找出來

**從資料直接確認的計分參數：**
| 參數 | 值 | 意義 |
|---|---|---|
| `note_score_adjustment_factor` | 3 | 跟前作的「綜合力 × 3 / 總音符數」架構一致 |
| 判定倍率 | 230% / 100% / 80% / 50% / 0% | 推測依序是 JUST（撃奏）、PERFECT、GREAT、GOOD、BAD、MISS |
| 連擊加成 | 每 10 combo +1%，最多 +30% | 兩種類型：500 combo 封頂、400 combo 封頂 |
| 卡片等級 | `MasterMemberCardLevel` 每級的倍率（Lv1 = 4086…） | 數值 = 滿等數值 × 等級倍率 |
| 覺醒加成 | 每次覺醒 +250（0 / 250 / 500 / 750 / 1000） | 單位待確認（可能是萬分比） |
| LIFE | 基礎 1000，危險線 300 | |

**our-notes-chartdb（譜面）：完整解碼，有預先建好的檔案可以下載。**
- GitHub Releases 提供預先建好的譜面資料庫（約 2 MB），伺服器 `intl`，資源版本 `1.2.0.100.b79e3879`，**跟繁中版主資料同一版**
- 涵蓋 100 首歌、400 個譜面
- 每個音符都有時間點（`timeMs`）、類型、位置；**還有技能發動事件（`events.skills`）**
- 每個欄位都標了可信度：音符時間、類型等是 `CONFIRMED`；技能、fever 等是 `CANDIDATE`（保留原始值，但意義還沒完全確定）
- 程式碼授權：MPL-2.0（只涵蓋他們的程式碼，不代表遊戲資料本身可以自由散布）

### 已經存在的隊伍最佳化工具（競品）
| 工具 | 說明 |
|---|---|
| [Goddess Sakiko](https://sekiguchi-sechi.github.io/goddess-sakiko/)（舊名 awano-lab） | 目的別最適編成：自由 Live、活動 Pt、挑戰、撃奏 Live。自稱預測誤差：自由／挑戰 ±3%，撃奏 ±8% |
| [SPICA 編成シミュレーター](https://spica.wiki/ournotes/group-sim) | 攻略網站功能：最佳 5 人、Snap 分配、隊長、**技能發動順序** |
| [OurNotes-Calc](https://puru-0520.github.io/OurNotes-Calc/) | 活動 Pt 計算機 |

## 原始檔案存放
- 從模擬器複製的 `Master/` 加密檔，暫時放在 Claude 的暫存資料夾，**沒有放進專案**。
