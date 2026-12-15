import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const GAME_URL = process.env.GAME_URL || 'http://127.0.0.1:5173/';
const ALLOWED_ORIGIN = new URL(GAME_URL).origin;
const QA_DIR = 'qa';

const BOMB_PRESET = {
  me: ['3♠', '3♥', '3♣', '3♦', '6♠'],
  right: ['4♠', '4♥', '4♣', '4♦', '7♠'],
  left: ['8♠', '8♥'],
};

const NORMAL_PRESET = {
  me: ['6♠', '9♠', '10♥'],
  right: ['7♠', 'J♦'],
  left: ['8♠', 'Q♣'],
};

fs.mkdirSync(QA_DIR, { recursive: true });

async function setupRoutes(page, preset) {
  const blockedUrls = [];

  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (url.startsWith('data:') || url.startsWith('blob:')) {
      return route.continue();
    }
    let origin = '';
    try {
      origin = new URL(url).origin;
    } catch {
      blockedUrls.push(url);
      return route.abort('blockedbyclient');
    }
    if (origin !== ALLOWED_ORIGIN) {
      blockedUrls.push(url);
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });

  await page.route('**/main.js*', async (route) => {
    const res = await route.fetch();
    const src = await res.text();
    const target = "const isOfflineFile = window.location.protocol === 'file:';";
    assert.ok(src.includes(target), 'main.js missing expected isOfflineFile declaration');
    const patched = src.replace(target, 'const isOfflineFile = true;');
    await route.fulfill({ response: res, body: patched });
  });

  await page.route('**/engine.js*', async (route) => {
    const res = await route.fetch();
    const src = await res.text();
    const dealRe = /export\s+function\s+deal\s*\(/;
    assert.ok(dealRe.test(src), 'engine.js missing expected export function deal(');
    const patched =
      src.replace(dealRe, 'function __origDeal(') +
      `
export function deal(...args) {
  const orig = __origDeal(...args);
  const all = deck();
  const byId = new Map(all.map((c) => [c.id, c]));
  const pick = (ids) => ids.map((id) => {
    const card = byId.get(id);
    if (!card) throw new Error('Preset card missing from deck(): ' + id);
    return card;
  });
  const me = pick(${JSON.stringify(preset.me)});
  const right = pick(${JSON.stringify(preset.right)});
  const left = pick(${JSON.stringify(preset.left)});
  if (orig && typeof orig === 'object') {
    if (Array.isArray(orig)) return [me, right, left];
    if (orig.hands && typeof orig.hands === 'object') {
      return { ...orig, hands: { ...orig.hands, me, right, left } };
    }
    return { ...orig, me, right, left };
  }
  return { me, right, left };
}
`;
    await route.fulfill({ response: res, body: patched });
  });

  return blockedUrls;
}

async function installCinematicObserver(page) {
  await page.evaluate(() => {
    const state = {
      events: [],
      created: false,
      everVisible: false,
      lastKey: '',
    };
    window.__BOMB_LOG__ = state;

    const isVisible = (el) => {
      if (!el || !el.isConnected || el.hidden) return false;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const inspect = () => {
      const el = document.querySelector('#bomb-cinematic');
      if (!el) {
        if (state.lastKey !== 'absent') {
          state.lastKey = 'absent';
          state.events.push({ t: performance.now(), visible: false, phase: null, renderer: null, pointerEvents: null });
        }
        return;
      }
      state.created = true;
      const visible = isVisible(el);
      if (visible) state.everVisible = true;
      const phase = el.getAttribute('data-phase') || '';
      const renderer = el.getAttribute('data-renderer') || '';
      const pointerEvents = getComputedStyle(el).pointerEvents;
      const key = `${visible}|${phase}|${renderer}`;
      if (key !== state.lastKey) {
        state.lastKey = key;
        state.events.push({ t: performance.now(), visible, phase, renderer, pointerEvents });
      }
    };

    const observer = new MutationObserver(inspect);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-phase', 'data-renderer', 'class', 'style', 'hidden'],
    });
    inspect();
  });
}

