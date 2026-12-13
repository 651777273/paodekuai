import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const GAME_URL = 'http://127.0.0.1:5173/';

async function main() {
  fs.mkdirSync('qa', { recursive: true });
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--disable-webgl'],
  });
  const errors = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', (err) => errors.push(err.message));

    await page.route('**/engine.js*', async (route) => {
      const resp = await route.fetch();
      const src = await resp.text();
      assert.match(src, /export\s+function\s+deal\s*\(/, 'engine.js 未匹配 export function deal(');
      const patched =
        src.replace(/export\s+function\s+deal\s*\(/, 'function __origDeal(') +
        `\nexport function deal() {\n` +
        `  const d = deck();\n` +
        `  const pick = (r) => d.splice(d.findIndex((c) => c.r === r), 1)[0];\n` +
        `  return [[pick(3), pick(15)], [pick(4), pick(8)], [pick(5), pick(9)]];\n` +
        `}\n`;
      await route.fulfill({ response: resp, body: patched, contentType: 'application/javascript' });
    });

    await page.goto(GAME_URL, { waitUntil: 'domcontentloaded', timeout: 10000 });
    await page.waitForFunction(
      () => document.querySelectorAll('#player-hand .hand-card').length === 2,
      { timeout: 8000 }
    );
    await page.waitForTimeout(700);

    await page.locator('.mode-btn[data-mode="god"]').click();
    await page.locator('#round-history').waitFor({ state: 'visible', timeout: 5000 });

    const card3 = page.locator('#player-hand .hand-card[data-card-id^="3"]').first();
    await card3.click();
    await page.locator('#btn-play').click();
    await page.waitForFunction(
      () => document.querySelectorAll('#round-history .rh-card').length === 1,
      { timeout: 5000 }
    );

    await page.locator('.rh-detail-btn').click();
    await page.locator('#history-detail-overlay').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(2000);
    assert.equal(await page.locator('#round-history .rh-card').count(), 1, '打开详情弹层期间AI应暂停');

    await page.keyboard.press('Escape');
    await page.locator('#history-detail-overlay').waitFor({ state: 'hidden', timeout: 5000 });

    await page.waitForFunction(
      () =>
        document.querySelectorAll('#round-history .rh-col[data-seat="1"] .rh-card').length === 1 &&
        document.querySelectorAll('#round-history .rh-col[data-seat="2"] .rh-card').length === 1,
      { timeout: 8000 }
    );

    assert.equal(await page.locator('#round-history .rh-col[data-seat="0"] .rh-card').count(), 1);
    assert.equal(await page.locator('#round-history .rh-col[data-seat="1"] .rh-card').count(), 1);
    assert.equal(await page.locator('#round-history .rh-col[data-seat="2"] .rh-card').count(), 1);

    const seat1Text = await page.locator('#round-history .rh-col[data-seat="1"] .rh-card').innerText();
    const seat2Text = await page.locator('#round-history .rh-col[data-seat="2"] .rh-card').innerText();
    if (seat1Text.includes('8')) {
      assert.ok(seat2Text.includes('9'), `右家出8时左家必须出9，实际: ${seat2Text}`);
    }

    await page.locator('.rh-detail-btn').click();
    await page.locator('#history-detail-overlay').waitFor({ state: 'visible', timeout: 5000 });
    const players = (await page.locator('#history-detail-body .hd-step-player').allInnerTexts()).map((s) => s.trim());
    assert.deepEqual(players, ['我', '苏清澜', '陆沉舟'], `详情出牌顺序不符: ${players.join(',')}`);
    await page.screenshot({ path: 'qa/mode-detail.png' });

    await page.keyboard.press('Escape');
    await page.locator('#history-detail-overlay').waitFor({ state: 'hidden', timeout: 5000 });
    await page.screenshot({ path: 'qa/mode-played.png' });

    await page.locator('.mode-btn[data-mode="training"]').click();
    await page.locator('#round-history').waitFor({ state: 'hidden', timeout: 5000 });
    await page.locator('.mode-btn[data-mode="god"]').click();
    await page.locator('#round-history').waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await page.locator('#round-history .rh-card').count(), 3, '从训练切换回上帝模式后历史应保留');

    await page.locator('#btn-hint').click();
    await page.waitForFunction(() => {
      const el = document.querySelector('#btn-play');
      return Boolean(el && !el.disabled);
    }, { timeout: 5000 });
    await page.locator('#btn-play').click();
    await page.locator('#modal-settlement').waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await page.locator('#round-history .rh-card').count(), 4, '结算时上帝模式牌谱应含4张出牌');
    const reviewPlayers = (await page.locator('#settlement-history-review .hd-step-player').allTextContents()).map((s) => s.trim());
    assert.deepEqual(reviewPlayers, ['我', '苏清澜', '陆沉舟', '我'], `结算牌谱出牌顺序不符: ${reviewPlayers.join(',')}`);
    assert.equal(await page.locator('#settlement-history-review .hd-step-cards .rh-card').count(), 4, '结算牌谱应含4张出牌');

    await page.locator('#settlement-footer button', { hasText: '开始下一局' }).click();
    await page.locator('#modal-settlement').waitFor({ state: 'hidden', timeout: 5000 });
    assert.equal(await page.locator('#round-history .rh-card').count(), 0, '开始下一局后牌谱应清空');

    assert.deepEqual(errors, [], `pageerror: ${errors.join(' | ')}`);
    console.log('verify-history.mjs PASS');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
