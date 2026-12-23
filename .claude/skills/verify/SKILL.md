---
name: verify
description: 重新打包放映室手機版，確認 docs/ 和原始碼一致，再用瀏覽器開啟檢查能不能用。改了 public/、web/、server/ 或依賴之後、提交前使用。
---

在倉庫根目錄執行：

```bash
[ -d node_modules ] || npm ci --ignore-scripts
node web/build.mjs docs
git status --short docs
node .claude/skills/verify/smoke.mjs docs
```

- `--ignore-scripts` 會跳過下載 ffmpeg，打包手機版用不到；要跑電腦版（`npm start`）時改用 `npm ci`。
- `git status` 列出的 `docs/` 變動要和這次改的原始碼對得上，並一起提交。沒改原始碼卻有變動，表示之前漏了打包或依賴版本變了，先弄清楚原因。
- `smoke.mjs` 用手機大小的畫面開啟首頁、我的影片、設定，有程式錯誤、缺檔案或空白頁就會失敗。它擋掉所有外部網路，所以首頁沒有片單是正常的。
- 它需要 Playwright。沒裝的話會直接說明，這時改用 `npx serve docs` 自己開啟看，並在回報裡寫明沒有自動檢查。

改到播放、字幕、翻譯時，這個檢查不夠，要實際放一部影片確認。`npm test` 目前沒有測試檔案，不能當作通過的依據。
