# 放映室

找片、播放、自動字幕翻譯，在手機瀏覽器裡獨立執行，不需要電腦。

**開啟：https://wilsonlaizlibrary-alt.github.io/fangyingshi/**

- iPhone（iOS 26 以上）：用 Safari 開啟，點「分享」→「加入主畫面」
- Android：用 Chrome 開啟，點「安裝」

## 內容來源

只使用公開授權的影片（網際網路檔案館的電影館藏、維基共享資源）和你自己的影片。其他影片只提供正版平台的連結。

## 隱私

影片、觀看進度和設定都存在你自己的手機裡，沒有後台伺服器。選用 Claude 翻譯時，字幕文字會傳給 Claude。

## 開發

`docs/` 是打包好的網站，由原始碼產生：

    npm ci
    node web/build.mjs docs

## 使用的開源專案

mediabunny（含基於 FFmpeg libavcodec 的 AC-3 / AAC 擴充套件）、Transformers.js、ONNX Runtime Web、OpenCC、思源宋體；語音模型 Whisper，翻譯模型 OPUS-MT。各自依其原授權使用。
