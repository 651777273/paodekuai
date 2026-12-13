import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const URL = 'http://127.0.0.1:5173';
const QA_DIR = path.resolve('qa');

async function getHandSignature(page) {
  return page.locator('#player-hand .hand-card').evaluateAll(els =>
    els.map(el => el.dataset.id || el.dataset.cardId || el.textContent.replace(/\s+/g, ''))
  );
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
    // 1. 打开页面并检查初始 16 张手牌（桌面 1440x900）
    await page.goto(URL, { waitUntil: 'networkidle', timeout: 20000 });
    await page.locator('#player-hand .hand-card').first().waitFor({ state: 'visible', timeout: 10000 });
    await page.waitForTimeout(700);

    const initHand = await getHandSignature(page);
    assert.equal(initHand.length, 16, `初始玩家手牌应为16张，实际为 ${initHand.length}`);
    assert.equal(await page.locator('#opp-hand-1 .opp-card').count(), 16, '右家初始应为16张');
    assert.equal(await page.locator('#opp-hand-2 .opp-card').count(), 16, '左家初始应为16张');
    assert.ok((await page.locator('#count-0').textContent()).includes('16'), '#count-0 应显示16');

    await page.screenshot({ path: path.join(QA_DIR, '01-desktop-1440x900.png') });

    // 2. 移动端 390x844 适配截图
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(550);
    assert.equal(await page.locator('#player-hand .hand-card').count(), 16);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    assert.ok(overflow <= 2, `移动端出现横向溢出: ${overflow}px`);
    await page.screenshot({ path: path.join(QA_DIR, '02-mobile-390x844.png') });

    // 恢复桌面 1440x900
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(400);

    // 3. 规则弹窗打开与 Escape 关闭
    await page.locator('#btn-rules').click();
    await page.locator('#modal-rules').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(300);
    await page.keyboard.press('Escape');
    await page.locator('#modal-rules').waitFor({ state: 'hidden', timeout: 5000 });

    // 4. 难度下拉切换 0 / 1 / 2
    const diffSelect = page.locator('#difficulty-select');
    const diffValues = await diffSelect.locator('option').evaluateAll(opts => opts.map(o => o.value));
    assert.deepEqual(diffValues, ['0', '1', '2'], '难度选项应为 0/1/2');
    await diffSelect.selectOption('2');
    assert.equal(await diffSelect.inputValue(), '2');
    await diffSelect.selectOption('0');
    assert.equal(await diffSelect.inputValue(), '0');
    await diffSelect.selectOption('1');
    assert.equal(await diffSelect.inputValue(), '1');

    // 5. 上帝模式明牌检查与截图
    await page.locator('.mode-btn[data-mode="god"]').click();
    await page.waitForTimeout(500);
    for (const sel of ['#opp-hand-1 .opp-card', '#opp-hand-2 .opp-card']) {
      const texts = await page.locator(sel).evaluateAll(els =>
        els.map(el => el.textContent.replace(/\s+/g, ''))
      );
      assert.equal(texts.length, 16, `${sel} 应有16张牌`);
      const visibleFaces = texts.filter(t => /([3-9]|10|[JQKA2])/.test(t));
      assert.equal(visibleFaces.length, 16, `上帝模式下 ${sel} 应全部明牌可见`);
    }
    await page.screenshot({ path: path.join(QA_DIR, '03-god-mode.png') });

    // 6. 训练模式（1280x720）记牌器检查与截图
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.locator('.mode-btn[data-mode="training"]').click();
    await page.locator('#training-bar').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(500);

    const counterCount = await page.locator('#card-counter .counter-cell').count();
    assert.ok(counterCount >= 13, `记牌器单元格数量异常: ${counterCount}`);
    await page.screenshot({ path: path.join(QA_DIR, '04-training-1280x720.png') });

    // 7. 记牌小测打开、真实点击答题与关闭
    await page.locator('#btn-quiz').click();
    await page.locator('#modal-quiz').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(300);
    assert.ok((await page.locator('#quiz-question').textContent()).trim().length > 0, '记牌小测题目为空');
    const optCount = await page.locator('#quiz-options .quiz-opt-btn').count();
    assert.ok(optCount >= 2, '记牌小测选项数量不足');
    await page.locator('#quiz-options .quiz-opt-btn').first().click();
    await page.waitForFunction(
      () => (document.querySelector('#quiz-feedback')?.textContent || '').trim().length > 0,
      { timeout: 5000 }
    );
    await page.waitForTimeout(250);
    await page.keyboard.press('Escape');
    await page.locator('#modal-quiz').waitFor({ state: 'hidden', timeout: 5000 });

    // 8. 进入残局一 -> 截图 -> 用提示和出牌完成挑战到结算 -> 返回原局并核对手牌完整保留
    const handBeforePuzzle = await getHandSignature(page);
    assert.deepEqual(handBeforePuzzle, initHand, '切换模式后原局手牌应保持不变');

    await page.locator('#btn-puzzles').click();
    await page.locator('#modal-puzzles').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(250);
    const puzzleCount = await page.locator('#puzzle-list .puzzle-item').count();
    assert.ok(puzzleCount >= 3, `残局数量应至少为3，实际为 ${puzzleCount}`);

    await page.locator('#puzzle-list .puzzle-item').first().click();
    await page.locator('#modal-puzzles').waitFor({ state: 'hidden', timeout: 5000 });
    await page.locator('#puzzle-banner').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(550);

    const puzzleTitle = (await page.locator('#puzzle-title').textContent()) || '';
    assert.ok(puzzleTitle.includes('残局一'), `未正确进入残局一，当前标题: ${puzzleTitle}`);
    assert.equal(await page.locator('#player-hand .hand-card').count(), 3, '残局一玩家手牌应为3张');
    await page.screenshot({ path: path.join(QA_DIR, '05-puzzle.png') });

    const settlementModal = page.locator('#modal-settlement');
    let settled = false;
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      if (await settlementModal.isVisible()) {
        settled = true;
        break;
      }
      const hintBtn = page.locator('#btn-hint');
      const playBtn = page.locator('#btn-play');
      if ((await hintBtn.isVisible()) && (await hintBtn.isEnabled())) {
        const beforeCount = await page.locator('#player-hand .hand-card').count();
        await hintBtn.click();
        await page.waitForTimeout(250);
        if (await playBtn.isEnabled()) {
          await playBtn.click();
          await page.waitForFunction(
            prev => {
              const modal = document.querySelector('#modal-settlement');
              const open =
                modal &&
                !modal.hidden &&
                getComputedStyle(modal).display !== 'none' &&
                getComputedStyle(modal).visibility !== 'hidden';
              const cnt = document.querySelectorAll('#player-hand .hand-card').length;
              return open || cnt < prev;
            },
            beforeCount,
            { timeout: 6000 }
          );
          await page.waitForTimeout(550);
          continue;
        }
      }
      await page.waitForTimeout(300);
    }

    assert.ok(settled, '残局一未能在预期时间内完成至结算弹窗');
    await page.waitForTimeout(300);
    assert.ok((await page.locator('#settlement-title').textContent()).trim().length > 0);
    await page.locator('#settlement-footer [data-action="puzzle-exit"]').click();
    await settlementModal.waitFor({ state: 'hidden', timeout: 5000 });
    await page.locator('#puzzle-banner').waitFor({ state: 'hidden', timeout: 5000 });
    await page.waitForTimeout(450);

    const handAfterPuzzle = await getHandSignature(page);
    assert.deepEqual(handAfterPuzzle, handBeforePuzzle, '退出残局后原局手牌未完整保留');

    // 9. 切回普通模式（桌面 1440x900），实际对局提示出牌并等待 AI 回应与截图
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('.mode-btn[data-mode="normal"]').click();
    await page.waitForTimeout(400);
    assert.deepEqual(await getHandSignature(page), handBeforePuzzle, '切回普通模式手牌应保持不变');

    await page.locator('#btn-hint').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#btn-play').isEnabled(), true, '点击提示后出牌按钮应可用');
    await page.locator('#btn-play').click();

    await page.waitForFunction(
      () => document.querySelectorAll('#player-hand .hand-card').length < 16,
      { timeout: 5000 }
    );
    assert.ok(
      (await page.locator('#play-slot-0').textContent()).trim().length > 0,
      '出牌区 #play-slot-0 应显示已出牌'
    );

    await page
      .waitForFunction(
        () => {
          const s1 = (document.querySelector('#play-slot-1')?.textContent || '').trim();
          const s2 = (document.querySelector('#play-slot-2')?.textContent || '').trim();
          return s1.length > 0 && s2.length > 0;
        },
        { timeout: 12000 }
      )
      .catch(async () => {
        await page.waitForFunction(
          () => {
            const s1 = (document.querySelector('#play-slot-1')?.textContent || '').trim();
            const s2 = (document.querySelector('#play-slot-2')?.textContent || '').trim();
            const c1 = document.querySelectorAll('#opp-hand-1 .opp-card').length;
            const c2 = document.querySelectorAll('#opp-hand-2 .opp-card').length;
            return s1.length > 0 || s2.length > 0 || c1 < 16 || c2 < 16;
          },
          { timeout: 8000 }
        );
      });

    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(QA_DIR, '06-after-play.png') });

    assert.equal(pageErrors.length, 0, `检测到 ${pageErrors.length} 个未捕获 pageerror`);
    console.log('Smoke test passed. Screenshots saved in qa/.');
  } catch (err) {
    try {
      await page.screenshot({ path: path.join(QA_DIR, 'failure.png') });
      console.error('Failure screenshot saved to qa/failure.png');
    } catch {}
    console.error(err);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

run();
