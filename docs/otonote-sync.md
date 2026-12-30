# 用 OtoNote 更新配隊

## 網頁版（手機、電腦）

1. 在[組隊工作台](https://linthmwan.github.io/ournotes-optimizer/web/)按「匯入 OtoNote → 1. 開啟 OtoNote」。請保留工作台分頁。
2. 在 [OtoNote 我的養成](https://ournotes.stonebg.cn/global/zh-CN/my-growth/)選台港澳服，登入並同步「卡庫與養成檔案」。確認儲存後按「匯出養成備份」。
3. 回到工作台按「2. 匯入養成 JSON」，選取下載的 `otonote-personal-growth.json`。也支援桌面匯出工具產生的 `ournotes-growth.json`。

工作台會讀取團員卡、快照、角色等級、樂團道具及 T.G.W，重配目前歌曲，接著重算一般歌曲總表。登入由 OtoNote 網站處理。工作台在瀏覽器內處理檔案，沒有上傳卡庫到 GitHub。要更新進度時請重新匯出及選檔。開啟「活動模式 → 推薦歌曲」後，瀏覽器會在背景完整搜尋，依進度逐首顯示結果。卡庫有變動時會自動重算。

## 本機版（Windows x64、Apple Silicon Mac）

### 首次設定

1. 準備 Python 3 及 Node.js 20 以上，下載並解壓[工作台](https://github.com/linthmwan/ournotes-optimizer/archive/refs/heads/main.zip)。
2. **Windows x64** 可直接啟動工作台。首次按「OtoNote 本機登入」時，工作台會從 GitHub 下載 [OtoNote 匯出工具 v0.2.0-alpha.2](https://github.com/stonesver/ournotes-growth-exporter/releases/tag/v0.2.0-alpha.2)（約 20 MB），核對 SHA-256 後解壓到專案的 `import/OtoNote-v0.2.0-alpha.2/`。之後會重用並驗證已安裝的檔案。若無法連線到 GitHub，可先把官方 `ournotes-growth-windows-x64.zip` 放在上述目錄，再按一次登入。若已有損壞的 `ournotes-growth-windows-x64` 資料夾，請先將它移到其他位置。
3. **Apple Silicon Mac** 請從同一發行頁下載 `ournotes-growth-macos-arm64.zip`，完整解壓到 `import/OtoNote-v0.2.0-alpha.2/`，啟動檔在 `ournotes-growth-macos-arm64/OurNotesGrowth`。

### 繁中登入頁（選用）

將同一發行版本的 `ournotes-growth-source.zip` 解壓到 `import/OtoNote-v0.2.0-alpha.2/`。在專案根目錄用 Python 3.12 建立獨立環境並安裝發行版依賴。登入頁會沿用工作台的配色，並直接使用發行包內建的應用設定。

```sh
python3.12 -m venv import/OtoNote-v0.2.0-alpha.2/theme-env
import/OtoNote-v0.2.0-alpha.2/theme-env/bin/python -m pip install --only-binary :all: -r import/OtoNote-v0.2.0-alpha.2/ournotes-growth-source/requirements.txt
```

Windows 使用 `py -3.12` 建立環境，並以 `theme-env\Scripts\python.exe` 執行安裝指令。

### 登入並更新帳號

1. 在 Windows 雙擊專案根目錄的 `start.bat`。在 Mac 於專案根目錄執行 `python3 -B tools/serve.py --open-local`。保留伺服器視窗，工作台只在這台電腦的 127.0.0.1 上運作。
2. 按「OtoNote 本機登入」。在另開的 OtoNote 本機頁面選台港澳服，用支援的 BHK 信箱密碼登入並讀取養成。登入可能使原遊戲連線中斷，建議先完成演出並退出遊戲。
3. 養成讀取完成後回到工作台。工作台會核對並套用帳號資料，再用新卡庫推薦目前歌曲。需要整份排行時，可從工作台重新計算，或依[更新說明](new-event.md)重算完整總表。

OtoNote 在本機處理帳密並連線至遊戲服務，工作台不接收密碼。同步結果保存在本機的 `validation/otonote-account.json` 與 `import/local-presets/`，兩處均由 Git 忽略。每台電腦第一次使用時各自登入，拉取程式更新時不會同步私人卡庫。原始養成 JSON 暫存於工作目錄外，正常結束時清除。請勿將個人資料提交到 Git。若遇到舊檔、缺卡或等級倒退，工具會停止更新，工作台會顯示原因。出現卡表沒有的新卡時，先在「活動模式」按「更新活動」再同步。要換帳號，請改用另一份乾淨的專案。

## 不登入，改用檔案更新本機版

把網站匯出的 `otonote-personal-growth.json` 存到「下載」資料夾，雙擊 `import-otonote.bat`，或直接把檔案拖上去。檢查項目與限制見[更新說明](new-event.md)。

## 帳號資料保存

兩個版本的瀏覽器儲存空間各自獨立。匯入或同步養成會取代目前卡庫及鎖定條件。若想保留手動修改，請先在「帳號資料」匯出備份。
