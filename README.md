# Our Notes 組隊工作台

《BanG Dream! Our Notes》（繁中服）的非官方組隊工具：從你持有的卡片與快照，找出每首歌分數最高的隊伍，並說明為什麼。
參考對象：[holodori.best](https://holodori.best/tools/optimizer)（《hololive Dreams》的非官方資料庫與隊伍最佳化器）。

> 本專案為個人粉絲製作，與 Bushiroad 及《BanG Dream! Our Notes》官方無關，亦未獲官方授權。

![組隊工作台（1280×800）](docs/screenshots/workbench-1280-2026-11-28.png)

## 激奏舞台與活動組隊

在[激奏舞台](docs/gekisou.md)選樂團及歌曲，分別試算總分優先與挑戰優先的隊伍。拖曳角色和快照到中央可更換隊長。滑過卡面能查看技能和目前生效的樂團加成。活動模式也可以手動換卡，比較活動 pt 和獎章變化。

**挑戰演出**先找活動 pt 和獎章都拿滿的隊伍，再比較 120 種技能順序的平均分。選「活動模式 → 推薦歌曲 → 挑戰演出」可看每首的平均分和收益，展開明細可看最低與最高分。只有兩項都達上限且搜尋完成，才會標示「收益與平均分均已證明最佳」。切歌時，同一支推薦隊的站位固定，快照跟著團員移動。

活動換期時，進入「活動模式」按 **更新活動**。工作台會核對公開資料並保留目前卡庫。網頁版只更新目前的瀏覽器，本機版會寫入專案。詳見[更新說明](docs/new-event.md)與[新春活動的技能和試算範圍](docs/event-10.md)。

## 使用 OtoNote 更新帳號

- **[網頁版](https://linthmwan.github.io/ournotes-optimizer/web/)**　在手機或電腦按「匯入 OtoNote」，前往 OtoNote 登入並匯出養成備份，再回工作台選取 JSON。匯入後會自動配隊。
- **Windows 與 Apple Silicon Mac 本機版**　啟動工作台，按「OtoNote 本機登入」並在獨立的本機頁面讀取養成。工作台會自動更新帳號並推薦目前歌曲。初次使用請看[安裝與操作說明](docs/otonote-sync.md)。

## 本機工作台

1. 在 Windows 雙擊 **`start.bat`**。在 Mac 於專案根目錄執行 `python3 -B tools/serve.py --open-local`。本機伺服器會啟動並在瀏覽器開啟 `http://127.0.0.1:8000/web/`。Windows x64 首次按「OtoNote 本機登入」會自動下載並驗證匯出工具（約 20 MB），需先安裝 Node.js 20 以上。
2. 保持伺服器執行，使用完畢可在終端機按 Ctrl+C 或關閉視窗。

- 需要 Python 3。直接雙擊 `web/index.html` 打不開（瀏覽器不允許 `file://` 載入模組）。
- 伺服器只聽 127.0.0.1：同一個網路的其他裝置（手機、平板）連不到（D14）。
- 網址加 `?load=my-account` 會直接載入專案裡的帳號資料。
- 如果改了程式卻看到舊畫面，可重新啟動本機伺服器並重新整理瀏覽器。

## 有什麼功能

在「一般組隊」選歌後，到「編隊結果」查看五名團員和快照。點團員可換卡，點「技能詳情」可查看技能與快照效果。展開下方的「分數分布與達標機率」、「技能時間軸」或「計算明細」查看細節。要比較替代隊伍或升級效果，請切換到「隊伍比較」或「養成建議」。

| 區塊 | 內容 |
|---|---|
| 左欄・選歌 | 曲目依「EXPERT・全 PERFECT 預估」排序；搜尋（按 `/`）、樂團篩選、上下鍵＋Enter。底部顯示總表是否過期，可直接「重新計算總表」（瀏覽器內約 25 秒） |
| 演出設定 | 選擇難度、PERFECT 率（80～100%）和技能發動時的 LIFE。窄螢幕上按「演出設定」展開選項。 |
| 分數摘要列 | 預估分數（120 種技能順序的平均）、範圍（最低～最高）、綜合力、與這首最佳隊的差距；資料不完整或有效果沒算進去時顯示警示。**進階：填實際判定數**（GREAT／GOOD／BAD／MISS、可選最大 COMBO）→ 改用斷連擊模型，範圍含「BAD／MISS 發生在哪裡」造成的差異（試算，實打 1 筆） |
| 隊伍 | 自動推薦的最佳 5 人＋快照（在模型內可證明最佳，D11）。每格可鎖卡／鎖快照後「重新編隊」；點卡或快照手動換（列出每個選項的分數差）；「回到推薦」「上一個隊伍」「清除鎖定」 |
| 分數機率分布 | 兩種檢視可切換：**逐一**（預設，120 種順序由低到高各一條，高度＝分數，縱軸不從 0 起）與**分布**（24 格直方圖）。點一條（或一格）→ 技能時間軸顯示那一種順序，青色＝時間軸目前的順序。**目標分數線可直接拖曳**（也可方向鍵微調、與輸入框同步），達成機率即時更新 |
| 隊伍比較 | 各成員貢獻（加總＝預估平均）、基礎／COMBO／技能佔比、綜合力九項明細、與第 2、3 名差在哪幾格（可一鍵套用） |
| 技能時間軸 | 一次看一種順序的甘特圖（D13）：最高／偏高／中間／偏低／最低、隨機抽一場、直方圖連動、手動對調「技能 1～5」的成員（點兩下、拖曳或鍵盤）。斜線＝被下一個技能截掉的秒數。下方 5×5 矩陣：誰排哪個位置最賺 |
| 養成建議 | 每個單步升級（演出技能、等級、特訓、覺醒、快照等級／突破、樂團道具、角色等級）後重新編隊的分數增益；這首歌（約 6 秒）或全曲目平均（項數依帳號而定，介面會列出項數與預估時間；前 3 名隊伍相關的項目約數分鐘，全部單步升級約十多分鐘）。**試算、未實測、不含素材成本** |
| 存隊規劃 | 遊戲只能存幾隊時，存哪 k 隊最划算（每首用其中最好的一隊，相對各自最佳隊損失多少）；「只看這隊的歌」「套用到這首」 |
| 計算明細 | 技能時段表、每位成員的綜合力計算（可對照遊戲的「綜合力明細」） |
| 帳號資料（右上） | 載入我的帳號／全卡池滿等、逐張編輯、匯入／匯出 JSON、OtoNote 匯入說明 |
| 激奏舞台 | 同團五人可搭配不同樂團的快照。分別設定「總分優先」與「挑戰優先」的三區名次，試算包含 BONUS 的總分。 |
| 活動模式（右上） | 「推薦歌曲」依目前卡庫與活動，在背景完整搜尋每首 EXPERT 的活動 pt 與獎章最佳隊。進度條顯示已完成的譜面數，完成一首就更新排行。相同卡庫、活動和資料版本可重用計算結果。「活動 pt」歌單依活動 pt、獎章、平均分由高到低排序。「活動獎章」及「兩者兼顧」先比獎章，再比活動 pt 和平均分。一般演出按全 PERFECT、120 種技能順序的期望報酬比較，另有挑戰演出、試煉樂曲與 SKIP。 |
| 兩者兼顧 | 選「自動推薦」會依目前卡庫和活動，將保留的 pt 比例與可取得的獎章比例各算一半，找出最划算的整數百分比並套用。也可「手動設定」最多可少拿多少 pt（預設 5%，範圍 0～100%）。「推薦歌曲」以已開放 EXPERT 曲目的最高期望報酬為基準。「自選歌曲」只看本曲在相同鎖定與 PERFECT 率下的最高期望報酬。 |

![技能時間軸（1280）](docs/screenshots/timeline-1280-2026-11-28.png)

## 準到什麼程度

- **綜合力：誤差 0。** 28 支隊伍（27 支畫面抄錄＋1 支口述）＋10 組帶歌曲的樂團確認畫面（原本 6 組選歌對照＋〈Symbol III〉〈KiLLKiSS〉的母雞卡、〈春日影〉兩個版本的 MyGO 隊）；卡片詳情頁數值 73 張卡 219 個數值全部相等。
- **分數：16 場實打全部落在預測範圍內（無斷連擊 13 場，與平均差 −1.09～+1.82%；有 MISS 3 場）**（EXPERT Lv21～28；部分為口述）。〈KiLLKiSS〉整場錄影把單顆分數、技能時間、連擊表都逐顆驗證了；長押／guide 的中間點是 10%（D18）。
- **判定數：428 張譜面（107 首 × 4 難度）全部＝遊戲（master `fullComboCount`）。** 長押中間的 COMBO 判定由轉檔自己產生（D19，docs/combo-ticks.md）。
- **只有間接支持的：** 「每人各發動一次、順序隨機」與技能時間窗（D 區），沒有在畫面上逐一數過。
- **斷連擊（BAD／MISS）：** 一般模式**有**連擊加成，MISS 會讓它歸零：〈KiLLKiSS〉同隊三場的相對差只和這個假設相容（相對比較會消掉這首歌的偏差）；「MISS 只少一顆」與「沒有連擊加成」都不相容。判定分數%、斷 COMBO、LIFE 扣血來自 master data；斷了之後連擊重新累計是最自然的讀法。
- **活動 pt／活動道具：** 一般演出 5 場的每欄加成 %、pt、道具、挑戰 pt 全部＝遊戲（引擎 `src/engine/event.js`；活動編隊 `src/engine/event-optimize.js`；[docs/event.md](docs/event.md)）。活動隊（五首歌）的綜合力與綜合力詳情九項＝遊戲（2026-11-30 起 T.G.W 16；角色等級 25 位與樂團道具 25 個在 2026-12-01／12-02 有畫面抄錄，原本由綜合力詳情反推的 millsage 等級得到證實）。2026-12-01 的推薦隊三支、挑戰演出兩場的 pt／獎章也＝遊戲。
- **還沒驗證的：** 判定型技能＋非全 PERFECT、HARD 以下、激奏舞台的 LUCK 挑戰（COMBO 五場、JUST 兩場已對過實打，見 [docs/gekisou.md](docs/gekisou.md)）。挑戰演出與試煉樂曲的綜合力、每場計算在 12 月做過實打對照，但紀錄檔不在這份版本庫（見 [docs/decisions.md](docs/decisions.md) 文末），這裡無法重現。（演出技能只有 SIMPLE／LIFE／判定三種，沒有 Luck／Combo 型。）

完整清單見 [docs/mvp-assumptions.md](docs/mvp-assumptions.md)；待辦與優先序見 [docs/next-steps.md](docs/next-steps.md)。計分公式的兩個關鍵（樂曲等級係數、換算音符數）參考 [empty-sekai/ournotes-deck](https://github.com/empty-sekai/ournotes-deck)（MIT OR Apache-2.0，D10）。

## 帳號資料怎麼更新

1. 在 OtoNote 匯出台港澳服養成 JSON，存到 Windows 的「下載」資料夾。
2. 雙擊 **`import-otonote.bat`**。預設讀取最近下載的 `ournotes-growth.json` 或帶編號的副本。改過檔名或位置時，直接將檔案拖上去。
3. 帳號檢查、挑戰隊伍及全曲目重算通過後，自動開啟已載入新帳號的工作台。請保留伺服器視窗。

在不同電腦使用時，請各自登入或匯入養成。執行 `git pull` 後重新啟動工作台即可使用新版程式。

需要 Node.js 及 Python 3。只用本機卡表，不必開 MuMu 或提供登入憑證。若另有瀏覽器手動編輯，更新前請先匯出。活動換期、出現未知卡片或需要更新主資料時，見 [更新說明](docs/new-event.md)。

## 已知限制

- 激奏舞台僅試算同團編隊，名次由使用者設定。實戰名次與得分會受配對和演出表現影響。
- 技能發動順序隨機，實際打一場的分數會在範圍內浮動；兩支隊伍差距 < 2% 時打一場分不出高下。
- PERFECT 率 < 100% 用「其餘判定當 GREAT、保持連擊」的期望值近似；填了判定數時 GREAT／GOOD 平均分散、BAD／MISS 依位置算（位置未知 → 範圍）。分數分布、技能時間軸、為什麼是這隊仍不含斷連擊。
- 養成建議沒有素材成本，也沒實測。
- 歌名〈Mas?uerade Rhapsody Re?uest〉：資料來源本身就是問號（D12），維持原樣。
- 窄螢幕：900 px 以下按「選歌」開啟歌單，660 px 以下隊伍改為直列表。選卡／選快照彈窗與帳號資料抽屜有焦點陷阱（Tab 不會跑到背景、Esc 關閉；關閉或按 Esc 時焦點回到原處，選定卡片後焦點目前會掉到頁面開頭）。上傳：500 MB 以下實測（介面 300 MB、伺服器 450 MB），超過上限在送出前擋下，中斷的上傳不留暫存檔。

## 專案結構

| 路徑 | 內容 |
|---|---|
| `start.bat` | 啟動本機伺服器並打開介面 |
| `import-otonote.bat`、`refresh.bat` | 離線匯入並重新配隊。公開版兩者都使用隨附的主資料，見 [更新說明](docs/new-event.md) |
| `tools/update-data.mjs` | 抓新的社群主資料與譜面、轉檔，列出新活動／新卡／新快照／新歌，檢查新活動有沒有引擎沒見過的東西（`--check` 只看有沒有新版） |
| `tools/serve.py` | 本機伺服器：只提供首頁、`web/`、`src/` 與三個卡庫網址（不快取），其餘路徑一律 404；另有只收圖片／影片的上傳端點，只聽 127.0.0.1 |
| `import/` | 從介面上傳的截圖／錄影（第一次上傳時自動建立；不進 git） |
| `web/` | 介面（純 HTML + ES modules，沒有建置步驟）。`*-model.js` 是不碰 DOM、有測試的資料邏輯；`ui-*.js` 只負責畫 |
| `web/data/` | 由腳本產生的精簡資料（`game.json` + 428 個譜面摘要） |
| `web/presets/` | 本機工作台首次啟動使用的公開範例帳號、歌曲總表與活動總表（網頁版不含這個資料夾，要自己匯入養成） |
| `import/local-presets/` | 本機登入與離線匯入產生的個人卡庫和總表。每台電腦各自儲存，Git 不會同步。 |
| `src/engine/` | 計算引擎（綜合力、分數、最佳化、總表；瀏覽器與 Node 共用） |
| `tools/build-data.mjs` | 把 `data/raw/<版本>/` 轉成 `web/data/` |
| `tools/build-preset.mjs` | 由 `validation/` 的抄錄重建公開範例 `web/presets/my-account.json`。本機有 OtoNote 快照時要加 `--example` 才會執行；個人卡庫由 `refresh.bat` 產生到 `import/local-presets/` |
| `tools/build-song-table.mjs` | 由公開範例 `my-account.json` 產生 `song-table.json`。`web/presets/` 裡不是範例時會拒絕執行；個人卡庫的總表由 `refresh.bat` 產生到 `import/local-presets/` |
| `tools/build-event-table.mjs` | 由公開範例 `my-account.json` 產生活動模式的全曲目排行 `event-table.json`（多核心平行，8 核心約 3 分鐘；`--jobs N`、`--out 路徑`），同樣只接受範例 |
| `tools/haneoka.mjs` | 主資料來源：把 Haneoka 公開 API 的資料放回 `Master*.json` 的格式（`update-data.mjs` 用） |
| `tools/challenge-teams.mjs` | 挑戰演出的推薦隊：現在的活動（或 `--event ID`）每首挑戰樂曲優先取滿 pt 和獎章，同收益取最高平均分（預設條件見 [docs/new-event.md](docs/new-event.md)） |
| `validation/` | 遊戲畫面的實測抄錄與實打分數（不要覆蓋；要改格式另存新檔） |
| `data/raw/<版本>/` | 公開版僅收錄來源說明 |
| `docs/` | 文件；`docs/screenshots/` 是驗收截圖 |
| `tests/` | 工作台、計算引擎與本機服務測試 |

## 常用指令

```powershell
node --test "tests/*.test.mjs"
python -B -m unittest discover -s tests -p "test_*.py"   # Mac 請用 python3
```

Mac 與 Linux 請把 `python` 換成 `python3`。

```powershell
node tools/build-data.mjs
```

```powershell
node tools/update-data.mjs
```

公開版附帶轉換過的遊戲資料與養成門檻。需要完整原始主資料的開發指令只適用於另有資料來源的本機工作區。

## 文件

| 文件 | 內容 |
|---|---|
| [docs/next-steps.md](docs/next-steps.md) | **待辦與建議優先序（下次開工先看這份）** |
| [docs/new-event.md](docs/new-event.md) | **新活動開始時的操作步驟**：從更新資料、更新帳號到拿到一般演出與挑戰演出的編隊 |
| [docs/mvp-assumptions.md](docs/mvp-assumptions.md) | 所有假設與驗證狀態 |
| [docs/combo-ticks.md](docs/combo-ticks.md) | 長押中間 COMBO 判定的產生規則（判定數全部＝遊戲；D19 當時 400 張，現在 428 張） |
| [docs/decisions.md](docs/decisions.md) | 已做出的決定與原因（D1～D19；D20～D23 的紀錄還沒補進來，見文末） |
| [docs/milestones.md](docs/milestones.md) | 里程碑與現況 |
| [docs/factor-checklist.md](docs/factor-checklist.md) | 影響分數的所有因素清單 |
| [docs/schema-draft.md](docs/schema-draft.md) | 資料格式草案 |
| [docs/game-mechanics.md](docs/game-mechanics.md) | 已知遊戲機制 |
| [docs/m0-findings.md](docs/m0-findings.md) | 資料來源調查結果 |

## 原則

1. **資料先處理好再開發算法**：包括遊戲資料，也包括自己實測的分數數據。
2. **計分公式要靠實測校準**：每個假設都要有實驗驗證；不確定的標成假設，解不出來的技能在介面上顯示「未支援」。
3. **不動已校準的係數、不改觀察值**：對不上時記錄下來查原因，不硬調。
