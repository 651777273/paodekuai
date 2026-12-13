// scoring.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const GAME_URL = process.env.GAME_URL || 'http://127.0.0.1:5173/';
const INITIAL_SCORE = 500;
const SEAT_NAMES = ['我', '苏清澜', '陆沉舟'];

const parseIntStrict = (text) => {
  const m = String(text ?? '').replace(/,/g, '').match(/[+-]?\d+/);
  assert.ok(m, `无法解析数值: "${text}"`);
  return Number.parseInt(m[0], 10);
};

const expectedPenalty = (remain) => {
  if (remain === 16) return 30;
  if (remain >= 13) return 15;
  if (remain >= 8) return 10;
  if (remain >= 3) return 5;
  return 0;
};

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--disable-webgl', '--disable-webgl2', '--disable-gpu'],
});

try {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();

  await page.addInitScript(() => {
    const origSetTimeout = window.setTimeout.bind(window);
    window.setTimeout = (fn, delay, ...args) => {
      const ms = Number(delay);
      const capped = Number.isFinite(ms) ? Math.min(Math.max(ms, 0), 120) : 0;
      return origSetTimeout(fn, capped, ...args);
    };
  });

  await page.goto(GAME_URL, { waitUntil: 'domcontentloaded', timeout: 30_000 });

  const handCards = page.locator('#player-hand .hand-card');
  const btnHint = page.locator('#btn-hint');
  const btnPlay = page.locator('#btn-play');
  const btnPass = page.locator('#btn-pass');
  const turnBanner = page.locator('#turn-banner');
  const modalSettlement = page.locator('#modal-settlement');

  const waitPlayEnabled = () =>
    page.waitForFunction(() => {
      const el = document.querySelector('#btn-play');
      return Boolean(el && !el.disabled);
    }, { timeout: 5_000 });

  await handCards.last().waitFor({ state: 'visible', timeout: 15_000 });

  // 1. 残局一验证：两家均不出后牌权回到最后出牌者
  await page.locator('.mode-btn[data-mode="training"]').click();
  await page.locator('#btn-puzzles').waitFor({ state: 'visible', timeout: 5_000 });
  await page.locator('#btn-puzzles').click();
  const firstPuzzle = page.locator('.puzzle-item').first();
  await firstPuzzle.waitFor({ state: 'visible', timeout: 5_000 });
  await firstPuzzle.click();

  await page.waitForFunction(() => {
    const cards = document.querySelectorAll('#player-hand .hand-card');
    const hint = document.querySelector('#btn-hint');
    return cards.length === 3 && Boolean(hint && !hint.disabled);
  }, { timeout: 10_000 });

  const puzzleStartCards = (await handCards.allTextContents()).map((t) => t.replace(/\s+/g, ''));
  assert.equal(puzzleStartCards.filter((t) => t.includes('2')).length, 1, `残局一手牌应含 1 张 2: ${puzzleStartCards}`);
  assert.equal(puzzleStartCards.filter((t) => t.includes('6')).length, 2, `残局一手牌应含 2 张 6: ${puzzleStartCards}`);
  assert.equal(await btnPass.isDisabled(), true, '残局一领出时 #btn-pass 应禁用');

  const puzzleInitBanner = (await turnBanner.textContent())?.trim() ?? '';
  await btnHint.click();
  await waitPlayEnabled();

  const selectedTexts = await page
    .locator('#player-hand .hand-card.selected, #player-hand .hand-card.is-selected, #player-hand .hand-card[aria-pressed="true"]')
    .allTextContents();
  if (selectedTexts.length > 0) {
    assert.equal(selectedTexts.length, 1, `残局一提示应只选中单张 2，实际选中 ${selectedTexts.length} 张`);
    assert.ok(selectedTexts[0].includes('2'), `残局一提示应选中 2，实际为 "${selectedTexts[0]}"`);
  }

  await btnPlay.click();

  await page.waitForFunction(
    (prevBanner) => {
      const cards = document.querySelectorAll('#player-hand .hand-card');
      const hint = document.querySelector('#btn-hint');
      const banner = (document.querySelector('#turn-banner')?.textContent || '').trim();
      return cards.length === 2 && Boolean(hint && !hint.disabled) && banner !== prevBanner;
    },
    puzzleInitBanner,
    { timeout: 10_000 }
  );

  const puzzleRemainCards = (await handCards.allTextContents()).map((t) => t.replace(/\s+/g, ''));
  assert.equal(puzzleRemainCards.filter((t) => t.includes('2')).length, 0, `残局一应已打出 2，剩牌: ${puzzleRemainCards}`);
  assert.equal(puzzleRemainCards.filter((t) => t.includes('6')).length, 2, `残局一应剩两张 6，剩牌: ${puzzleRemainCards}`);
  assert.equal(await btnPass.isDisabled(), true, '两家均不出回到牌权后 #btn-pass 应禁用');

  const puzzleRegainBanner = (await turnBanner.textContent())?.trim() ?? '';
  assert.ok(
    puzzleRegainBanner.includes('牌权归你'),
    `残局一牌权回归后状态应含“牌权归你”，实际为: "${puzzleRegainBanner}"`
  );

  await page.locator('#btn-puzzle-exit').click();
  await page.locator('.mode-btn[data-mode="normal"]').click();

  await page.waitForFunction(() => {
    const cards = document.querySelectorAll('#player-hand .hand-card');
    const hint = document.querySelector('#btn-hint');
    return cards.length === 16 && Boolean(hint && !hint.disabled);
  }, { timeout: 15_000 });

  // 2. 正式局验证：能管必管、禁用时按 p 不越权过牌、完整结算与下局先手
  assert.equal(await btnPass.isDisabled(), true, '正式局开局领出时 #btn-pass 应禁用');

  const deadline = Date.now() + 60_000;
  let settled = false;
  let playTurns = 0;
  let passTurns = 0;
  let blockedPassChecks = 0;

  while (Date.now() < deadline) {
    const remainingMs = Math.max(1_000, deadline - Date.now());
    const state = await page.waitForFunction(() => {
      const modal = document.querySelector('#modal-settlement');
      if (modal) {
        const style = window.getComputedStyle(modal);
        const rect = modal.getBoundingClientRect();
        if (style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0) {
          return 'settled';
        }
      }
      const hint = document.querySelector('#btn-hint');
      const pass = document.querySelector('#btn-pass');
      if ((hint && !hint.disabled) || (pass && !pass.disabled)) {
        return 'turn';
      }
      return false;
    }, { timeout: remainingMs });

    if ((await state.jsonValue()) === 'settled') {
      settled = true;
      break;
    }

    assert.equal(await btnHint.isEnabled(), true, '轮到玩家操作时 #btn-hint 必须可用');

    if (await btnPass.isEnabled()) {
      await btnPass.click();
      passTurns++;
      await page.waitForFunction(() => {
        const modal = document.querySelector('#modal-settlement');
        if (modal) {
          const style = window.getComputedStyle(modal);
          const rect = modal.getBoundingClientRect();
          if (style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0) {
            return true;
          }
        }
        const pass = document.querySelector('#btn-pass');
        return Boolean(pass && pass.disabled);
      }, { timeout: 5_000 });
      continue;
    }

    const beforeCount = await handCards.count();
    await page.keyboard.press('p');
    await page.waitForTimeout(30);
    assert.equal(await btnHint.isEnabled(), true, '#btn-pass 禁用时按键盘 p 不应过牌');
    assert.equal(await btnPass.isDisabled(), true, '#btn-pass 禁用时按键盘 p 后仍应保持禁用');
    assert.equal(await handCards.count(), beforeCount, '按键盘 p 不应改变玩家手牌数');
    assert.equal(await modalSettlement.isVisible(), false, '按键盘 p 不应意外触发结算');
    blockedPassChecks++;

    await btnHint.click();
    await waitPlayEnabled();
    await btnPlay.click();
    playTurns++;

    await page.waitForFunction(
      (prevCount) => {
        const modal = document.querySelector('#modal-settlement');
        if (modal) {
          const style = window.getComputedStyle(modal);
          const rect = modal.getBoundingClientRect();
          if (style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0) {
            return true;
          }
        }
        return document.querySelectorAll('#player-hand .hand-card').length < prevCount;
      },
      beforeCount,
      { timeout: 5_000 }
    );
  }

  assert.ok(settled, '等待结算弹窗 #modal-settlement 超时');
  assert.ok(playTurns >= 1, '正式局中玩家应至少出牌一次');
  assert.ok(blockedPassChecks >= 1, '应至少验证一次禁用不出时按键盘 p 未过牌');

  const rows = await page.locator('#settlement-body .settle-row').evaluateAll((els) =>
    els.map((el, seat) => ({
      seat,
      isWinner: el.classList.contains('is-winner'),
      remain: el.querySelectorAll('.mini-card').length,
      deltaText: el.querySelector('.settle-delta')?.textContent?.trim() ?? '',
      totalText: el.querySelector('.settle-total')?.textContent?.trim() ?? '',
      bombDeltaText: el.getAttribute('data-bomb-delta')?.trim() ?? '',
      handDeltaText: el.getAttribute('data-hand-delta')?.trim() ?? '',
    }))
  );

  assert.equal(rows.length, 3, `结算行数应为 3，实际为 ${rows.length}`);

  const parsed = rows.map((r) => ({
    ...r,
    name: SEAT_NAMES[r.seat],
    delta: parseIntStrict(r.deltaText),
    total: parseIntStrict(r.totalText),
    bombDelta: parseIntStrict(r.bombDeltaText),
    handDelta: parseIntStrict(r.handDeltaText),
  }));

  const winners = parsed.filter((r) => r.isWinner);
  assert.equal(winners.length, 1, `赢家数量应为 1，实际为 ${winners.length}`);
  const winner = winners[0];
  assert.equal(winner.remain, 0, `赢家剩牌应为 0，实际为 ${winner.remain}`);
  assert.ok(winner.seat >= 0 && winner.seat <= 2, `赢家座位异常: ${winner.seat}`);

  let totalPenalty = 0;
  let bombDeltaSum = 0;
  for (const r of parsed) {
    assert.equal(
      r.delta,
      r.bombDelta + r.handDelta,
      `座位 ${r.seat} 净变化应等于炸弹分与剩牌分之和`
    );
    bombDeltaSum += r.bombDelta;
    if (!r.isWinner) {
      assert.ok(r.remain >= 1 && r.remain <= 16, `座位 ${r.seat} 剩牌数异常: ${r.remain}`);
      const penalty = expectedPenalty(r.remain);
      assert.equal(r.handDelta, penalty ? -penalty : 0, '扣分错误');
      totalPenalty += penalty;
    }
    assert.equal(
      r.total,
      INITIAL_SCORE + r.delta,
      `座位 ${r.seat} 最新总分应为 ${INITIAL_SCORE + r.delta}，实际为 ${r.total}`
    );
  }

  assert.equal(bombDeltaSum, 0, `炸弹净变化总和应为 0，实际为 ${bombDeltaSum}`);
  assert.equal(winner.handDelta, totalPenalty, `赢家得分应为 ${totalPenalty}，实际为 ${winner.handDelta}`);
  assert.equal(
    parsed.reduce((sum, r) => sum + r.delta, 0),
    0,
    '三家分数变化之和应为 0'
  );
  assert.equal(
    parsed.reduce((sum, r) => sum + r.total, 0),
    INITIAL_SCORE * 3,
    `三家总分守恒应为 ${INITIAL_SCORE * 3}`
  );

  await page.evaluate(() => {
    window.__bannerLog = [];
    const el = document.querySelector('#turn-banner');
    if (!el) return;
    const push = () => {
      const text = (el.textContent || '').trim();
      if (text && window.__bannerLog[window.__bannerLog.length - 1] !== text) {
        window.__bannerLog.push(text);
      }
    };
    window.__bannerObserver = new MutationObserver(push);
    window.__bannerObserver.observe(el, { childList: true, characterData: true, subtree: true });
  });

  await modalSettlement.locator('[data-action="next-round"]').click();
  await modalSettlement.waitFor({ state: 'hidden', timeout: 10_000 });

  const expectedNextBanner =
    winner.seat === 0
      ? '新局开始，轮到你先手领出'
      : `第 2 局开始，由 ${winner.name} 先手领出`;

  await page.waitForFunction(
    (target) => {
      const log = window.__bannerLog || [];
      const cur = (document.querySelector('#turn-banner')?.textContent || '').trim();
      return log.some((t) => t.includes(target)) || cur.includes(target);
    },
    expectedNextBanner,
    { timeout: 10_000 }
  );

  const bannerLog = await page.evaluate(() => {
    window.__bannerObserver?.disconnect();
    return window.__bannerLog || [];
  });

  console.log('PASS: 跑得快残局牌权、强制管牌、计分与下局先手验收通过');
  console.log(`残局一牌权回归提示: "${puzzleRegainBanner}"`);
  console.log(`正式局统计: 出牌 ${playTurns} 次 | 无牌不出 ${passTurns} 次 | 拦截键盘 p ${blockedPassChecks} 次`);
  console.log(`本局赢家: 座位${winner.seat} ${winner.name} (剩${winner.remain}张)`);
  console.log('实际结算:');
  for (const r of parsed) {
    console.log(
      `  座位${r.seat} ${r.name}: 剩${r.remain}张 | 变化 ${r.delta >= 0 ? `+${r.delta}` : r.delta} | 总分 ${r.total}${r.isWinner ? ' [WIN]' : ''}`
    );
  }
  console.log(`下局先手验证: "${expectedNextBanner}" (捕获日志: ${JSON.stringify(bannerLog)})`);
} finally {
  await browser.close();
}
