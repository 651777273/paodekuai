# 音频素材

来源页面将以下原始音频素材标注为 [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/)。`qa/` 目录仅用于在本地存放下载的原始素材与中间产物，不纳入项目版本库跟踪。

## 纸牌与筹码音效

纸牌与筹码采样取自 Kenney 的 [Casino Audio](https://kenney.nl/assets/casino-audio)，可通过 [cc0-sounds 镜像目录](https://cc0-sounds.exi.software/download/kenney_casinoaudio/) 获取。本地目录 `qa/audio-sources/casino/Audio/` 下需准备 `cardFan1.ogg`、`cardFan2.ogg`、`cardPlace1.ogg` 至 `cardPlace4.ogg`、`cardShove1.ogg` 至 `cardShove4.ogg`、`cardShuffle.ogg`、`cardSlide1.ogg` 至 `cardSlide8.ogg`、`chipLay1.ogg`、`chipLay2.ogg` 以及 `chipsStack3.ogg`。

## 炸弹音效

炸弹音效由 CC0 科幻音效与纸牌录音叠层合成，其底层采样取自 Kenney 的 [Sci-fi Sounds](https://kenney.nl/assets/sci-fi-sounds) 中的 `lowFrequency_explosion_000.ogg`，可经由 [GitHub 镜像文件](https://raw.githubusercontent.com/shoemoney/commander-in-chief/main/assets/cc0_extra/sfx_scifi/lowFrequency_explosion_000.ogg) 下载。开发者使用 `ffmpeg` 将其解码为 `qa/audio-sources/impact.wav`，再经短裁、EQ 调整并与上述纸牌录音混合而成。

## 背景音乐

背景音乐改编自 OatCog 的 [Coffee House Bump](https://opengameart.org/content/coffee-house-bump)。将原始文件 [little_cafe_0.wav](https://opengameart.org/sites/default/files/little_cafe_0.wav) 下载保存为 `qa/audio-sources/coffee.wav`，经过剪辑、循环衔接与降音量处理后，导出为同源项目音频文件。

## 本地重建

运行重建脚本前，需先在本地安装 `numpy`、`scipy` 和 `ffmpeg`，并按上述路径放齐 `qa/audio-sources/` 内的原始素材，随后依次执行以下命令重新生成牌桌音效、背景音乐及离线包。

```bash
python tools/mix-table-audio.py
python tools/mix-background.py
node offline.mjs
```