async function waitForDealReady(page) {
  await page.waitForSelector('#btn-hint', { state: 'visible', timeout: 15000 });
  await page.waitForFunction(
    () => {
      const btn = document.querySelector('#btn-hint');
      return Boolean(btn && !btn.disabled);
    },
    null,
    { timeout: 15000 }
  );
}

async function getCardLocator(page, cardId) {
  const selectors = [
    `[data-card-id="${cardId}"]`,
    `[data-id="${cardId}"]`,
    `[data-card="${cardId}"]`,
    `[aria-label="${cardId}"]`,
  ];
  for (const sel of selectors) {
    const loc = page.locator(sel).first();
    if (await loc.count()) return loc;
  }
  const rank = cardId.slice(0, -1);
  const suit = cardId.slice(-1);
  const fallback = page
    .locator('#hand-me .card, .hand-me .card, .player-hand .card, .card')
    .filter({ hasText: rank })
    .filter({ hasText: suit })
    .first();
  assert.ok(await fallback.count(), `Card not found in hand: ${cardId}`);
  return fallback;
}

async function clickCardsAndPlay(page, cardIds) {
  for (const id of cardIds) {
    const loc = await getCardLocator(page, id);
    await loc.click({ position: { x: 8, y: 15 }, timeout: 8000 });
  }
  await page.waitForFunction(
    () => {
      const btn = document.querySelector('#btn-play');
      return Boolean(btn && !btn.disabled);
    },
    null,
    { timeout: 8000 }
  );
  await page.locator('#btn-play').click({ timeout: 30_000 });
}

async function waitForCinematicHiddenAndPassEnabled(page) {
  await page.waitForFunction(
    () => {
      const el = document.querySelector('#bomb-cinematic');
      const hidden =
        !el ||
        el.hidden ||
        (() => {
          const cs = getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          return (
            cs.display === 'none' ||
            cs.visibility === 'hidden' ||
            parseFloat(cs.opacity) === 0 ||
            rect.width === 0 ||
            rect.height === 0
          );
        })();
      const passBtn = document.querySelector('#btn-pass');
      return hidden && Boolean(passBtn && !passBtn.disabled);
    },
    null,
    { timeout: 15000 }
  );
}

const CAPTURE_PRESET = {
  me: ['3♠', '3♥', '3♣', '3♦', '6♠'],
  right: ['7♠', '9♦'],
  left: ['8♠', '10♣'],
};

async function waitForCinematicHidden(page, timeout = 15000) {
  await page.waitForFunction(
    () => {
      const el = document.querySelector('#bomb-cinematic');
      if (!el || el.hidden) return true;
      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return (
        cs.display === 'none' ||
        cs.visibility === 'hidden' ||
        parseFloat(cs.opacity) === 0 ||
        rect.width === 0 ||
        rect.height === 0
      );
    },
    null,
    { timeout }
  );
}

