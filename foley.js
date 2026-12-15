import bankUrl from './audio/table-sfx.mp3?url';
import cueMap from './audio/table-sfx.json';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function classifyMove(move) {
  if (!move) return 'single';
  const type = typeof move === 'string' ? move : move.type;

  switch (type) {
    case '单张': return 'single';
    case '对子': return 'pair';
    case '三张': return 'triple';
    case '三带一':
    case '三带二':
    case '顺子':
    case '连对': return 'combo';
    case '飞机': return 'plane';
    case '炸弹': return 'bomb';
  }

  const len = Array.isArray(move)
    ? move.length
    : (Array.isArray(move.cards) ? move.cards.length : (typeof move.count === 'number' ? move.count : 1));

  if (len <= 1) return 'single';
  if (len === 2) return 'pair';
  if (len === 3) return 'triple';
  return 'combo';
}

function seatToPan(seat) {
  if (seat === 0) return 0;
  if (seat === 1) return 0.24;
  if (seat === 2) return -0.24;
  if (typeof seat === 'number' && Number.isFinite(seat)) {
    return clamp(seat, -1, 1) * 0.24;
  }
  return 0;
}

function seatToGainScale(seat) {
  return seat === 1 || seat === 2 ? 0.78 : 1;
}

function createStereoPanner(ctx, pan) {
  if (typeof ctx.createStereoPanner === 'function') {
    const p = ctx.createStereoPanner();
    p.pan.value = clamp(pan, -1, 1);
    return p;
  }
  const p = ctx.createPanner();
  p.panningModel = 'equalpower';
  const x = clamp(pan, -1, 1);
  p.setPosition(x, 0, 1 - Math.abs(x));
  return p;
}

function decodeAudioDataCompat(ctx, arrayBuffer) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const ok = (buf) => {
      if (!settled) {
        settled = true;
        resolve(buf);
      }
    };
    const fail = (err) => {
      if (!settled) {
        settled = true;
        reject(err || new Error('Audio decode failed'));
      }
    };
    try {
      const p = ctx.decodeAudioData(arrayBuffer, ok, fail);
      if (p && typeof p.then === 'function') {
        p.then(ok, fail);
      }
    } catch (err) {
      fail(err);
    }
  });
}

function dataUrlToArrayBuffer(url) {
  const comma = url.indexOf(',');
  if (comma === -1) return Promise.reject(new Error('Invalid data URL'));
  const header = url.slice(5, comma);
  const payload = url.slice(comma + 1);
  const isBase64 = /;base64/i.test(header);
  const binary = isBase64 ? atob(payload) : decodeURIComponent(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return Promise.resolve(bytes.buffer);
}

function loadUrlArrayBuffer(url) {
  if (typeof url === 'string' && url.startsWith('data:')) {
    return dataUrlToArrayBuffer(url);
  }
  if (typeof fetch === 'function') {
    return fetch(url).then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.arrayBuffer();
    });
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.responseType = 'arraybuffer';
    xhr.onload = () => {
      if ((xhr.status >= 200 && xhr.status < 300) || (xhr.status === 0 && xhr.response)) {
        resolve(xhr.response);
      } else {
        reject(new Error(`XHR ${xhr.status}`));
      }
    };
    xhr.onerror = () => reject(new Error('XHR network error'));
    xhr.send();
  });
}

