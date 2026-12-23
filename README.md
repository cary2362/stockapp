# 股票帳 v2（PWA + Firebase）

台股交易記帳網頁 App：手續費／證交稅自動計算、平均成本或先進先出、已實現損益與報酬率、股票水位、持有時間、月報表、Excel 匯入、備份。
可在三星手機「加到主畫面」當 App 使用，沒網路也能記帳，連線後自動同步。

## 檔案

| 路徑 | 用途 |
|---|---|
| `index.html`, `css/`, `js/`, `icons/`, `manifest.webmanifest`, `sw.js` | App 本體（放上 GitHub Pages 的就是這些） |
| `js/config.js` | **Firebase 設定填這裡**（`null` = 本機模式） |
| `js/calc.js` | 手續費、損益、報酬率的計算規則 |
| `js/io.js` | 匯入（舊版試算表、券商 Excel/CSV、備份）與備份下載 |
| `data/stocks.json` | 股票代碼→名稱對照表（證交所、櫃買中心公開資料；上市、上櫃、興櫃、ETF） |
| `firestore.rules` | 資料庫安全規則（貼到 Firebase 主控台） |
| `migration/` | 從舊版 Google 試算表下載的資料（**不會**上傳 GitHub） |
| `legacy-gas/` | 舊版 GAS 程式（**不會**上傳 GitHub） |
| `serve.ps1` | 本機測試：`.\serve.ps1` 後開 http://localhost:5173 |

## 一、設定 Firebase（新專案 stockapp，約 10 分鐘）

1. https://console.firebase.google.com →「建立專案」→ 名稱 `stockapp` → Google Analytics 關掉。
2. **Authentication** →「開始使用」→「登入方式」→ 啟用 **Google** → 選支援電子郵件 → 儲存。
3. **Firestore Database** →「建立資料庫」→ 位置 `asia-east1 (台灣)` →「以正式版模式啟動」。
   建好後到「規則」分頁，把 `firestore.rules` 的內容整個貼上 →「發布」。
4. 齒輪「專案設定」→ 下方「你的應用程式」→ `</>`（網頁）→ 暱稱 `stockapp`，**不用**勾 Hosting → 註冊。
   把畫面上 `const firebaseConfig = { ... }` 整段複製給 Claude。
5. 「Authentication → 設定 → 授權網域」新增 `cary2362.github.io`。

## 二、放上 GitHub Pages

在 Claude 這邊說「發佈」，會建立 repo `stockapp`、推上去並開啟 Pages：
`https://cary2362.github.io/stockapp/`

## 三、搬舊資料

1. 打開舊版股票帳的 Google 試算表 →「檔案 → 下載 → Microsoft Excel (.xlsx)」，存到 `migration/`。
2. 在電腦開啟新網址 → Google 登入 →「設定」→「匯入資料 → 選擇檔案」→ 選剛剛的 .xlsx。
3. 會顯示「偵測到舊版股票帳試算表」→ 勾「一併套用設定」→ 匯入。重複匯入不會變兩份。

## 四、裝到手機

Chrome / Samsung Internet 開網址 → 選單 →「加到主畫面／安裝應用程式」。

## 更新網站

改完 commit + push；並把 `sw.js` 的 `CACHE`、`index.html` 裡 `app.css?v=` 和 `app.js?v=`、`js/app.js` 的 `VERSION` 這四個版本號一起 +1，手機和電腦才不會新舊檔案混用。

## 和舊版的差異

- 同一天的交易用 `seq` 記住輸入順序（舊版靠試算表列順序），先買後賣才不會算錯。
- 債券 ETF（00 開頭、B 結尾）證交稅預設 0（目前免徵），可在設定調整。
- 新增：報酬率（每筆賣出、每檔股票、每月、全年、持有區段）、勝率、備份下載／還原。
- 修正：股票水位超過 100% 時警戒線位置、手機轉向時圖表重畫。
- 介面：手機底部分頁列、右下角新增鈕（往下滑時縮成小圓鈕）、新增交易從底部滑出（往下拖或按返回鍵關閉）、交易明細可搜尋並按日分組、點月份卡片直接看當月明細、刪除可復原；深淺色與玻璃／經典風格在設定頁切換。
- 總覽：大卡右邊的圓環是股票水位（填了操作本金才會出現，點一下看明細）；各檔明細平常收合；說明文字收在「？」裡；點一檔股票會放大成明細卡，裡面的交易可以直接點開編輯。
- 隱藏金額：點大卡上的眼睛，所有分頁的金額和股數變成 ••••（報酬率、水位的 % 照常顯示），只記在這台裝置。正在輸入的新增／編輯表單不會隱藏。
- 動畫：累計損益逐位滾動、存檔後大卡邊框的光、頂部膠囊提示、曲線上滑動看當天累計、切換鈕的白底滑動。系統設定「減少動態效果」時自動關閉。
