# 用 OtoNote 更新配隊

## 網頁版（手機、電腦）

1. 在[組隊工作台](https://linthmwan.github.io/ournotes-optimizer/web/)按「匯入 OtoNote → 1. 開啟 OtoNote」。請保留工作台分頁。
2. 在 [OtoNote 我的養成](https://ournotes.stonebg.cn/global/zh-CN/my-growth/)選台港澳服，登入並同步「卡庫與養成檔案」。確認儲存後按「匯出養成備份」。
3. 回到工作台按「2. 匯入養成 JSON」，選取下載的 `otonote-personal-growth.json`。也支援桌面匯出工具產生的 `ournotes-growth.json`。

工作台會讀取團員卡、快照、角色等級、樂團道具及 T.G.W，重配目前歌曲，接著重算一般歌曲總表。登入由 OtoNote 網站處理。工作台在瀏覽器內處理檔案，沒有上傳卡庫到 GitHub。要更新進度時請重新匯出及選檔。網頁版不會啟動電腦程式，也不會重算完整活動總表。

## Windows 本機版

### 首次設定

1. 安裝 Python 3.10 以上及 Node.js 20 以上，下載並解壓[工作台](https://github.com/linthmwan/ournotes-optimizer/archive/refs/heads/main.zip)。
2. 下載 [OtoNote 匯出工具 v0.2.0-alpha.2](https://github.com/stonesver/ournotes-growth-exporter/releases/tag/v0.2.0-alpha.2) 的 Windows x64 版，完整解壓至專案中，使啟動檔位於 `import/OtoNote-v0.2.0-alpha.2/ournotes-growth-windows-x64/launcher.py`。請保留原始檔案，勿將個人備份放入工具安裝目錄。

### 登入並重算

1. 雙擊專案根目錄的 `start.bat`，保留執行視窗。工作台只在這台電腦的 127.0.0.1 上運作。
2. 按「OtoNote 本機登入」。在另開的 OtoNote 本機頁面選台港澳服，用支援的 BHK 信箱密碼登入並讀取養成。登入可能使原遊戲連線中斷，建議先完成演出並退出遊戲。
3. 無須手動下載或選取檔案。工作台會核對資料，重算挑戰隊伍、一般歌曲總表與活動總表，再套用新帳號。請等候完成訊息。

OtoNote 在本機處理帳密並連線至遊戲服務，工作台不接收密碼。同步結果會留在本機專案的 `validation` 和 `web/presets` 目錄。原始養成 JSON 暫存於工作目錄外，正常結束時清除。請勿將個人資料提交到 Git。若遇到舊檔、缺卡或等級倒退，工具會停止更新。要換帳號，請改用另一份乾淨的專案。

## 帳號資料保存

兩個版本的瀏覽器儲存空間各自獨立。匯入或同步養成會取代目前卡庫及鎖定條件。若想保留手動修改，請先在「帳號資料」匯出備份。
