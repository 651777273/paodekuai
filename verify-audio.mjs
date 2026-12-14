import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const GAME_URL = process.env.GAME_URL || pathToFileURL(path.resolve('跑得快.html')).href;
const isHttp = /^https?:\/\//i.test(GAME_URL);
await fs.mkdir('qa', { recursive: true });

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--disable-webgl'],
});

const pageErrors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();

  if (!isHttp) {
    const allowedDir = path.resolve(path.dirname(new URL(GAME_URL).pathname));
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (!url.startsWith('file://')) return route.abort('blockedbyclient');
      const reqPath = path.resolve(new URL(url).pathname);
      return reqPath.startsWith(allowedDir) ? route.continue() : route.abort('blockedbyclient');
    });
  }

  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.addInitScript(() => {
    window.__audioProbe = {
      bgmStarts: 0,
      sfxStarts: 0,
      activeBgms: new Set(),
      maxConcurrentBgm: 0,
      hasAudioData: false,
      recStartTs: 0,
    };

    const probe = window.__audioProbe;
    const origStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      const dur = this.buffer ? this.buffer.duration : 0;
      const isBgm = Boolean(this.loop && dur > 45);
      if (isBgm) {
        probe.bgmStarts += 1;
        probe.activeBgms.add(this);
        if (probe.activeBgms.size > probe.maxConcurrentBgm) {
          probe.maxConcurrentBgm = probe.activeBgms.size;
        }
        this.addEventListener('ended', () => probe.activeBgms.delete(this), { once: true });
      } else if (dur > 0) {
        probe.sfxStarts += 1;
      }
      return origStart.apply(this, args);
    };

    const origStop = AudioBufferSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.stop = function (...args) {
      probe.activeBgms.delete(this);
      return origStop.apply(this, args);
    };

    const taps = new WeakMap();
    const origConnect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (dest, ...rest) {
      const res = origConnect.call(this, dest, ...rest);
      const ctx = this.context;
      if (ctx && dest === ctx.destination) {
        let tap = taps.get(ctx);
        if (!tap) {
          const streamDest = ctx.createMediaStreamDestination();
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          const chunks = [];
          const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : 'audio/webm';
          const recorder = new MediaRecorder(streamDest.stream, { mimeType: mime });
          recorder.ondataavailable = (e) => {
            if (e.data && e.data.size > 0) chunks.push(e.data);
          };
          tap = { streamDest, analyser, recorder, chunks, started: false, hookedNodes: new WeakSet() };
          taps.set(ctx, tap);
          window.__activeAudioTap = tap;
        }
        if (!tap.hookedNodes.has(this)) {
          tap.hookedNodes.add(this);
          origConnect.call(this, tap.streamDest);
          origConnect.call(this, tap.analyser);
        }
        if (!tap.started && tap.recorder.state === 'inactive') {
          tap.started = true;
          probe.recStartTs = performance.now();
          tap.recorder.start(200);
        }
      }
      return res;
    };

    window.__sampleAudioLevel = () => {
      const tap = window.__activeAudioTap;
      if (!tap) return 0;
      const buf = new Uint8Array(tap.analyser.fftSize);
      tap.analyser.getByteTimeDomainData(buf);
      let peak = 0;
      for (let i = 0; i < buf.length; i++) {
        const d = Math.abs(buf[i] - 128);
        if (d > peak) peak = d;
      }
      if (peak > 1) probe.hasAudioData = true;
      return peak;
    };

    window.__finalizeRecording = async () => {
      const tap = window.__activeAudioTap;
      if (!tap || tap.recorder.state === 'inactive') return null;
      await new Promise((resolve) => {
        tap.recorder.onstop = resolve;
        tap.recorder.stop();
      });
      const blob = new Blob(tap.chunks, { type: tap.recorder.mimeType || 'audio/webm' });
      const buf = await blob.arrayBuffer();
      return {
        bytes: Array.from(new Uint8Array(buf)),
        durationMs: performance.now() - probe.recStartTs,
      };
    };
  });

  await page.goto(GAME_URL, { waitUntil: 'domcontentloaded' });

  const dialog = page.locator('#mix-dialog');

  if (isHttp) {
    // 在线版可选小分支：不登录，仅校验大厅混音器与真实BGM启动
    const lobby = page.locator('#modal-multiplayer');
    await lobby.waitFor({ state: 'visible', timeout: 10000 });

    await page.locator('#mix-lobby').click();
    await dialog.waitFor({ state: 'visible' });
    assert.equal(await dialog.evaluate((el) => el.open), true, 'mix-dialog should open from #mix-lobby');

    await page.evaluate(() => {
      const m = document.querySelector('#mix-music');
      m.value = '55';
      m.dispatchEvent(new Event('input', { bubbles: true }));
      m.dispatchEvent(new Event('change', { bubbles: true }));
    });
    assert.equal(await page.locator('#mix-music').inputValue(), '55');

    const masterBtn = page.locator('#mix-master');
    await masterBtn.click();
    assert.equal(await page.evaluate(() => localStorage.getItem('pdk_sound')), '0', 'pdk_sound should be 0 when muted');
    await masterBtn.click();
    assert.notEqual(await page.evaluate(() => localStorage.getItem('pdk_sound')), '0', 'pdk_sound should restore when unmuted');

    await page.waitForFunction(() => window.__audioProbe.bgmStarts >= 1, { timeout: 10000 });
    await page.screenshot({ path: 'qa/mix-lobby.png' });

    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await lobby.isVisible(), true, 'lobby must remain visible after Esc');
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
    console.log('ONLINE LOBBY AUDIO CHECK PASSED');
  } else {
    // 本地离线单文件版：初始直接发牌，真实点击 #btn-sound 解锁音频
    const soundBtn = page.locator('#btn-sound');
    await soundBtn.waitFor({ state: 'visible', timeout: 10000 });
    await soundBtn.click();

    await dialog.waitFor({ state: 'visible' });
    assert.equal(await dialog.evaluate((el) => el.open), true, 'mix-dialog should be open');

    // 独立调节 music & effects
    await page.evaluate(() => {
      const m = document.querySelector('#mix-music');
      const e = document.querySelector('#mix-effects');
      m.value = '42';
      m.dispatchEvent(new Event('input', { bubbles: true }));
      m.dispatchEvent(new Event('change', { bubbles: true }));
      e.value = '88';
      e.dispatchEvent(new Event('input', { bubbles: true }));
      e.dispatchEvent(new Event('change', { bubbles: true }));
    });
    assert.equal(await page.locator('#mix-music').inputValue(), '42');
    assert.equal(await page.locator('#mix-effects').inputValue(), '88');

    // 静音与恢复
    const masterBtn = page.locator('#mix-master');
    await masterBtn.click();
    assert.equal(await page.evaluate(() => localStorage.getItem('pdk_sound')), '0', 'pdk_sound should be 0 when muted');
    await masterBtn.click();
    assert.notEqual(await page.evaluate(() => localStorage.getItem('pdk_sound')), '0', 'pdk_sound should restore when unmuted');

    // 桌面截图
    await page.screenshot({ path: 'qa/mix-desk.png' });

    // 移动端 390x844 检查无横向溢出并截图
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(150);
    const overflow = await dialog.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return {
        selfOverflow: el.scrollWidth > el.clientWidth + 1,
        viewportOverflow: r.left < -0.5 || r.right > window.innerWidth + 0.5,
      };
    });
    assert.equal(overflow.selfOverflow, false, 'dialog should not overflow horizontally');
    assert.equal(overflow.viewportOverflow, false, 'dialog should fit within 390px viewport');
    await page.screenshot({ path: 'qa/mix-mobile.png' });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });

    // 等待发牌结束并可操作
    const hintBtn = page.locator('#btn-hint');
    await hintBtn.waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForFunction(() => {
      const b = document.querySelector('#btn-hint');
      return b && !b.disabled;
    }, { timeout: 15000 });

    // 点击提示和出牌，触发真实牌声音效并持续采样混音
    const sfxBefore = await page.evaluate(() => window.__audioProbe.sfxStarts);
    await hintBtn.click();
    await page.waitForTimeout(400);
    const playBtn = page.locator('#btn-play');
    if (await playBtn.isVisible() && !(await playBtn.isDisabled())) {
      await playBtn.click();
    }
    await page.waitForTimeout(400);

    const deadline = Date.now() + 7000;
    while (Date.now() < deadline) {
      await page.evaluate(() => window.__sampleAudioLevel());
      const elapsed = await page.evaluate(() =>
        window.__audioProbe.recStartTs ? performance.now() - window.__audioProbe.recStartTs : 0
      );
      if (elapsed >= 6500) break;
      await page.waitForTimeout(300);
    }

    // 刷新前导出主混音 webm
    const rec = await page.evaluate(() => window.__finalizeRecording());
    assert.ok(rec && rec.bytes.length > 1024, 'recorded webm should contain non-empty audio data');
    assert.ok(rec.durationMs >= 6000, `recorded duration (${Math.round(rec.durationMs)}ms) must be >= 6000ms`);
    await fs.writeFile('qa/table.webm', Buffer.from(rec.bytes));

    // 验证 BGM 与音效状态
    const probe = await page.evaluate(() => ({
      bgmStarts: window.__audioProbe.bgmStarts,
      sfxStarts: window.__audioProbe.sfxStarts,
      activeBgmCount: window.__audioProbe.activeBgms.size,
      maxConcurrentBgm: window.__audioProbe.maxConcurrentBgm,
      hasAudioData: window.__audioProbe.hasAudioData,
    }));
    assert.ok(probe.bgmStarts >= 1, 'BGM must have started after user gesture');
    assert.ok(
      probe.maxConcurrentBgm <= 1 && probe.activeBgmCount <= 1,
      `BGM must be single-loop (max=${probe.maxConcurrentBgm}, active=${probe.activeBgmCount})`
    );
    assert.ok(probe.sfxStarts > sfxBefore, 'card foley SFX must play on hint/play');
    assert.equal(probe.hasAudioData, true, 'mixed output must carry audible signal');

    // 刷新验证音量持久化（同样从 #btn-sound 进入）
    await page.reload({ waitUntil: 'domcontentloaded' });
    await soundBtn.waitFor({ state: 'visible', timeout: 10000 });
    await soundBtn.click();
    await dialog.waitFor({ state: 'visible' });
    assert.equal(await page.locator('#mix-music').inputValue(), '42', 'music volume must persist after reload');
    assert.equal(await page.locator('#mix-effects').inputValue(), '88', 'effects volume must persist after reload');

    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
    console.log('OFFLINE AUDIO CHECKS PASSED:', {
      bgmStarts: probe.bgmStarts,
      sfxStarts: probe.sfxStarts,
      recordedSeconds: (rec.durationMs / 1000).toFixed(2),
      webmBytes: rec.bytes.length,
    });
  }
} finally {
  await browser.close();
}
