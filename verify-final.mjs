import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const BASE_URL = 'http://127.0.0.1:5173/';
const ENGINE_RE = /^http:\/\/127\.0\.0\.1:5173\/(?:.*\/)?engine\.js(?:\?.*)?$/;

async function runScenario(browser, { name, handsSpec, playIds, expected }) {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.route(ENGINE_RE, async (route) => {
      const response = await route.fetch();
      const source = await response.text();
      const renamed = source.replace(
        /export\s+function\s+deal\s*\(/,
        'function __origDeal('
      );
      if (renamed === source) {
        throw new Error('Failed to locate export function deal() in engine.js');
      }
      const patched = `${renamed}
export function deal() {
  const pool = deck();
  const take = (ranks) => ranks.map((r) => {
    const idx = pool.findIndex((c) => c.r === r);
    if (idx === -1) throw new Error('Missing card rank: ' + r);
    return pool.splice(idx, 1)[0];
  });
  return ${JSON.stringify(handsSpec)}.map((ranks) => take(ranks).sort((a, b) => a.r - b.r));
}
`;
      await route.fulfill({
        response,
        body: patched,
        headers: {
          ...response.headers(),
          'content-type': 'application/javascript; charset=utf-8',
          'cache-control': 'no-store',
        },
      });
    });

    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });

    for (const id of playIds) {
      const card = page.locator(`#player-hand .hand-card[data-card-id="${id}"]`);
      await card.waitFor({ state: 'visible', timeout: 15000 });
      await card.click({ position: { x: 12, y: 14 } });
    }

    await page.locator('#btn-play').click();

    await page.waitForFunction(() => {
      const modal = document.querySelector('#modal-settlement');
      if (!modal) return false;
      const st = getComputedStyle(modal);
      const rows = document.querySelectorAll('#settlement-body .settle-row');
      return st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity) > 0 && rows.length === 3;
    }, { timeout: 15000 });

    const rows = await page.locator('#settlement-body .settle-row').evaluateAll((els) =>
      els.map((el) => ({
        bombDelta: Number(el.dataset.bombDelta),
        handDelta: Number(el.dataset.handDelta),
        total: Number((el.querySelector('.settle-total')?.textContent ?? '').replace(/[^\d-]/g, '')),
      }))
    );

    assert.deepEqual(
      rows.map((r) => r.bombDelta),
      expected.bombDelta,
      `${name}: bombDelta mismatch`
    );
    assert.deepEqual(
      rows.map((r) => r.handDelta),
      expected.handDelta,
      `${name}: handDelta mismatch`
    );
    assert.deepEqual(
      rows.map((r) => r.total),
      expected.total,
      `${name}: total mismatch`
    );

    console.log(`PASS ${name}:`, rows);
  } finally {
    await context.close();
  }
}

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--disable-webgl'],
});

try {
  await runScenario(browser, {
    name: 'Scenario 1: Human first-hand bomb out',
    handsSpec: [
      [3, 3, 3, 3],
      [4, 5, 6, 7, 8],
      [4, 5, 6, 7, 8, 9, 10, 11],
    ],
    playIds: ['3♠', '3♥', '3♣', '3♦'],
    expected: {
      bombDelta: [20, -10, -10],
      handDelta: [15, -5, -10],
      total: [535, 485, 480],
    },
  });

  await runScenario(browser, {
    name: 'Scenario 2: Right AI 4-bomb over 3-bomb out',
    handsSpec: [
      [3, 3, 3, 3, 6],
      [4, 4, 4, 4],
      [5, 5],
    ],
    playIds: ['3♠', '3♥', '3♣', '3♦'],
    expected: {
      bombDelta: [-10, 20, -10],
      handDelta: [0, 0, 0],
      total: [490, 520, 490],
    },
  });
} finally {
  await browser.close();
}
