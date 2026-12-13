import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const URL = 'http://127.0.0.1:5173';
const QA_DIR = path.resolve('qa');

const getHand = page =>
  page.locator('#player-hand .hand-card').evaluateAll(els =>
    els.map(el => el.dataset.cardId || el.dataset.id || el.textContent.replace(/\s+/g, ''))
  );

async function clickTopLeft(page, loc) {
  await loc.waitFor({ state: 'visible', timeout: 5000 });
  const box = await loc.boundingBox();
  assert.ok(box, '无法获取目标牌位置');
  await page.mouse.click(box.x + 12, box.y + 14);
}

async function run() {
  await fs.mkdir(QA_DIR, { recursive: true });
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-webgl',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist'
    ]
  });

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', err => {
    const msg = err?.stack || String(err);
    pageErrors.push(msg);
    console.error('[pageerror]', msg);
  });

  try {
    await page.goto(URL, { waitUntil: 'networkidle', timeout: 20000 });
    await page.locator('#player-hand .hand-card').first().waitFor({ state: 'visible', timeout: 10000 });
    await page.waitForTimeout(550);

    const initHand = await getHand(page);
    assert.equal(initHand.length, 16, '初始手牌应为16张');

    // 1. 真实指针点击第一张左上方选中，再点重选恢复
    const firstCard = page.locator('#player-hand .hand-card').first();
    await clickTopLeft(page, firstCard);
    await page.waitForTimeout(220);
    assert.ok(await firstCard.evaluate(el => el.classList.contains('is-selected')), '第一张牌未进入选中态');
    await page.locator('#btn-clear').click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#player-hand .hand-card.is-selected').count(), 0, '点击重选后应清空选中');

    // 2. 切入训练并进入第4关残局（AA 5566）
    await page.locator('.mode-btn[data-mode="training"]').click();
    await page.locator('#training-bar').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('#btn-puzzles').click();
    await page.locator('#modal-puzzles').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('#puzzle-list .puzzle-item').nth(3).click();
    await page.locator('#modal-puzzles').waitFor({ state: 'hidden', timeout: 5000 });
    await page.locator('#puzzle-banner').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(550);
    assert.equal(await page.locator('#player-hand .hand-card').count(), 6, '第4关残局玩家应为6张牌');

    // 3. 点击 A♠、A♥ 左上露出区域并出牌，随后立刻打开记牌小测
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
    await page.locator('#btn-quiz').click();
    await page.locator('#modal-quiz').waitFor({ state: 'visible', timeout: 5000 });

    const snapshot = () =>
      page.evaluate(() => ({
        opp1: document.querySelectorAll('#opp-hand-1 .opp-card').length,
        opp2: document.querySelectorAll('#opp-hand-2 .opp-card').length,
        banner: (document.querySelector('#turn-banner')?.textContent || '').trim(),
        slots: [0, 1, 2].map(i => (document.querySelector(`#play-slot-${i}`)?.textContent || '').trim())
      }));

    const beforeQuiz = await snapshot();
    await page.waitForTimeout(2500);
    const afterQuiz = await snapshot();
    assert.deepEqual(afterQuiz, beforeQuiz, '小测开启期间对手不应继续行动');

    // 4. Esc恢复后等待两家不出并轮到我，提示出牌通关结算
    await page.keyboard.press('Escape');
    await page.locator('#modal-quiz').waitFor({ state: 'hidden', timeout: 5000 });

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

    await page.locator('#btn-hint').click();
    await page.waitForTimeout(250);
    await page.locator('#btn-play').click();
    await page.locator('#modal-settlement').waitFor({ state: 'visible', timeout: 6000 });
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(QA_DIR, 'reg-01-puzzle4-settlement.png') });

    // 5. 依次进入残局五（十张飞机）与残局六（十五张飞机）并验证一键破局
    for (const expectedCount of [10, 15]) {
      await page.click('#settlement-footer [data-action="puzzle-next"]');
      await page.waitForSelector('#modal-settlement', { state: 'hidden' });
      await page.waitForFunction(
        (n) => document.querySelectorAll('#player-hand .hand-card').length === n,
        expectedCount
      );
      assert.equal(await page.locator('#player-hand .hand-card').count(), expectedCount);
      await page.click('#btn-hint');
      assert.equal(await page.locator('#player-hand .hand-card.is-selected').count(), expectedCount);
      await page.click('#btn-play');
      await page.waitForSelector('#modal-settlement', { state: 'visible' });
      assert.match((await page.locator('#settlement-title').textContent()) || '', /破局成功/);
    }

    // 6. 结算点更多残局列表 -> Esc必须回到结算 -> 退出残局复原原局
    await page.locator('#settlement-footer button', { hasText: '更多残局' }).click();
    await page.locator('#modal-puzzles').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(250);
    await page.keyboard.press('Escape');
    await page.locator('#modal-puzzles').waitFor({ state: 'hidden', timeout: 5000 });
    await page.locator('#modal-settlement').waitFor({ state: 'visible', timeout: 5000 });

    await page.locator('#settlement-footer [data-action="puzzle-exit"]').click();
    await page.locator('#modal-settlement').waitFor({ state: 'hidden', timeout: 5000 });
    await page.locator('#puzzle-banner').waitFor({ state: 'hidden', timeout: 5000 });
    await page.waitForTimeout(400);
    assert.deepEqual(await getHand(page), initHand, '退出残局后原局手牌未复原');

    // 6. 390x844 移动端上帝与训练模式截图
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.mode-btn[data-mode="god"]').click();
    await page.waitForTimeout(550);
    await page.screenshot({ path: path.join(QA_DIR, 'reg-02-mobile-god-390x844.png') });

    await page.locator('.mode-btn[data-mode="training"]').click();
    await page.locator('#training-bar').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(550);
    await page.screenshot({ path: path.join(QA_DIR, 'reg-03-mobile-training-390x844.png') });

    assert.equal(pageErrors.length, 0, `检测到 ${pageErrors.length} 个未捕获 pageerror`);
    console.log('Regression test passed. Screenshots saved in qa/.');
  } catch (err) {
    try {
      await page.screenshot({ path: path.join(QA_DIR, 'regression-failure.png') });
      console.error('Failure screenshot saved to qa/regression-failure.png');
    } catch {}
    console.error(err);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

run();
