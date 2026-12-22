# 更新養成與推薦隊伍

## 日常更新

在 OtoNote 下載台港澳服的養成 JSON 後，雙擊專案根目錄的 **`import-otonote.bat`**。需要 Node.js 20 以上及 Python 3。第一次開啟工作台時，請保留本機伺服器視窗。工作台若已經開著，請看更新完成後開啟的新分頁。手動改過的瀏覽器帳號可先在「帳號資料」匯出備份。

- 依最後修改時間選取使用者 Downloads 內的 `ournotes-growth.json` 或 `ournotes-growth (1).json` 等副本。自訂位置、檔名或多帳號時，把指定的一份 JSON 拖到批次檔。工具無法判斷多份資料是否屬於同一位玩家。
- 匯入只接受第 1 版 `ournotes-growth-snapshot`，確認台港澳服、匯出時間、五個已讀取區段、完整持有清單及養成欄位。匯出工具的 `complete: false` 可能表示未與遊戲畫面核對，因此逐一檢查 `coverage` 及欄位。累計經驗值及 T.G.W 點數依本機版本的門檻換算。
- 舊檔、錯服、未知卡片、缺漏或數值下降都會停止。工具不會偷偷換成更舊的檔案。錯服或缺資料時請重新匯出。若第一次匯入公開版，會略過與展示帳號的比較。
- 挑戰演出預設為 EXPERT、PERFECT 率 98%、消耗 1,600 pt。標記「△」表示沒有證明最佳。一般歌曲與活動曲目會另行重算，可能需要數分鐘。兩份總表必須與新帳號的指紋、曲目清單吻合才會一起套用。
- 只留下計分所需資料和匯出時間。帳號正本在 `validation/otonote-account.json`，本機工作台優先讀取 `import/local-presets/` 內的卡庫與總表，缺少的檔案才使用 `web/presets/` 的範例。只有帳號指紋相符的總表才適用。上次檔案留在 `import/refresh-*/previous/`。匯入失敗時請保留原始下載檔，再依錯誤訊息處理。不要把私人快照、個人預設檔或總表提交到公開倉庫。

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