async function captureBombScreenshots(browser, mode) {
  const isMobile = mode === 'mobile';
  const context = await browser.newContext(
    isMobile
      ? { viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' }
      : { viewport: { width: 1360, height: 900 } }
  );

  if (isMobile) {
    await context.addInitScript(() => {
      const origGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        if (typeof type === 'string' && type.toLowerCase().includes('webgl')) {
          return null;
        }
        return origGetContext.call(this, type, ...args);
      };
    });
  }

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err));

  try {
    await setupRoutes(page, CAPTURE_PRESET);
    await page.route('**/bomb-effect.js*', async (route) => {
      const res = await route.fetch();
      const src = await res.text();
      const patched = src
        .replace(/const\s+FLIGHT_MS\s*=\s*310\s*;/, 'const FLIGHT_MS = 1300;')
        .replace(/(\bTOTAL_MS\s*=\s*)720\b/, '$12500')
        .replace(/(\bREDUCED_TOTAL_MS\s*=\s*)460\b/, '$11300');
      await route.fulfill({ response: res, body: patched });
    });

    await page.goto(GAME_URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await waitForDealReady(page);
    await clickCardsAndPlay(page, ['3♠', '3♥', '3♣', '3♦']);

    if (isMobile) {
      await page.waitForFunction(
        () => {
          const el = document.querySelector('#bomb-cinematic');
          if (!el || el.hidden) return false;
          const cs = getComputedStyle(el);
          const phase = el.getAttribute('data-phase');
          return cs.display !== 'none' && cs.visibility !== 'hidden' && (phase === 'flight' || phase === 'impact');
        },
        null,
        { timeout: 8000 }
      );
      await page.waitForTimeout(100);
      await page.screenshot({ path: `${QA_DIR}/bomb-mobile.png` });
      assert.equal(pageErrors.length, 0, `Mobile capture pageErrors: ${pageErrors.map((e) => e.message).join('; ')}`);
      return [`${QA_DIR}/bomb-mobile.png`];
    }

    await page.waitForFunction(
      () => {
        const el = document.querySelector('#bomb-cinematic');
        if (!el || el.hidden) return false;
        const cs = getComputedStyle(el);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && el.getAttribute('data-phase') === 'flight';
      },
      null,
      { timeout: 8000 }
    );
    await page.waitForTimeout(350);
    await page.screenshot({ path: `${QA_DIR}/bomb-3d.png` });

    await page.waitForFunction(
      () => {
        const el = document.querySelector('#bomb-cinematic');
        if (!el || el.hidden) return false;
        const cs = getComputedStyle(el);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && el.getAttribute('data-phase') === 'impact';
      },
      null,
      { timeout: 8000 }
    );
    await page.waitForTimeout(100);
    await page.screenshot({ path: `${QA_DIR}/bomb-impact.png` });

    assert.equal(pageErrors.length, 0, `Desktop capture pageErrors: ${pageErrors.map((e) => e.message).join('; ')}`);
    return [`${QA_DIR}/bomb-3d.png`, `${QA_DIR}/bomb-impact.png`];
  } finally {
    await context.close();
  }
}

async function runGroup1DesktopWebGL(browser) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err));

  try {
    await setupRoutes(page, BOMB_PRESET);
    await page.goto(GAME_URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await waitForDealReady(page);
    await installCinematicObserver(page);

    await clickCardsAndPlay(page, ['3♠', '3♥', '3♣', '3♦']);

    await page.waitForSelector('.play-slot-right .played-group.is-bomb', {
      state: 'visible',
      timeout: 12000,
    });

    await page.waitForFunction(
      () => {
        const evs = (window.__BOMB_LOG__?.events || []).filter((e) => e.visible);
        const flights = evs.filter((e) => e.phase === 'flight').length;
        const impacts = evs.filter((e) => e.phase === 'impact').length;
        return flights >= 2 && impacts >= 2;
      },
      null,
      { timeout: 12000 }
    );

    await waitForCinematicHidden(page, 15000);

    const log = await page.evaluate(() => window.__BOMB_LOG__);
    const visibleEvents = log.events.filter((e) => e.visible);
    const flightCount = visibleEvents.filter((e) => e.phase === 'flight').length;
    const impactCount = visibleEvents.filter((e) => e.phase === 'impact').length;
    const lastEvent = log.events[log.events.length - 1];

    assert.ok(flightCount >= 2, `Expected >=2 flight phases in Group 1, got ${flightCount}`);
    assert.ok(impactCount >= 2, `Expected >=2 impact phases in Group 1, got ${impactCount}`);
    assert.equal(lastEvent?.visible, false, 'Expected #bomb-cinematic to be hidden/recycled at end of Group 1');

    for (const ev of visibleEvents) {
      assert.equal(ev.pointerEvents, 'none', `Overlay pointer-events must be none, got ${ev.pointerEvents}`);
      if (ev.renderer) {
        assert.equal(ev.renderer, 'webgl', `Expected webgl renderer throughout Group 1, got ${ev.renderer}`);
      }
    }
    assert.equal(pageErrors.length, 0, `Group 1 pageErrors: ${pageErrors.map((e) => e.message).join('; ')}`);

    await context.close();
    const screenshots = await captureBombScreenshots(browser, 'desktop');

    return {
      status: 'PASS',
      renderer: 'webgl',
      flightCount,
      impactCount,
      screenshots,
    };
  } finally {
    await context.close();
  }
}

