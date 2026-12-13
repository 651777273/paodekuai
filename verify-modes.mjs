import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const GAME_URL = process.env.GAME_URL || 'http://127.0.0.1:5173/';

async function clickTopLeft(page, loc) {
  await loc.waitFor({ state: 'visible', timeout: 5000 });
  const box = await loc.boundingBox();
  assert.ok(box, '无法获取目标牌位置');
  await page.mouse.click(box.x + 12, box.y + 14);
}

async function getAudioCount(page) {
  return page.evaluate(() => window.__audioStartCount || 0);
}

async function waitForInitialDeal(page) {
  await page.waitForFunction(
    () => document.querySelectorAll('#player-hand .hand-card').length === 16,
    { timeout: 8000 }
  );
  await page.waitForTimeout(800);
}

async function main() {
  fs.mkdirSync('qa', { recursive: true });
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--disable-webgl'],
  });
  const pageErrors = [];

  try {
    // 1. 桌面端 1440x900 完整功能验证
    const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await desktopCtx.newPage();
    page.on('pageerror', (err) => pageErrors.push(`desktop: ${err.message}`));

    await page.addInitScript(() => {
      window.__audioStartCount = 0;
      const wrapStart = (Ctor) => {
        if (!Ctor || !Ctor.prototype || typeof Ctor.prototype.start !== 'function') return;
        const orig = Ctor.prototype.start;
        Ctor.prototype.start = function (...args) {
          window.__audioStartCount += 1;
          return orig.apply(this, args);
        };
      };
      wrapStart(window.OscillatorNode);
      wrapStart(window.AudioBufferSourceNode);
    });

    await page.goto(GAME_URL, { waitUntil: 'domcontentloaded', timeout: 10000 });
    await waitForInitialDeal(page);

    // 校验初始座位与出牌区方向
    const seat1Box = await page.locator('#seat-1').boundingBox();
    const seat2Box = await page.locator('#seat-2').boundingBox();
    assert.ok(seat1Box && seat2Box, '无法获取对手座位位置');
    assert.ok(seat1Box.x > seat2Box.x, `#seat-1(${seat1Box.x})应在#seat-2(${seat2Box.x})右侧`);
    assert.equal(await page.locator('.play-slot-right#play-slot-1').count(), 1, '应存在.play-slot-right#play-slot-1');

    // 校验音效开关（静音不增长、再开有试听或选牌有声）
    await page.locator('#btn-sound').click();
    await page.waitForTimeout(150);
    const mutedBase = await getAudioCount(page);

    await page.locator('#btn-hint').click();
    await page.waitForTimeout(200);
    assert.equal(await getAudioCount(page), mutedBase, '静音状态下点击提示不应触发Web Audio');

    await page.locator('#btn-clear').click();
    await page.waitForTimeout(200);
    assert.equal(await getAudioCount(page), mutedBase, '静音状态下点击清空不应触发Web Audio');
    assert.equal(await page.locator('#player-hand .hand-card.is-selected').count(), 0, '点击重选后应清空选中');

    await page.locator('#btn-sound').click();
    await page.waitForTimeout(200);
    let afterUnmute = await getAudioCount(page);
    if (afterUnmute === mutedBase) {
      await clickTopLeft(page, page.locator('#player-hand .hand-card').first());
      await page.waitForTimeout(200);
      afterUnmute = await getAudioCount(page);
      await page.locator('#btn-clear').click();
      await page.waitForTimeout(150);
    }
    assert.ok(afterUnmute > mutedBase, '重新开启声音后试听或选牌应触发Web Audio');

    // 切入训练模式，检查 #insight 与 4 个测验入口
    await page.locator('.mode-btn[data-mode="training"]').click();
    await page.locator('#insight').waitFor({ state: 'visible', timeout: 5000 });
    const insightBtns = page.locator('#insight button[data-insight-quiz]');
    assert.equal(await insightBtns.count(), 4, '#insight应包含4个测验按钮');

    const expectedLabels = ['单', '双', '三', '明大'];
    for (let i = 0; i < expectedLabels.length; i++) {
      const btn = insightBtns.nth(i);
      const label = ((await btn.innerText()) || '').trim();
      const matched = expectedLabels[i] === '双' ? (label.includes('双') || label.includes('对子')) : label.includes(expectedLabels[i]);
      assert.ok(matched, `第${i + 1}个按钮应含"${expectedLabels[i]}"，实际"${label}"`);
      await btn.click();
      await page.locator('#modal-quiz').waitFor({ state: 'visible', timeout: 5000 });
      const opt = page.locator('#modal-quiz .quiz-opt-btn').first();
      await opt.waitFor({ state: 'visible', timeout: 5000 });
      await opt.click();
      await page.locator('#quiz-feedback').waitFor({ state: 'visible', timeout: 5000 });
      const fbText = ((await page.locator('#quiz-feedback').innerText()) || '').trim();
      assert.ok(fbText.length > 0, '#quiz-feedback应显示反馈文本');
      await page.keyboard.press('Escape');
      await page.locator('#modal-quiz').waitFor({ state: 'hidden', timeout: 5000 });
    }
    await page.screenshot({ path: 'qa/mode-train.png' });

    // 切入明牌(god)模式，检查历史区与明牌手牌数
    await page.locator('.mode-btn[data-mode="god"]').click();
    await page.locator('#round-history').waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await page.locator('#opp-hand-1.is-revealed .opp-card').count(), 16, 'god模式#opp-hand-1应明牌显示16张');
    assert.equal(await page.locator('#opp-hand-2.is-revealed .opp-card').count(), 16, 'god模式#opp-hand-2应明牌显示16张');
    await page.screenshot({ path: 'qa/mode-god.png' });

    // 2. 切回训练并进入第4关残局（AA 5566）
    await page.locator('.mode-btn[data-mode="training"]').click();
    await page.locator('#training-bar').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('#btn-puzzles').click();
    await page.locator('#modal-puzzles').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('#puzzle-list .puzzle-item').nth(3).click();
    await page.locator('#modal-puzzles').waitFor({ state: 'hidden', timeout: 5000 });
    await page.locator('#puzzle-banner').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(550);
    assert.equal(await page.locator('#player-hand .hand-card').count(), 6, '第4关残局玩家应为6张牌');

    // 3. 点击 A♠、A♥ 左上露出区域并出牌
    const cardAS = page.locator('#player-hand .hand-card[data-card-id="A♠"]');
    const cardAH = page.locator('#player-hand .hand-card[data-card-id="A♥"]');
    await clickTopLeft(page, cardAS);
    await page.waitForTimeout(260);
    assert.ok(await cardAS.evaluate(el => el.classList.contains('is-selected')), 'A♠未选中');
    await clickTopLeft(page, cardAH);
    await page.waitForTimeout(260);
    assert.ok(await cardAH.evaluate(el => el.classList.contains('is-selected')), 'A♥未选中');
    assert.equal(await page.locator('#btn-play').isEnabled(), true, '选中AA后出牌按钮应可用');

    await page.locator('#btn-play').click();
    await page.waitForFunction(
      () => {
        const hint = document.querySelector('#btn-hint');
        const pass = document.querySelector('#btn-pass');
        const c0 = document.querySelectorAll('#player-hand .hand-card').length;
        return c0 === 4 && hint && !hint.disabled && pass && pass.disabled;
      },
      { timeout: 10000 }
    );
    assert.equal(await page.locator('#opp-hand-1 .opp-card').count(), 5, '右家应不出并保持5张');
    assert.equal(await page.locator('#opp-hand-2 .opp-card').count(), 2, '左家应不出并保持2张');

    // 切god检查历史含A♠与A♥，切回训练隐藏，再切回god仍可见
    await page.locator('.mode-btn[data-mode="god"]').click();
    await page.locator('#round-history').waitFor({ state: 'visible', timeout: 5000 });
    const hist1 = (await page.locator('#round-history').innerText()).replace(/\s+/g, '');
    assert.ok(hist1.includes('A♠') && hist1.includes('A♥'), `出牌历史应包含A♠和A♥，实际: ${hist1}`);

    await page.locator('.mode-btn[data-mode="training"]').click();
    await page.locator('#round-history').waitFor({ state: 'hidden', timeout: 5000 });

    await page.locator('.mode-btn[data-mode="god"]').click();
    await page.locator('#round-history').waitFor({ state: 'visible', timeout: 5000 });
    const hist2 = (await page.locator('#round-history').innerText()).replace(/\s+/g, '');
    assert.ok(hist2.includes('A♠') && hist2.includes('A♥'), `切回god后出牌历史仍应包含A♠和A♥，实际: ${hist2}`);

    // 提示打完并验证结算回顾
    await page.locator('#btn-hint').click();
    await page.waitForTimeout(250);
    await page.locator('#btn-play').click();
    await page.locator('#modal-settlement').waitFor({ state: 'visible', timeout: 6000 });
    await page.waitForTimeout(450);

    const settlementText = (await page.locator('#modal-settlement #settlement-body').innerText()).replace(/\s+/g, '');
    assert.ok(settlementText.includes('A'), `结算回顾应包含A，实际: ${settlementText}`);
    await page.screenshot({ path: 'qa/mode-settlement.png' });
    await desktopCtx.close();

    // 4. 移动端 390x844 仅截图
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mPage = await mobileCtx.newPage();
    mPage.on('pageerror', (err) => pageErrors.push(`mobile: ${err.message}`));

    await mPage.goto(GAME_URL, { waitUntil: 'domcontentloaded', timeout: 10000 });
    await waitForInitialDeal(mPage);

    await mPage.locator('.mode-btn[data-mode="training"]').click();
    await mPage.locator('#insight').waitFor({ state: 'visible', timeout: 5000 });
    await mPage.waitForTimeout(200);
    await mPage.screenshot({ path: 'qa/mode-train-mobile.png' });

    await mPage.locator('.mode-btn[data-mode="god"]').click();
    await mPage.locator('#round-history').waitFor({ state: 'visible', timeout: 5000 });
    await mPage.waitForTimeout(200);
    await mPage.screenshot({ path: 'qa/mode-god-mobile.png' });
    await mobileCtx.close();

    assert.deepEqual(pageErrors, [], `页面存在未捕获异常: ${pageErrors.join(' | ')}`);
    console.log('verify-modes.mjs PASS');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
