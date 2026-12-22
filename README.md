# 放映室

找片、播放、自动字幕翻译，在手机浏览器里独立运行，不需要电脑。

**打开：https://wilsonlaizlibrary-alt.github.io/fangyingshi/**

- iPhone（iOS 26 以上）：用 Safari 打开，点「分享」→「添加到主屏幕」
- 安卓：用 Chrome 打开，点「安装」

## 内容来源

只使用公开授权的影片（互联网档案馆的电影馆藏、维基共享资源）和你自己的影片。其他影片只提供正版平台的链接。

## 隐私

影片、观看进度和设置都存在你自己的手机里，没有后台服务器。选用 Claude 翻译时，字幕文字会传给 Claude。

## 开发

`docs/` 是打包好的网站，由源代码产生：

    npm ci
    node web/build.mjs docs

## 使用的开源项目

mediabunny（含基于 FFmpeg libavcodec 的 AC-3 / AAC 扩展）、Transformers.js、ONNX Runtime Web、OpenCC、思源宋体；语音模型 Whisper，翻译模型 OPUS-MT。各自依其原授权使用。