export function createFoley(ctx, output) {
  const dest = output || (ctx && ctx.destination) || null;
  let bankBuffer = null;
  let loadPromise = null;
  let pendingFirstTrigger = null;

  const cursorByKey = Object.create(null);
  const lastRateByKey = Object.create(null);
  let lastSelectMs = -Infinity;
  let lastDealMs = -Infinity;

  function pickCue(key) {
    const list = cueMap && Array.isArray(cueMap[key]) ? cueMap[key] : null;
    if (!list || list.length === 0) return null;
    const idx = (cursorByKey[key] || 0) % list.length;
    cursorByKey[key] = idx + 1;
    const entry = list[idx];
    if (!Array.isArray(entry) || entry.length < 2) return null;
    const offset = Number(entry[0]);
    const duration = Number(entry[1]);
    if (!Number.isFinite(offset) || !Number.isFinite(duration) || duration <= 0) return null;
    return { offset: Math.max(0, offset), duration };
  }

  function pickRate(key, spread) {
    if (!spread || spread <= 0) return 1;
    let rate = 1;
    const prev = lastRateByKey[key] || 1;
    for (let i = 0; i < 4; i += 1) {
      rate = 1 + (Math.random() * 2 - 1) * spread;
      if (Math.abs(rate - prev) >= spread * 0.35) break;
    }
    lastRateByKey[key] = rate;
    return rate;
  }

  function renderSlice(spec) {
    if (typeof document !== 'undefined' && document.hidden) return false;
    if (!ctx || !dest || !bankBuffer) return false;
    if (ctx.state !== 'running') return false;

    const cue = pickCue(spec.key);
    if (!cue) return false;

    const maxAvail = bankBuffer.duration - cue.offset;
    if (maxAvail <= 0.005) return false;
    const playDur = Math.min(cue.duration, maxAvail);

    const src = ctx.createBufferSource();
    src.buffer = bankBuffer;
    src.playbackRate.value = pickRate(spec.key, spec.rateSpread || 0);

    const gain = ctx.createGain();
    gain.gain.value = clamp(spec.gain == null ? 1 : spec.gain, 0, 1.5);

    const pan = spec.pan || 0;
    const panner = Math.abs(pan) > 0.001 ? createStereoPanner(ctx, pan) : null;

    if (panner) {
      src.connect(gain);
      gain.connect(panner);
      panner.connect(dest);
    } else {
      src.connect(gain);
      gain.connect(dest);
    }

    src.onended = () => {
      try { src.disconnect(); } catch (_) {}
      try { gain.disconnect(); } catch (_) {}
      if (panner) {
        try { panner.disconnect(); } catch (_) {}
      }
    };

    try {
      src.start(ctx.currentTime, cue.offset, playDur);
      return true;
    } catch (_) {
      try { src.disconnect(); } catch (__) {}
      try { gain.disconnect(); } catch (__) {}
      if (panner) {
        try { panner.disconnect(); } catch (__) {}
      }
      return false;
    }
  }

  function ensureLoaded() {
    if (bankBuffer) return Promise.resolve(bankBuffer);
    if (!ctx || ctx.state === 'closed') return Promise.resolve(null);
    if (loadPromise) return loadPromise;

    loadPromise = loadUrlArrayBuffer(bankUrl)
      .then((ab) => decodeAudioDataCompat(ctx, ab))
      .then((decoded) => {
        bankBuffer = decoded;
        const pending = pendingFirstTrigger;
        pendingFirstTrigger = null;
        if (pending && nowMs() - pending.ts <= 250) {
          renderSlice(pending.spec);
        }
        return decoded;
      })
      .catch(() => {
        loadPromise = null;
        pendingFirstTrigger = null;
        return null;
      });

    return loadPromise;
  }

  function trigger(spec, allowFirstReplay) {
    if (!ctx || !dest || ctx.state === 'closed') return;
    if (typeof document !== 'undefined' && document.hidden) return;

    if (!bankBuffer) {
      if (allowFirstReplay && !pendingFirstTrigger && ctx.state === 'running') {
        pendingFirstTrigger = { spec, ts: nowMs() };
      }
      ensureLoaded();
      return;
    }

    renderSlice(spec);
  }

  ensureLoaded();

  return {
    prepare() {
      return ensureLoaded();
    },

    deal() {
      const t = nowMs();
      if (t - lastDealMs < 95) return;
      lastDealMs = t;
      trigger({ key: 'deal', gain: 1.0, rateSpread: 0.035, pan: 0 }, true);
    },

    select() {
      const t = nowMs();
      if (t - lastSelectMs < 48) return;
      lastSelectMs = t;
      trigger({ key: 'select', gain: 0.56, rateSpread: 0.045, pan: 0 }, true);
    },

    play(move, seat) {
      const key = classifyMove(move);
      const isBomb = key === 'bomb';
      const isPlane = key === 'plane';
      trigger(
        {
          key,
          gain: (isBomb ? 0.96 : isPlane ? 0.92 : 0.88) * seatToGainScale(seat),
          rateSpread: isBomb ? 0.02 : 0.035,
          pan: seatToPan(seat),
        },
        false
      );
    },

    bomb() {
      trigger({ key: 'bomb', gain: 0.98, rateSpread: 0.02, pan: 0 }, false);
    },

    pass() {
      trigger({ key: 'pass', gain: 0.62, rateSpread: 0.04, pan: 0 }, false);
    },

    myTurn() {
      trigger({ key: 'turn', gain: 0.72, rateSpread: 0.015, pan: 0 }, false);
    },

    trickClear(leader) {
      trigger(
        {
          key: 'clear',
          gain: 0.74 * seatToGainScale(leader),
          rateSpread: 0.03,
          pan: seatToPan(leader),
        },
        false
      );
    },

    win() {
      trigger({ key: 'win', gain: 0.92, rateSpread: 0, pan: 0 }, false);
    },

    lose() {
      trigger({ key: 'lose', gain: 0.88, rateSpread: 0, pan: 0 }, false);
    },

    quiz(ok) {
      trigger(
        {
          key: ok ? 'correct' : 'incorrect',
          gain: 0.84,
          rateSpread: 0,
          pan: 0,
        },
        true
      );
    },
  };
}
