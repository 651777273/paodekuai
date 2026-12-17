# 音频素材

本项目音频分为两部分：牌桌拟音（纸牌、筹码与炸弹音效）基于标注为 [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/) 的开源采样重新混音；背景音乐为使用 **FlowMusic** 制作的器乐曲目。`qa/` 目录仅用于在本地存放原始素材与中间产物，不纳入项目版本库跟踪。

## 牌桌音效（CC0 1.0）

以下原始拟音素材在来源页面标注为 [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/)：

### 纸牌与筹码音效

纸牌与筹码采样取自 Kenney 的 [Casino Audio](https://kenney.nl/assets/casino-audio)，可通过 [cc0-sounds 镜像目录](https://cc0-sounds.exi.software/download/kenney_casinoaudio/) 获取。本地目录 `qa/audio-sources/casino/Audio/` 下需准备 `cardFan1.ogg`、`cardFan2.ogg`、`cardPlace1.ogg` 至 `cardPlace4.ogg`、`cardShove1.ogg` 至 `cardShove4.ogg`、`cardShuffle.ogg`、`cardSlide1.ogg` 至 `cardSlide8.ogg`、`chipLay1.ogg`、`chipLay2.ogg` 以及 `chipsStack3.ogg`。

### 炸弹音效

炸弹音效由 CC0 科幻音效与纸牌录音叠层合成，其底层采样取自 Kenney 的 [Sci-fi Sounds](https://kenney.nl/assets/sci-fi-sounds) 中的 `lowFrequency_explosion_000.ogg`，可经由 [GitHub 镜像文件](https://raw.githubusercontent.com/shoemoney/commander-in-chief/main/assets/cc0_extra/sfx_scifi/lowFrequency_explosion_000.ogg) 下载。开发者使用 `ffmpeg` 将其解码为 `qa/audio-sources/impact.wav`，再经短裁、EQ 调整并与上述纸牌录音混合而成。

## 背景音乐（FlowMusic）

背景音乐均由 **FlowMusic** 制作（非 CC0 第三方采样），以 `-20 LUFS` 响度标准化、44.1 kHz 立体声 192 kbps MP3 导出，并在首尾加入极短柔和淡入淡出以消除循环接缝爆音：

- 默认曲目（曲目 ID `coffee-house`）：`audio/coffee-house.mp3` — **午后手冲**（艺人：`FlowMusic`，原始母带：`qa/flowmusic/coffee-house.m4a`）
- 扩展曲库（由 `audio/bgm/library.json` 配置并经 Vite glob 加载 `audio/bgm/*.mp3`）：
  - `audio/bgm/window-breeze.mp3` — **窗边微风**（艺人：`FlowMusic`）
  - `audio/bgm/bamboo-shadows.mp3` — **竹影茶席**（艺人：`FlowMusic`）
  - `audio/bgm/late-table-glow.mp3` — **夜桌微光**（艺人：`FlowMusic`）
  - `audio/bgm/neon-cruise.mp3` — **霓虹夜航**（艺人：`FlowMusic`，原始母带：`qa/flowmusic/neon-cruise.m4a`）
  - `audio/bgm/jiangnan-rain.mp3` — **雨落江南**（艺人：`FlowMusic`，原始母带：`qa/flowmusic/jiangnan-rain.m4a`）

## 本地重建

- 重建牌桌音效（`tools/mix-table-audio.py`）：需安装 `numpy`、`scipy` 和 `ffmpeg`，并按上述路径放齐 `qa/audio-sources/` 内的 CC0 原始素材。
- 重建三首 FlowMusic 背景音乐（`tools/mix-background.py`）：仅依赖 Python 标准库与 `ffmpeg`，处理 `qa/flowmusic/coffee-house.m4a`、`qa/flowmusic/neon-cruise.m4a` 与 `qa/flowmusic/jiangnan-rain.m4a`，分别输出至 `audio/coffee-house.mp3`、`audio/bgm/neon-cruise.mp3` 与 `audio/bgm/jiangnan-rain.mp3`。

```bash
python tools/mix-table-audio.py
python tools/mix-background.py
node offline.mjs
```
