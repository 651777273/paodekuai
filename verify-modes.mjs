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

    // 校验音效开关（先等BGM在开启期启动，弹窗内点击 #mix-master + Escape 静音不增长、再开有试听或选牌有声）
    await page.waitForTimeout(350);
    await page.locator('#btn-sound').click();
    await page.locator('#mix-dialog').waitFor({ state: 'visible' });
    await page.locator('#mix-master').click();
    await page.keyboard.press('Escape');
    await page.locator('#mix-dialog').waitFor({ state: 'hidden' });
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
    await page.locator('#mix-dialog').waitFor({ state: 'visible' });
    await page.locator('#mix-master').click();
    await page.keyboard.press('Escape');
    await page.locator('#mix-dialog').waitFor({ state: 'hidden' });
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
    const maskBtn = page.locator('#insight [data-insight-mask]');
    await maskBtn.click();
    await page.waitForFunction(() => {
      const bar = document.querySelector('#insight');
      if (!bar || !bar.classList.contains('is-insight-masked')) return false;
      const vals = [...bar.querySelectorAll('.insight-val')];
      const hiddenVals = vals.every((el) => getComputedStyle(el).display === 'none');
      const details = bar.querySelector('.insight-details');
      const detailsHidden = !details || getComputedStyle(details).display === 'none';
      const nums = [...document.querySelectorAll('.counter-strip .counter-num')];
      const numsHidden = nums.length > 0 && nums.every((el) => getComputedStyle(el).visibility === 'hidden');
      const titled = [...document.querySelectorAll('.counter-cell[title]')];
      return hiddenVals && detailsHidden && numsHidden && titled.length === 0;
    });
    const maskTextOn = (await maskBtn.textContent())?.trim();
    assert.strictEqual(maskTextOn, '看答案');

    await maskBtn.click();
    await page.waitForFunction(() => {
      const bar = document.querySelector('#insight');
      if (!bar || bar.classList.contains('is-insight-masked')) return false;
      const vals = [...bar.querySelectorAll('.insight-val')];
      const shownVals = vals.every((el) => getComputedStyle(el).display !== 'none');
      const details = bar.querySelector('.insight-details');
      const detailsShown = Boolean(details && getComputedStyle(details).display !== 'none');
      const nums = [...document.querySelectorAll('.counter-strip .counter-num')];
      const numsShown = nums.length > 0 && nums.every((el) => getComputedStyle(el).visibility !== 'hidden');
      const restored = [...document.querySelectorAll('.counter-cell[data-insight-title]')];
      return shownVals && detailsShown && numsShown && restored.length === 0;
    });
    const maskTextOff = (await maskBtn.textContent())?.trim();
    assert.strictEqual(maskTextOff, '遮答案');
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

    // 2. 切回普通模式，等待轮到我后提示出牌
    await page.locator('.mode-btn[data-mode="normal"]').click();
    await page.waitForFunction(() => {
      const el = document.querySelector('#btn-hint');
      return Boolean(el && !el.disabled);
    }, { timeout: 15000 });
    await page.locator('#btn-hint').click();
    await page.waitForFunction(() => {
      const el = document.querySelector('#btn-play');
      return Boolean(el && !el.disabled);
    }, { timeout: 5000 });
    await page.locator('#btn-play').click();
    await page.waitForTimeout(300);

    // 3. 切god检查历史含自己的牌，切回训练隐藏，再切回god仍可见
    await page.locator('.mode-btn[data-mode="god"]').click();
    await page.locator('#round-history').waitFor({ state: 'visible', timeout: 5000 });
    const myHistCards = page.locator('#round-history .rh-col[data-seat="0"] .rh-card');
    const histCount1 = await myHistCards.count();
    assert.ok(histCount1 > 0, `上帝模式出牌历史应包含自己的牌，实际数量: ${histCount1}`);

    await page.locator('.mode-btn[data-mode="training"]').click();
    await page.locator('#round-history').waitFor({ state: 'hidden', timeout: 5000 });

    await page.locator('.mode-btn[data-mode="god"]').click();
    await page.locator('#round-history').waitFor({ state: 'visible', timeout: 5000 });
    const histCount2 = await myHistCards.count();
    assert.ok(histCount2 >= histCount1, `切回god后出牌历史仍应包含自己的牌，实际数量: ${histCount2}`);
    await page.screenshot({ path: 'qa/mode-god-history.png' });
    await desktopCtx.close();

    // 4. 移动端 390x844 仅截图
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mPage = await mobileCtx.newPage();
    mPage.on('pageerror', (err) => pageErrors.push(`mobile: ${err.message}`));

    await mPage.goto(GAME_URL, { waitUntil: 'domcontentloaded', timeout: 10000 });
    await waitForInitialDeal(mPage);

    await mPage.locator('.mode-btn[data-mode="training"]').click();
    await mPage.locator('#insight').waitFor({ state: 'visible', timeout: 5000 });
    const mobileLayoutCheck = await mPage.evaluate(() => {
      const bar = document.querySelector('#insight');
      const chipsWrap = bar?.querySelector('.insight-chips');
      const chips = [...(bar?.querySelectorAll('.insight-chip') || [])];
      if (!bar || !chipsWrap || chips.length < 4) return { ok: false, reason: 'missing chips' };
      const barRect = bar.getBoundingClientRect();
      const wrapRect = chipsWrap.getBoundingClientRect();
      const noHorizontalOverflow =
        chipsWrap.scrollWidth <= chipsWrap.clientWidth + 1 &&
        bar.scrollWidth <= bar.clientWidth + 1 &&
        wrapRect.right <= barRect.right + 1;
      const allInsideBar = chips.every((chip) => {
        const r = chip.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.left >= barRect.left - 1 && r.right <= barRect.right + 1 && r.top >= barRect.top - 1 && r.bottom <= barRect.bottom + 1;
      });
      return { ok: noHorizontalOverflow && allInsideBar, chipCount: chips.length };
    });
    assert.strictEqual(mobileLayoutCheck.ok, true, JSON.stringify(mobileLayoutCheck));
    assert.strictEqual(mobileLayoutCheck.chipCount, 4);
    await mPage.locator('#insight .insight-chip').nth(3).click();
    await mPage.locator('#modal-quiz').waitFor({ state: 'visible' });
    assert(await mPage.locator('#insight').isHidden(), '#insight should be hidden');
    await mPage.locator('#modal-quiz .quiz-opt-btn').first().click();
    await mPage.locator('#quiz-feedback').waitFor({ state: 'visible' });
    await mPage.keyboard.press('Escape');
    await mPage.locator('#modal-quiz').waitFor({ state: 'hidden' });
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
