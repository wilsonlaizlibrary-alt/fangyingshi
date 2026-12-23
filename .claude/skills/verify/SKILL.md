---
name: verify
description: 重新打包放映室手机版，确认 docs/ 和源代码一致，再用浏览器打开检查能不能用。改了 public/、web/、server/ 或依赖之后、提交前使用。
---

在仓库根目录执行：

```bash
[ -d node_modules ] || npm ci --ignore-scripts
node web/build.mjs docs
git status --short docs
node .claude/skills/verify/smoke.mjs docs
```

- `--ignore-scripts` 会跳过下载 ffmpeg，打包手机版用不到；要跑电脑版（`npm start`）时改用 `npm ci`。
- `git status` 列出的 `docs/` 变动要和这次改的源代码对得上，并一起提交。没改源代码却有变动，表示之前漏了打包或依赖版本变了，先弄清楚原因。
- `smoke.mjs` 用手机大小的画面打开首页、我的影片、设置，有程序错误、缺文件或空白页就会失败。它挡掉所有外部网络，所以首页没有片单是正常的。
- 它需要 Playwright。没装的话会直接说明，这时改用 `npx serve docs` 自己打开看，并在回报里写明没有自动检查。

改到播放、字幕、翻译时，这个检查不够，要实际放一部影片确认。`npm test` 目前没有测试文件，不能当作通过的依据。
