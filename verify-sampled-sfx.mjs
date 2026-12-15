import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const GAME_URL = process.env.GAME_URL || 'http://127.0.0.1:5173/';
const MARKERS_PATH = path.resolve('audio/table-sfx.json');
const OFFSET_EPS = 0.03;

const PRESET_BOMB = [
  ['3♠', '3♥', '3♣', '3♦', '6♠'],
  ['4♠', '4♥', '4♣', '4♦', '7♠'],
  ['8♠', '8♥'],
];

const PRESET_SINGLE = [
  ['3♠', '6♠', '9♣'],
  ['7♠', '7♥', '9♥'],
  ['8♠', '8♥'],
];

function loadMarkers(filePath = MARKERS_PATH) {
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const table = raw.markers ?? raw.spritemap ?? raw.sprite ?? raw;
  const scale = raw.unit === 'ms' ? 0.001 : 1;
  const list = [];
  const pushEntry = (name, val) => {
    if (Array.isArray(val) && typeof val[0] === 'number') {
      list.push({ name, offset: val[0] * scale, duration: val[1] != null ? val[1] * scale : null });
    } else if (val && typeof val === 'object') {
      const off = val.offset ?? val.start;
      if (typeof off === 'number') {
        const dur = val.duration ?? (typeof val.end === 'number' ? val.end - off : null);
        list.push({ name, offset: off * scale, duration: dur != null ? dur * scale : null });
      }
    }
  };
  for (const [name, val] of Object.entries(table)) {
    if (Array.isArray(val) && typeof val[0] !== 'number') {
      for (const item of val) pushEntry(name, item);
    } else {
      pushEntry(name, val);
    }
  }
  assert.ok(list.length > 0, `No audio sprite markers found in ${filePath}`);
  return list;
}

function matchMarker(ev, markers) {
  let best = null;
  let bestDiff = Infinity;
  for (const m of markers) {
    const diff = Math.abs(ev.offset - m.offset);
    if (diff <= OFFSET_EPS && diff < bestDiff) {
      best = m;
      bestDiff = diff;
    }
  }
  return best;
}

function isCue(markerName, cue) {
  if (!markerName) return false;
  const m = markerName.toLowerCase();
  const c = cue.toLowerCase();
  return m === c || m.startsWith(`${c}_`) || m.startsWith(`${c}-`) || new RegExp(`^${c}\\d+$`).test(m);
}

async function getEvents(page, markers) {
  const raw = await page.evaluate(() => window.__sfxEvents.slice());
  return raw.map((ev) => ({ ...ev, marker: matchMarker(ev, markers)?.name ?? null }));
}

async function waitForEvents(page, markers, predicate, label, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let events = [];
  while (Date.now() < deadline) {
    events = await getEvents(page, markers);
    if (predicate(events)) return events;
    await page.waitForTimeout(100);
  }
  assert.fail(`Timeout waiting for ${label}. Recorded SFX: ${JSON.stringify(events)}`);
}

async function clickCard(page, cardId) {
  const rank = cardId.slice(0, -1);
  const suit = cardId.slice(-1);
  const byAttr = page.locator(`[data-id="${cardId}"], [data-card-id="${cardId}"], [data-card="${cardId}"]`).first();
  if (await byAttr.count()) {
    await byAttr.click({ position: { x: 8, y: 15 }, timeout: 8000 });
    return;
  }
  await page
    .locator('#player-hand .card, #hand .card, .player-hand .card, .hand .card, .card')
    .filter({ hasText: rank })
    .filter({ hasText: suit })
    .first()
    .click();
}

async function openFixturePage(browser, preset, pageErrors) {
  const page = await browser.newPage();
  page.on('pageerror', (err) => pageErrors.push(err));

  await page.addInitScript(() => {
    window.__sfxEvents = [];
    const origStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when, offset, duration) {
      if (!this.loop) {
        const bombEl = document.querySelector('#bomb-cinematic');
        window.__sfxEvents.push({
          t: performance.now(),
          offset: offset ?? 0,
          duration: duration ?? null,
          loop: Boolean(this.loop),
          bombPhase: bombEl ? bombEl.dataset.phase || '' : '',
        });
      }
      return origStart.apply(this, arguments);
    };
  });

  await page.route('**/main.js*', async (route) => {
    const res = await route.fetch();
    const src = await res.text();
    const target = "const isOfflineFile = window.location.protocol === 'file:';";
    const body = src.replace(target, 'const isOfflineFile = true;');
    assert.notEqual(body, src, 'main.js isOfflineFile declaration not found');
    const headers = { ...res.headers(), 'cache-control': 'no-store' };
    delete headers['content-length'];
    await route.fulfill({ status: res.status(), headers, contentType: 'application/javascript; charset=utf-8', body });
  });

  await page.route('**/engine.js*', async (route) => {
    const res = await route.fetch();
    const src = await res.text();
    const renamed = src.replace(/export\s+function\s+deal\s*\(/, 'function __origDeal(');
    assert.notEqual(renamed, src, 'engine.js export function deal( not found');
    const body = `${renamed}
export function deal() {
  const byId = new Map(deck().map((c) => [c.id, c]));
  return ${JSON.stringify(preset)}.map((hand) => hand.map((id) => {
    const card = byId.get(id);
    if (!card) throw new Error('Unknown card id: ' + id);
    return card;
  }));
}
`;
    const headers = { ...res.headers(), 'cache-control': 'no-store' };
    delete headers['content-length'];
    await route.fulfill({ status: res.status(), headers, contentType: 'application/javascript; charset=utf-8', body });
  });

  await page.goto(GAME_URL, { waitUntil: 'domcontentloaded' });

  const soundBtn = page
    .locator('#btn-sound, #btn-audio, [data-action="audio"], [aria-label*="声音"], [aria-label*="音效"], button[title*="音"]')
    .first();
  await soundBtn.waitFor({ state: 'visible', timeout: 10000 });
  await soundBtn.click();
  await page.keyboard.press('Escape');

  await page
    .locator('#player-hand .card, #hand .card, .player-hand .card, .hand .card, [data-card-id], [data-id]')
    .first()
    .waitFor({ state: 'visible', timeout: 10000 });

  return page;
}

