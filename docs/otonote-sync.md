# 用 OtoNote 更新線上配隊

[開啟線上工作台](https://linthmwan.github.io/ournotes-optimizer/web/) · 台港澳服，非官方工具。第一次開啟預設為全卡池，匯入後才是你的卡庫。

## 手機與電腦免安裝

1. 按「同步 OtoNote → 開啟 OtoNote」，進入[我的養成](https://ournotes.stonebg.cn/global/zh-CN/my-growth/)。
2. 選台港澳服並在 OtoNote 網站登入，同步「卡庫與養成檔案」，確認儲存後按「匯出養成備份」。使用網頁同步時，登入資料由 OtoNote 網站處理。
3. 回工作台按「匯入養成 JSON」，從手機「檔案」或「下載」選取 `otonote-personal-growth.json`，就會自動配隊。下次要同步新進度，需重新匯出並選檔。

## 直接匯入

按「同步 OtoNote → 匯入養成 JSON」，選取 OtoNote 的 `ournotes-growth.json`。瀏覽器會讀取團員卡、快照、角色等級、樂團道具及 T.G.W，立即重配目前歌曲，接著重算一般歌曲總表。手動匯入不會產生完整活動總表，可在活動模式選擇單曲編隊。

## Windows 自動同步

目前支援 OtoNote 匯出工具可登入的台港澳服 BHK 信箱密碼帳號。其他區服、單用 Google 登入及其他類型的 Bilibili 帳號尚未驗證。登入遊戲前請先完成演出並關閉遊戲，避免同時登入。

1. 初次使用先安裝 Python 3.10 以上及 Node.js 20 以上，下載並解壓[本專案](https://github.com/linthmwan/ournotes-optimizer/archive/refs/heads/main.zip)。
2. 下載 [OtoNote 匯出工具 v0.2.0-alpha.2](https://github.com/stonesver/ournotes-growth-exporter/releases/tag/v0.2.0-alpha.2) 的 Windows x64 壓縮檔。解壓後應能找到 `import/OtoNote-v0.2.0-alpha.2/ournotes-growth-windows-x64/launcher.py`。請保留原始檔案，不要把養成檔放在這個資料夾。
3. 雙擊專案根目錄的 `sync-online.bat`，保留執行視窗。開啟的是 GitHub Pages，電腦上的工具只監聽 127.0.0.1 的 8000 埠。
4. 按「同步 OtoNote → 連接同步工具」，允許彈出視窗，確認後在 OtoNote 選港澳台服並登入、讀取養成。無須再下載 JSON。若已開啟同步工具，可直接從這一步開始。
5. 保留工作台和同步視窗。工具核對資料後會重算一般及活動總表，可能需要數分鐘。結果會自動回到線上分頁。結束後可關掉執行視窗。

## 資料與限制

密碼只在 OtoNote 輸入。匯出工具會連到登入和遊戲服務。組隊工作台不會把養成檔、計分資料或配隊結果上傳至 GitHub。瀏覽器會在這個網站的本機儲存空間保留帳號和隊伍，請避免在共用電腦上操作，或用完後清除網站資料。

同步工具會暫存原始 JSON，完成後自動清理。計分資料和兩份總表會保留在專案的 validation 和 web/presets 目錄。請勿把個人資料提交至 Git。工具會比對上次同步的帳號，遇到較舊的快照、缺卡或等級倒退會停止。換帳號時請使用另一份乾淨的專案資料夾。

工作台匯入會替換瀏覽器目前的卡庫及鎖定條件。要保留手動修改，請先用「帳號資料 → 匯出 JSON」備份。