async function runGroup2MobileCanvasFallback(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  });
  await context.addInitScript(() => {
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (typeof type === 'string' && type.toLowerCase().includes('webgl')) {
        return null;
      }
      return origGetContext.call(this, type, ...args);
    };
  });

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err));

  try {
    await setupRoutes(page, BOMB_PRESET);
    await page.goto(GAME_URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await waitForDealReady(page);
    await installCinematicObserver(page);

    await clickCardsAndPlay(page, ['3♠', '3♥', '3♣', '3♦']);

    await page.waitForSelector('.play-slot-right .played-group.is-bomb', {
      state: 'visible',
      timeout: 12000,
    });

    await page.waitForFunction(
      () => {
        const evs = (window.__BOMB_LOG__?.events || []).filter((e) => e.visible);
        return evs.some((e) => e.phase === 'impact') && evs.some((e) => e.renderer === 'canvas');
      },
      null,
      { timeout: 12000 }
    );

    await waitForCinematicHidden(page, 15000);

    const log = await page.evaluate(() => window.__BOMB_LOG__);
    const visibleEvents = log.events.filter((e) => e.visible);
    const impactCount = visibleEvents.filter((e) => e.phase === 'impact').length;
    const lastEvent = log.events[log.events.length - 1];

    assert.ok(visibleEvents.length > 0, 'Expected visible bomb cinematic events in Group 2');
    assert.ok(impactCount >= 1, `Expected >=1 impact phase in Group 2, got ${impactCount}`);
    assert.equal(lastEvent?.visible, false, 'Expected #bomb-cinematic to be hidden/recycled at end of Group 2');

    for (const ev of visibleEvents) {
      assert.equal(ev.pointerEvents, 'none', `Overlay pointer-events must be none, got ${ev.pointerEvents}`);
      if (ev.renderer) {
        assert.equal(ev.renderer, 'canvas', `Expected canvas fallback renderer in Group 2, got ${ev.renderer}`);
      }
    }
    assert.equal(pageErrors.length, 0, `Group 2 pageErrors: ${pageErrors.map((e) => e.message).join('; ')}`);

    await context.close();
    const screenshots = await captureBombScreenshots(browser, 'mobile');

    return {
      status: 'PASS',
      renderer: 'canvas',
      impactCount,
      screenshots,
    };
  } finally {
    await context.close();
  }
}

async function runGroup3NormalPlayNoCinematic(browser) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err));

  try {
    await setupRoutes(page, NORMAL_PRESET);
    await page.goto(GAME_URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await waitForDealReady(page);
    await installCinematicObserver(page);

    await clickCardsAndPlay(page, ['6♠']);
    await page.waitForTimeout(1800);

    const check = await page.evaluate(() => {
      const el = document.querySelector('#bomb-cinematic');
      const visibleNow =
        Boolean(el) &&
        !el.hidden &&
        getComputedStyle(el).display !== 'none' &&
        getComputedStyle(el).visibility !== 'hidden' &&
        parseFloat(getComputedStyle(el).opacity) > 0;
      return {
        existsNow: Boolean(el),
        visibleNow,
        created: Boolean(window.__BOMB_LOG__?.created),
        everVisible: Boolean(window.__BOMB_LOG__?.everVisible),
      };
    });

    assert.equal(check.visibleNow, false, 'Normal play must not display #bomb-cinematic');
    assert.equal(check.everVisible, false, 'Normal play must never show #bomb-cinematic');
    assert.equal(check.created, false, 'Normal play must not create #bomb-cinematic');
    assert.equal(pageErrors.length, 0, `Group 3 pageErrors: ${pageErrors.map((e) => e.message).join('; ')}`);

    return { status: 'PASS', cinematicCreated: check.created, cinematicEverVisible: check.everVisible };
  } finally {
    await context.close();
  }
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    channel: 'chrome',
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });

  try {
    const results = {
      url: GAME_URL,
      group1_desktop_webgl: await runGroup1DesktopWebGL(browser),
      group2_mobile_canvas: await runGroup2MobileCanvasFallback(browser),
      group3_normal_play: await runGroup3NormalPlayNoCinematic(browser),
    };
    console.log(JSON.stringify({ ok: true, results }, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err?.stack || String(err) }, null, 2));
  process.exit(1);
});