const markers = loadMarkers();
const pageErrors = [];
const browser = await chromium.launch({
  headless: true,
  channel: 'chrome',
  args: ['--disable-webgl'],
});

try {
  // Test 1: restart 3-wave deal, select four 3s, player + right bomb impact, left pass
  const page1 = await openFixturePage(browser, PRESET_BOMB, pageErrors);
  await page1.evaluate(() => {
    window.__sfxEvents.length = 0;
  });

  await page1.locator('#btn-restart').click();
  await page1.locator('#btn-confirm-restart').click();

  const afterDeal = await waitForEvents(
    page1,
    markers,
    (evs) => evs.filter((e) => isCue(e.marker, 'deal')).length >= 3,
    'deal >= 3'
  );
  const dealCount = afterDeal.filter((e) => isCue(e.marker, 'deal')).length;
  assert.ok(dealCount >= 3, `Expected deal >= 3, got ${dealCount}`);

  for (const id of ['3♠', '3♥', '3♣', '3♦']) {
    await clickCard(page1, id);
  }
  const afterSelect = await waitForEvents(
    page1,
    markers,
    (evs) => evs.some((e) => isCue(e.marker, 'select')),
    'select sfx'
  );
  assert.ok(afterSelect.some((e) => isCue(e.marker, 'select')), 'Expected select sfx on card selection');

  await page1.locator('#btn-play').click();

  const afterBombRound = await waitForEvents(
    page1,
    markers,
    (evs) =>
      evs.filter((e) => isCue(e.marker, 'bomb')).length >= 2 &&
      evs.some((e) => isCue(e.marker, 'pass')),
    '2 bomb hits (player + right) and pass (left)'
  );

  const bombEvents = afterBombRound.filter((e) => isCue(e.marker, 'bomb'));
  assert.ok(bombEvents.length >= 2, `Expected >= 2 bomb events, got ${bombEvents.length}`);
  for (const ev of bombEvents) {
    assert.equal(ev.bombPhase, 'impact', `Expected #bomb-cinematic.dataset.phase="impact" on bomb hit, got "${ev.bombPhase}"`);
  }
  assert.ok(afterBombRound.some((e) => isCue(e.marker, 'pass')), 'Expected pass sfx during round');

  const bombOffsets = bombEvents.map((e) => e.offset);
  await page1.close();

  // Test 2: non-bomb preset, lead single 6♠, verify single marker distinct from bomb
  const page2 = await openFixturePage(browser, PRESET_SINGLE, pageErrors);
  await page2.evaluate(() => {
    window.__sfxEvents.length = 0;
  });

  await clickCard(page2, '6♠');
  await page2.locator('#btn-play').click();

  const afterSingle = await waitForEvents(
    page2,
    markers,
    (evs) => evs.some((e) => isCue(e.marker, 'single')),
    'single sfx on 6♠ lead'
  );

  const singleEv = afterSingle.find((e) => isCue(e.marker, 'single'));
  assert.ok(singleEv, 'Expected single sfx event');
  assert.equal(
    afterSingle.filter((e) => isCue(e.marker, 'bomb')).length,
    0,
    'Expected no bomb sfx in non-bomb single preset'
  );
  for (const bOff of bombOffsets) {
    assert.ok(
      Math.abs(singleEv.offset - bOff) > OFFSET_EPS,
      `Expected single offset (${singleEv.offset}) distinct from bomb offset (${bOff})`
    );
  }
  await page2.close();

  assert.equal(pageErrors.length, 0, `Unexpected browser pageerrors: ${pageErrors.map((e) => e.message).join('; ')}`);
  console.log(
    `PASS verify-sampled-sfx: deal=${dealCount}, bomb=${bombEvents.length} (impact verified), pass>=1, single=${singleEv.offset.toFixed(3)}s distinct from bomb=${bombOffsets[0].toFixed(3)}s`
  );
} finally {
  await browser.close();
}
