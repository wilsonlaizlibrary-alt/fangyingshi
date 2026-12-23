# 放映室

找片、播放、字幕翻譯。同一份程式碼有兩個版本：

- **手機獨立版**（對外發布的）：`docs/` 由 GitHub Pages 直接當網站，**推到 main 就等於上線**。
- **電腦版**：`npm start`，在本機開 8686 埠，手機掃碼配對後使用。

## 容易出錯的地方

- **`docs/` 是打包結果，不要手改。** 改了 `public/`、`web/` 或 `server/` 之後，重跑 `node web/build.mjs docs`，和原始碼放在同一個提交裡。
- **`server/` 有一部分也會打包進手機版。** `web/build.mjs` 只把 config、net、img、library、ai、media 換成 `web/shim/` 的同名檔案，其餘（sources、subs、live、claude 等）兩版共用。改共用檔案時，不能用只有 Node 才有的功能；改被替換的六個檔案時，要看 `web/shim/` 那份需不需要一起改。
- 手機版的 API 在 `web/api.js`，名稱要和 `server/index.js` 的對應。
- 這是公開倉庫。金鑰、個人路徑、私人影片資訊都不能提交；`data/` 存著電腦版的設定和金鑰，已在 `.gitignore`。

## 產品界線

- 片源只用公開授權的（網際網路檔案館、維基共享資源）和使用者自己的影片；其他影片只給正版平台連結。
- 手機版沒有後台伺服器，不加會把使用者資料送出去的功能。唯一例外是使用者自己選用 Claude 翻譯時傳送字幕文字。
- 使用者自己填的金鑰只留在他的裝置上。

## 文字

- 介面、說明、註解一律用繁體中文、台灣用語（Wilson 2026-12-23）。提到 iPhone 或 Android 的按鈕時，用系統繁體介面上的字，例如「加入主畫面」。
- 有幾處簡體是故意留的，不要轉：`server/subs.js` 判斷簡繁的字表、`server/ai-worker.js` 給翻譯模型的提示句、`server/claude.js` 的簡體語言名稱。

提交前跑 `verify` skill。
