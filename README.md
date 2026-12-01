# Our Notes 組隊工作台

《BanG Dream! Our Notes》（繁中服）的非官方組隊工具：從你持有的卡片與快照，找出每首歌分數最高的隊伍，並說明為什麼。
參考對象：[holodori.best](https://holodori.best/tools/optimizer)（《hololive Dreams》的非官方資料庫與隊伍最佳化器）。

> 本專案為個人粉絲製作，與 Bushiroad 及《BanG Dream! Our Notes》官方無關，亦未獲官方授權。

![組隊工作台（1280×800）](docs/screenshots/workbench-1280-2026-11-28.png)

## 怎麼打開

1. 雙擊 **`start.bat`**：會開一個黑色視窗（本機伺服器 `tools/serve.py`），幾秒後瀏覽器自動打開 `http://127.0.0.1:8000/web/`。
2. 用完關掉黑色視窗即可。

- 需要 Python 3（這台電腦已安裝）。直接雙擊 `web/index.html` 打不開（瀏覽器不允許 `file://` 載入模組）。
- 伺服器只聽 127.0.0.1：同一個網路的其他裝置（手機、平板）連不到（D14）。
- 網址加 `?load=my-account` 會直接載入專案裡的帳號資料。
- 如果改了程式卻看到舊畫面：關掉黑色視窗、重新雙擊 `start.bat`（`serve.py` 會叫瀏覽器不要快取）。

## 有什麼功能

由上到下：

| 區塊 | 內容 |
|---|---|
| 左欄・選歌 | 100 首歌依「EXPERT・全 PERFECT 預估」排序；搜尋（按 `/`）、樂團篩選、上下鍵＋Enter。底部顯示總表是否過期，可直接「重新計算總表」（瀏覽器內約 25 秒） |
| 上方工具列 | 難度、PERFECT 率（80～100%）、技能發動時的 LIFE（影響 LIFE 條件型技能） |
| 分數摘要列 | 預估分數（120 種技能順序的平均）、範圍（最低～最高）、綜合力、與這首最佳隊的差距；資料不完整或有效果沒算進去時顯示警示。**進階：填實際判定數**（GREAT／GOOD／BAD／MISS、可選最大 COMBO）→ 改用斷連擊模型，範圍含「BAD／MISS 發生在哪裡」造成的差異（試算，實打 1 筆） |
| 隊伍 | 自動推薦的最佳 5 人＋快照（在模型內可證明最佳，D11）。每格可鎖卡／鎖快照後「重新編隊」；點卡或快照手動換（列出每個選項的分數差）；「回到推薦」「上一個隊伍」「清除鎖定」 |
| 分數機率分布 | 兩種檢視可切換：**逐一**（預設，120 種順序由低到高各一條，高度＝分數，縱軸不從 0 起）與**分布**（24 格直方圖）。點一條（或一格）→ 技能時間軸顯示那一種順序，青色＝時間軸目前的順序。**目標分數線可直接拖曳**（也可方向鍵微調、與輸入框同步），達成機率即時更新 |
| 為什麼是這隊 | 各成員貢獻（加總＝預估平均）、基礎／COMBO／技能佔比、綜合力九項明細、與第 2、3 名差在哪幾格（可一鍵套用） |
| 技能時間軸 | 一次看一種順序的甘特圖（D13）：最高／偏高／中間／偏低／最低、隨機抽一場、直方圖連動、手動對調「技能 1～5」的成員（點兩下、拖曳或鍵盤）。斜線＝被下一個技能截掉的秒數。下方 5×5 矩陣：誰排哪個位置最賺 |
| 養成建議 | 每個單步升級（演出技能、等級、特訓、覺醒、快照等級／突破、樂團道具、角色等級）後重新編隊的分數增益；這首歌（約 6 秒）或全曲目平均（預設 43 項約 2.5 分鐘，全部 191 項約 10 分鐘）。**試算、未實測、不含素材成本** |
| 存隊建議 | 遊戲只能存幾隊時，存哪 k 隊最划算（每首用其中最好的一隊，相對各自最佳隊損失多少）；「只看這隊的歌」「套用到這首」 |
| 計算明細 | 技能時段表、每位成員的綜合力計算（可對照遊戲的「綜合力明細」） |
| 帳號資料（右上） | 載入我的帳號／全卡池滿等、逐張編輯、匯入／匯出 JSON、上傳截圖或錄影到 `import/` |
| 活動模式（右上） | 本期活動（依日期自動選）與期間；目前隊伍每欄的 pt／獎章加成標籤（＝遊戲樂團確認畫面）、評價分布（D～SS）、每場活動 pt／獎章／挑戰 pt（加速 0～10 個）。**活動編隊**：目標選活動 pt、活動獎章或兩者各半，找每場期望報酬最高的隊伍（在背景執行緒算，沿用鎖定與 PERFECT 率；可證明最佳時會標示），並和目前的隊、分數最高隊、加成最高隊比較。全曲目排行來自 `web/presets/event-table.json`。帳號升級後要更新抄錄檔並重算 `event-table.json` |

![技能時間軸（1280）](docs/screenshots/timeline-1280-2026-11-28.png)

## 準到什麼程度

- **綜合力：誤差 0。** 28 支隊伍（27 支畫面抄錄＋1 支口述）＋10 組帶歌曲的樂團確認畫面（原本 6 組選歌對照＋〈Symbol III〉〈KiLLKiSS〉的母雞卡、〈春日影〉兩個版本的 MyGO 隊）；卡片詳情頁數值 73 張卡 219 個數值全部相等。
- **分數：16 場實打全部落在預測範圍內（無斷連擊 13 場，與平均差 −1.09～+1.82%；有 MISS 3 場）**（EXPERT Lv21～28；部分為口述）。〈KiLLKiSS〉整場錄影把單顆分數、技能時間、連擊表都逐顆驗證了；長押／guide 的中間點是 10%（D18）。
- **判定數：400 張譜面全部＝遊戲（master `fullComboCount`）。** 長押中間的 COMBO 判定由轉檔自己產生（D19，docs/combo-ticks.md）。
- **只有間接支持的：** 「每人各發動一次、順序隨機」與技能時間窗（D 區），沒有在畫面上逐一數過。
- **斷連擊（BAD／MISS）：** 一般模式**有**連擊加成，MISS 會讓它歸零：〈KiLLKiSS〉同隊三場的相對差只和這個假設相容（相對比較會消掉這首歌的偏差）；「MISS 只少一顆」與「沒有連擊加成」都不相容。判定分數%、斷 COMBO、LIFE 扣血來自 master data；斷了之後連擊重新累計是最自然的讀法。
- **活動 pt／活動道具：** 一般演出 5 場的每欄加成 %、pt、道具、挑戰 pt 全部＝遊戲（引擎 `src/engine/event.js`；活動編隊 `src/engine/event-optimize.js`；[docs/event.md](docs/event.md)）。活動隊（五首歌）的綜合力與綜合力詳情九項＝遊戲（2026-11-30 起 T.G.W 16，millsage 角色等級與樂團道具由綜合力詳情反推）。
- **還沒驗證的：** 判定型技能＋非全 PERFECT、HARD 以下、激奏舞台（暫停）、挑戰演出。（演出技能只有 SIMPLE／LIFE／判定三種，沒有 Luck／Combo 型。）

完整清單見 [docs/mvp-assumptions.md](docs/mvp-assumptions.md)；待辦與優先序見 [docs/next-steps.md](docs/next-steps.md)。計分公式的兩個關鍵（樂曲等級係數、換算音符數）參考 [empty-sekai/ournotes-deck](https://github.com/empty-sekai/ournotes-deck)（MIT OR Apache-2.0，D10）。

## 帳號資料怎麼更新

帳號資料的「正本」是 `validation/` 裡的抄錄檔；介面的「載入我的帳號」讀的是由它產生的 `web/presets/my-account.json`。

| 變動量 | 做法 |
|---|---|
| 少量（升了幾級、換了快照） | 直接在介面「帳號資料」抽屜改，自動存在這個瀏覽器。要留存請「匯出 JSON」，或口述給 Claude 改進抄錄檔 |
| 口述 | 告訴 Claude「某卡演出技能升到 Lv4」之類，Claude 改 `validation/*-raw.tsv`（註明「使用者口述、非畫面抄錄」）後重建 |
| 大量（拿到新卡、一次升很多） | 遊戲的「團員詳情」「快照詳情」截圖或錄影交給 Claude；可以用抽屜裡的「選擇檔案上傳」存進 `import/<日期>/`（只收 png、jpg、webp、mp4、mov、webm；單檔 500 MB、總量 5 GB） |

**需要抄的欄位：**

- **卡片**（`validation/2026-11-28-account-cards-raw.tsv`）：稀有度、屬性、角色、標題、Lv、Lv 上限、特訓、隊長技能 Lv（＝覺醒）、**演出技能 Lv**、激奏技能 Lv、表演／技巧／形象、綜合力。演出技能 Lv 沒填的卡會先當 Lv5 算，介面顯示「持有資料不完整」。
- **快照**（`validation/2026-11-28-account-snaps-raw.tsv`）：稀有度、標題、名稱、Lv、Lv 上限、表演％／技巧％／形象％、第一個演出支援 Lv。
- **角色等級**（25 位）與**樂團道具等級**（25 個）：目前在 `validation/2026-11-28-all-teams.json` 的 `observed.account`。
- **T.G.W CARD RANK**：目前 15（寫在 `tools/build-preset.mjs`）。

之後的變動（升級、新卡）另存成 `validation/<日期>-account-cards-raw.tsv`（只列看到的卡）與 `<日期>-account-levels.json`（樂團道具、角色等級、T.G.W），`tools/account-state.mjs` 依日期套用、舊的觀察值不動（例：2026-11-30、2026-12-01）。

**改完之後：** 依序執行下面兩行（或在介面左欄底部按「重新計算總表」，只存在瀏覽器）。總表過期時左欄底部會提示。

```powershell
node tools/build-preset.mjs
```

```powershell
node tools/build-song-table.mjs
```

活動期間另外重算活動模式的全曲目排行（約 20 分鐘）：

```powershell
node tools/build-event-table.mjs
```

抄錄檔的規則：觀察到的數字不覆蓋；有改正要在檔頭註明原值與原因。

## 已知限制

- 只算一般演出（自由 Live）；激奏舞台不算、不顯示。
- 技能發動順序隨機，實際打一場的分數會在範圍內浮動；兩支隊伍差距 < 2% 時打一場分不出高下。
- PERFECT 率 < 100% 用「其餘判定當 GREAT、保持連擊」的期望值近似；填了判定數時 GREAT／GOOD 平均分散、BAD／MISS 依位置算（位置未知 → 範圍）。分數分布、技能時間軸、為什麼是這隊仍不含斷連擊。
- 養成建議沒有素材成本，也沒實測。
- 歌名〈Mas?uerade Rhapsody Re?uest〉：資料來源本身就是問號（D12），維持原樣。
- 窄螢幕：900 px 以下疊成單欄、600 px 以下隊伍改一欄（375／768 px 實測沒有橫向捲動）。選卡／選快照彈窗與帳號資料抽屜有焦點陷阱（Tab 不會跑到背景、Esc 關閉、焦點回到原處）。上傳：500 MB 以下實測（介面 300 MB、伺服器 450 MB），超過上限在送出前擋下，中斷的上傳不留暫存檔。

## 專案結構

| 路徑 | 內容 |
|---|---|
| `start.bat` | 啟動本機伺服器並打開介面 |
| `tools/serve.py` | 本機伺服器：靜態檔（不快取）＋只收圖片／影片的上傳端點，只聽 127.0.0.1 |
| `import/` | 從介面上傳的截圖／錄影（第一次上傳時自動建立；不進 git） |
| `web/` | 介面（純 HTML + ES modules，沒有建置步驟）。`*-model.js` 是不碰 DOM、有測試的資料邏輯；`ui-*.js` 只負責畫 |
| `web/data/` | 由腳本產生的精簡資料（`game.json` + 400 個譜面摘要） |
| `web/presets/` | `my-account.json`（帳號資料）、`song-table.json`（全曲目總表）、`event-table.json`（活動模式的全曲目排行） |
| `src/engine/` | 計算引擎（綜合力、分數、最佳化、總表；瀏覽器與 Node 共用） |
| `tools/build-data.mjs` | 把 `data/raw/<版本>/` 轉成 `web/data/` |
| `tools/build-preset.mjs` | 由 `validation/` 產生 `web/presets/my-account.json` |
| `tools/build-song-table.mjs` | 由 `my-account.json` 產生 `song-table.json` |
| `tools/build-event-table.mjs` | 由 `my-account.json` 產生活動模式的全曲目排行 `event-table.json`（約 20 分鐘） |
| `validation/` | 遊戲畫面的實測抄錄與實打分數（不要覆蓋；要改格式另存新檔） |
| `data/raw/<版本>/` | 社群資料的原始備份（D8） |
| `docs/` | 文件；`docs/screenshots/` 是驗收截圖 |
| `tests/` | 測試（`node --test`） |

## 常用指令

```powershell
node --test
```

```powershell
node tools/build-data.mjs
```

更新遊戲資料：把新版本的 [master-db-tc](https://github.com/bandori-sirius/master-db-tc) JSON 與 [our-notes-chartdb](https://github.com/ryougishiiki/our-notes-chartdb) Release 放到 `data/raw/<新版本>/`（格式同現有資料夾），跑 `node tools/build-data.mjs`，再重建帳號資料與總表。不自己解密（D8）。

## 文件

| 文件 | 內容 |
|---|---|
| [docs/next-steps.md](docs/next-steps.md) | **待辦與建議優先序（下次開工先看這份）** |
| [docs/mvp-assumptions.md](docs/mvp-assumptions.md) | 所有假設與驗證狀態 |
| [docs/combo-ticks.md](docs/combo-ticks.md) | 長押中間 COMBO 判定的產生規則（400 張判定數＝遊戲；D19） |
| [docs/decisions.md](docs/decisions.md) | 已做出的決定與原因（D1～D14） |
| [docs/milestones.md](docs/milestones.md) | 里程碑與現況 |
| [docs/factor-checklist.md](docs/factor-checklist.md) | 影響分數的所有因素清單 |
| [docs/schema-draft.md](docs/schema-draft.md) | 資料格式草案 |
| [docs/game-mechanics.md](docs/game-mechanics.md) | 已知遊戲機制 |
| [docs/m0-findings.md](docs/m0-findings.md) | 資料來源調查結果 |

## 原則

1. **資料先處理好再開發算法**：包括遊戲資料，也包括自己實測的分數數據。
2. **計分公式要靠實測校準**：每個假設都要有實驗驗證；不確定的標成假設，解不出來的技能在介面上顯示「未支援」。
3. **不動已校準的係數、不改觀察值**：對不上時記錄下來查原因，不硬調。
