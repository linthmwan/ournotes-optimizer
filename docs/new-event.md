# 更新養成與推薦隊伍

## 活動換期或追加歌曲

在「活動模式」按 **更新活動**，保持分頁開啟。網頁版匯入卡庫前的歡迎頁也能更新。工作台會從 [Haneoka 台港澳服公開圖鑑](https://haneoka.com/intl/zh-TW/) 核對活動期間、卡片和快照、各級加成、技能、報酬、歌曲和評價門檻，下載新的譜面並核對判定數。更新後重新載入，按目前的卡庫重算推薦。活動中途追加歌曲，等圖鑑公布後再按一次。

- 本機版由工作台伺服器執行 `node tools/update-catalog.mjs`。使用 Node.js 22 以上，舊版伺服器須重啟。新版寫入 `web/data/`，替換掉的檔案備份在 `import/catalog-*/previous/`。
- GitHub Pages 版存入這台裝置、這個瀏覽器的 IndexedDB。其他裝置要各自更新。清除網站資料或關閉無痕瀏覽器會失去這份資料。網站改版時以新的內建資料為準。
- 按鈕只查公開資料，不會上傳帳號，也不會把新卡加入已匯入的持有清單。要同步自己的養成請使用 OtoNote。資料來源未提供的帳號成長曲線、計分係數和激奏賽程沿用內建版本。
- 來源缺漏、下載中斷、判定數不合或發現不支援的效果類型時，保留上一版。新的計分機制仍要更新程式。技能測試能用虛擬卡庫，無須為了驗證抽卡。

本期內容見[第 10 期新春活動](event-10.md)。

## 日常更新

在 OtoNote 下載台港澳服的養成 JSON 後，雙擊專案根目錄的 **`import-otonote.bat`**。需要 Node.js 20 以上及 Python 3。第一次開啟工作台時，請保留本機伺服器視窗。工作台若已經開著，請看更新完成後開啟的新分頁。手動改過的瀏覽器帳號可先在「帳號資料」匯出備份。

- 依最後修改時間選取使用者 Downloads 內最新的一份，可以是桌面匯出工具的 `ournotes-growth.json` 或 OtoNote 網站的 `otonote-personal-growth.json`，也包含 `(1)` 等副本。自訂位置、檔名或多帳號時，把指定的一份 JSON 拖到批次檔。工具無法判斷多份資料是否屬於同一位玩家。
- 接受第 1 版 `ournotes-growth-snapshot` 與 `otonote-personal-growth`。前者會確認台港澳服、匯出時間、五個已讀取區段、完整持有清單及養成欄位。匯出工具的 `complete: false` 可能表示未與遊戲畫面核對，因此逐一檢查 `coverage` 及欄位。累計經驗值及 T.G.W 點數依本機版本的門檻換算。
- `otonote-personal-growth` 是 OtoNote 網站的備份，已經是等級，不必換算。它沒有匯出時間，改用檔案的修改時間判斷新舊，也沒有各區段的讀取範圍。工具仍會檢查台港澳服、缺少的欄位、缺卡和等級倒退，但**無法確認**兩件事：舊備份重新下載或另存後，檔案時間會變新，內容沒有倒退就不會被擋下。網站若只同步了部分區段，其餘可能是先前的數值。匯出前請在 OtoNote 完整同步一次。
- 舊檔、錯服、未知卡片、缺漏或數值下降都會停止，並說明是哪一項。出現未知卡片時，先在「活動模式」按「更新活動」再匯入。工具不會偷偷換成更舊的檔案。錯服或缺資料時請重新匯出。若第一次匯入公開版，會略過與展示帳號的比較。
- 挑戰演出預設為 EXPERT、PERFECT 率 98%、消耗 1,600 pt。標記「△」表示沒有證明最佳。一般歌曲與活動曲目會另行重算，可能需要數分鐘。兩份總表必須與新帳號的指紋、曲目清單吻合才會一起套用。
- 只留下計分所需資料和匯出時間。帳號正本在 `validation/otonote-account.json`，本機工作台優先讀取 `import/local-presets/` 內的卡庫與總表，缺少的檔案才使用 `web/presets/` 的範例。只有帳號指紋相符的總表才適用。上次檔案留在 `import/refresh-日期-時間-*/previous/`，不會自動刪除。匯入失敗且還沒套用時，不會留下暫存資料夾。匯入失敗時請保留原始下載檔，再依錯誤訊息處理。不要把私人快照、個人預設檔或總表提交到公開倉庫。

## 新活動、主資料和指令

公開版的 `refresh.bat` 和 `import-otonote.bat` 都使用隨附的卡表、譜面與經驗值門檻。後者會自動開啟工作台。若要透過 `tools/update-data.mjs` 連線更新社群主資料及譜面，需要另備完整原始主資料工作區。

| 需求 | 指令 |
|---|---|
| 使用本機主資料更新帳號及兩份總表 | `node tools/refresh.mjs --skip-data` |
| 指定本機養成檔 | `node tools/refresh.mjs --skip-data --account "D:\My Files\growth.json"` |
| 只比較，不寫入 | `node tools/account-preview.mjs "D:\My Files\growth.json"` |
| 帳號沒變，使用現有主資料重算 | `node tools/refresh.mjs --skip-account --skip-data` |
| 用現有資料試算指定活動 | `node tools/refresh.mjs --skip-account --skip-data --event 9 --cost 1600 --perfect 0.98` |
| 只更新帳號和挑戰隊，保留舊總表 | `node tools/refresh.mjs --skip-data --no-tables` |

手動執行指令後，從工作台「帳號資料 → 載入我的帳號」套用。若有新活動規則警告，先核對遊戲加成、綜合力與結算數字。`--skip-capture` 保留為 `--skip-account` 的舊名稱。過往抄錄仍供歷史驗證，不會覆寫較新的 OtoNote 帳號。
