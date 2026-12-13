import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const URL = 'http://127.0.0.1:5173/';
const INITIAL_SCORE = 500;

function parseIntStrict(text) {
  const n = Number.parseInt(String(text).trim(), 10);
  assert.ok(Number.isInteger(n), `无法解析整数: ${JSON.stringify(text)}`);
  return n;
}

function buildInjectedDeal(preset) {
  return `
export function deal() {
  const orig = __origDeal();
  const sample = Array.isArray(orig) ? orig[0] : orig?.hands?.[0];
  const desc = Array.isArray(sample) && sample.length > 1 && sample[0].r > sample[sample.length - 1].r;
  const pool = deck();
  const used = new Set();
  const take = (ranks) =>
    ranks.map((r) => {
      let idx = pool.findIndex((c, i) => !used.has(i) && c.r === r && c.s === '♠');
      if (idx === -1) idx = pool.findIndex((c, i) => !used.has(i) && c.r === r);
      if (idx === -1) throw new Error('牌池不足: r=' + r);
      used.add(idx);
      return pool[idx];
    });
  const hands = ${JSON.stringify(preset)}.map((ranks) =>
    take(ranks).sort((a, b) => (desc ? b.r - a.r : a.r - b.r))
  );
  if (Array.isArray(orig)) return hands;
  if (orig && Array.isArray(orig.hands)) {
    const out = { ...orig, hands };
    if ('first' in out) out.first = 0;
    if ('starter' in out) out.starter = 0;
    return out;
  }
  return hands;
}
`;
}

async function openScenario(browser, handsRanks) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route(/\/engine\.js(\?.*)?$/, async (route) => {
    const res = await route.fetch();
    const text = await res.text();
    assert.match(text, /export\s+function\s+deal\s*\(/, 'engine.js 未找到 export function deal');
    const patched =
      text.replace(/export\s+function\s+deal\s*\(/, 'function __origDeal(') +
      '\n' +
      buildInjectedDeal(handsRanks);
    await route.fulfill({
      status: 200,
      contentType: 'application/javascript; charset=utf-8',
      body: patched,
    });
  });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    (n) => document.querySelectorAll('#player-hand .hand-card').length === n,
    handsRanks[0].length,
    { timeout: 15000 }
  );
  return { context, page };
}

async function selectCardsByRank(page, rankLabel, expectedCount) {
  const ids = await page.locator('#player-hand .hand-card').evaluateAll(
    (els, rank) =>
      els
        .map((el) => el.getAttribute('data-card-id') || '')
        .filter((id) => id.slice(0, -1) === rank),
    rankLabel
  );
  assert.equal(ids.length, expectedCount, `手牌中点数 ${rankLabel} 数量应为 ${expectedCount}`);
  for (const id of ids) {
    const card = page.locator(`#player-hand .hand-card[data-card-id="${id}"]`);
    await card.click({ position: { x: 12, y: 16 } });
  }
  const selected = await page.locator('#player-hand .hand-card.is-selected').count();
  assert.equal(selected, expectedCount, `已选中牌数应为 ${expectedCount}，实际为 ${selected}`);
}

async function waitScores(page, expected, timeout = 15000) {
  await page.waitForFunction(
    (exp) =>
      exp.every((val, i) => {
        const el = document.querySelector(`#score-${i}`);
        return el && Number.parseInt(el.textContent.trim(), 10) === val;
      }),
    expected,
    { timeout }
  );
}

async function readSettlement(page) {
  await page.locator('#modal-settlement').waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForFunction(
    () => document.querySelectorAll('#settlement-body .settle-row').length === 3,
    null,
    { timeout: 10000 }
  );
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
  return rows.map((r) => ({
    ...r,
    delta: parseIntStrict(r.deltaText),
    total: parseIntStrict(r.totalText),
    bombDelta: parseIntStrict(r.bombDeltaText),
    handDelta: parseIntStrict(r.handDeltaText),
  }));
}

function assertBaseSettlement(rows, expectedBombDeltas, winnerSeat) {
  assert.equal(rows.length, 3);
  assert.deepEqual(
    rows.map((r) => r.bombDelta),
    expectedBombDeltas,
    '炸弹分与预期不符'
  );
  assert.equal(rows.reduce((s, r) => s + r.bombDelta, 0), 0, '炸弹分应守恒');
  assert.equal(rows.reduce((s, r) => s + r.handDelta, 0), 0, '剩牌分应守恒');
  assert.equal(rows.reduce((s, r) => s + r.total, 0), INITIAL_SCORE * 3, '三人总分不变');
  assert.equal(rows[winnerSeat].isWinner, true, `座位 ${winnerSeat} 应为赢家`);
  assert.equal(rows[winnerSeat].remain, 0, '赢家剩牌应为 0');
  for (const r of rows) {
    assert.equal(r.delta, r.bombDelta + r.handDelta, '净变化应为炸弹分+剩牌分');
    assert.equal(r.total, INITIAL_SCORE + r.delta, '累计分错误');
  }
}

const launchOpts = {
  headless: true,
  args: ['--disable-webgl'],
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
};

const browser = await chromium.launch(launchOpts);

try {
  // 场景 A：3333+6 炸弹无人管，先得(520,490,490)，出完6结算
  {
    const { context, page } = await openScenario(browser, [[3, 3, 3, 3, 6], [5, 5], [7, 7]]);
    try {
      await selectCardsByRank(page, '3', 4);
      await page.locator('#btn-play').click();
      await waitScores(page, [520, 490, 490]);
      await page.locator('#btn-hint:not([disabled])').waitFor({ state: 'visible', timeout: 15000 });
      await selectCardsByRank(page, '6', 1);
      await page.locator('#btn-play').click();
      const rows = await readSettlement(page);
      assertBaseSettlement(rows, [20, -10, -10], 0);
      assert.equal(rows[1].handDelta, rows[2].handDelta);
      assert.ok(rows[1].handDelta <= 0);
    } finally {
      await context.close();
    }
  }

  // 场景 B：3333+6 被右家 4444+7 反炸，我点不出，右家重获牌权得(490,520,490)
  {
    const { context, page } = await openScenario(browser, [[3, 3, 3, 3, 6], [4, 4, 4, 4, 7], [8, 8]]);
    try {
      await selectCardsByRank(page, '3', 4);
      await page.locator('#btn-play').click();
      await page.locator('#btn-pass:not([disabled])').waitFor({ state: 'visible', timeout: 15000 });
      await waitScores(page, [500, 500, 500], 5000);
      await page.locator('#btn-pass').click();
      await waitScores(page, [490, 520, 490]);
      const rows = await readSettlement(page);
      assertBaseSettlement(rows, [-10, 20, -10], 1);
    } finally {
      await context.close();
    }
  }

  // 场景 D：333444555+6张散牌，点一次提示选中15张并出完结算
  {
    const { context, page } = await openScenario(browser, [
      [3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 7, 8, 9, 10, 11],
      [12, 12],
      [13, 13],
    ]);
    try {
      await page.locator('#btn-hint:not([disabled])').waitFor({ state: 'visible', timeout: 15000 });
      await page.locator('#btn-hint').click();
      await page.waitForFunction(
        () => document.querySelectorAll('#player-hand .hand-card.is-selected').length === 15,
        null,
        { timeout: 5000 }
      );
      await page.locator('#btn-play:not([disabled])').click();
      const rows = await readSettlement(page);
      assertBaseSettlement(rows, [0, 0, 0], 0);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
