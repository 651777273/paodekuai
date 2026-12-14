export function createFoley(ctx, output) {
  const sr = ctx.sampleRate || 48000;
  let seed = 0x524c3344;
  const rng = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rand = (a, b) => a + (b - a) * rng();
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  function paperNoise(len, grain = 0.018) {
    const out = new Float32Array(len);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0;
    for (let i = 0; i < len; i++) {
      const w = rng() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.96300 * b1 + w * 0.2965164;
      b2 = 0.57000 * b2 + w * 1.0526913;
      b3 = 0.18480 * b3 + w * 0.1848;
      const imp = rng() < grain ? (rng() * 2 - 1) * 1.65 : 0;
      out[i] = (b0 + b1 + b2 + b3 + b4 + w * 0.18) * 0.22 + imp;
      b4 = w * 0.115926;
    }
    return out;
  }

  function biquad(src, type, freq, q) {
    const f = clamp(freq, 28, sr * 0.45);
    const w0 = (2 * Math.PI * f) / sr;
    const cos = Math.cos(w0), sin = Math.sin(w0), alpha = sin / (2 * q);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'lowpass') {
      b0 = (1 - cos) * 0.5; b1 = 1 - cos; b2 = b0;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
    } else if (type === 'highpass') {
      b0 = (1 + cos) * 0.5; b1 = -(1 + cos); b2 = b0;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
    } else {
      b0 = alpha; b1 = 0; b2 = -alpha;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
    }
    b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    const out = new Float32Array(src.length);
    for (let i = 0; i < src.length; i++) {
      const x0 = src[i];
      const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x0; y2 = y1; y1 = y0;
      out[i] = y0;
    }
    return out;
  }

  function finalize(L, R, peakTarget = 0.5, minRmsRatio = 0.21) {
    const n = L.length;
    const fi = Math.min(n >> 2, Math.max(16, (sr * 0.0025) | 0));
    const fo = Math.min(n >> 1, Math.max(32, (sr * 0.007) | 0));
    for (let i = 0; i < fi; i++) {
      const g = Math.sin((i / fi) * Math.PI * 0.5) ** 2;
      L[i] *= g; R[i] *= g;
    }
    for (let i = 0; i < fo; i++) {
      const g = Math.sin((i / fo) * Math.PI * 0.5) ** 2;
      L[n - 1 - i] *= g; R[n - 1 - i] *= g;
    }
    let peak = 0;
    for (let i = 0; i < n; i++) {
      const a = Math.max(Math.abs(L[i]), Math.abs(R[i]));
      if (a > peak) peak = a;
    }
    if (peak < 1e-6) {
      L[0] = 1e-4; R[0] = -1e-4; peak = 1e-4;
    }
    let sq = 0, cnt = 0;
    const thresh = peak * 0.08;
    for (let i = 0; i < n; i++) {
      const a = Math.max(Math.abs(L[i]), Math.abs(R[i]));
      if (a > thresh) {
        sq += L[i] * L[i] + R[i] * R[i];
        cnt += 2;
      }
    }
    const rms = cnt ? Math.sqrt(sq / cnt) : peak * 0.25;
    if (rms / peak < minRmsRatio) {
      const drive = clamp((minRmsRatio / Math.max(rms / peak, 0.04)) * 1.15, 1.2, 2.7);
      const norm = Math.tanh(drive);
      peak = 0;
      for (let i = 0; i < n; i++) {
        L[i] = Math.tanh((L[i] / (thresh / 0.08)) * drive) / norm;
        R[i] = Math.tanh((R[i] / (thresh / 0.08)) * drive) / norm;
        const a = Math.max(Math.abs(L[i]), Math.abs(R[i]));
        if (a > peak) peak = a;
      }
    }
    const scale = peakTarget / peak;
    for (let i = 0; i < n; i++) {
      L[i] *= scale;
      R[i] *= scale;
    }
    const buf = ctx.createBuffer(2, n, sr);
    buf.copyToChannel(L, 0);
    buf.copyToChannel(R, 1);
    return buf;
  }

  function makeThud(v) {
    const dur = 0.19;
    const n = (sr * dur) | 0;
    const L = new Float32Array(n), R = new Float32Array(n);
    const felt = biquad(paperNoise(n, 0.005), 'lowpass', 660 + v * 55, 0.8);
    const bodyPaper = biquad(paperNoise(n, 0.012), 'bandpass', 890 + v * 80, 1.05);
    const slapAir = biquad(paperNoise(n, 0.014), 'bandpass', 1720 + v * 115, 1.35);
    const d2 = ((0.014 + v * 0.0022) * sr) | 0;
    const haas = Math.max(1, (sr * 0.00042) | 0);
    let ph0 = 0, ph1 = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph0 += (2 * Math.PI * (102 + v * 6)) / sr;
      const cushion =
        Math.sin(ph0) * Math.exp(-t * 98) * 0.42 +
        felt[i] * (1 - Math.exp(-t * 600)) * Math.exp(-t * 58) * 0.65;
      let flatL = 0, flatR = 0;
      if (i >= d2) {
        const t2 = (i - d2) / sr;
        ph1 += (2 * Math.PI * (285 + v * 20)) / sr;
        const flex = Math.sin(ph1) * (1 - Math.exp(-t2 * 900)) * Math.exp(-t2 * 76) * 0.28;
        const env2 = (1 - Math.exp(-t2 * 850)) * Math.exp(-t2 * 52);
        const envAir = (1 - Math.exp(-t2 * 1100)) * Math.exp(-t2 * 78);
        const j = i - haas >= d2 ? i - haas : i;
        flatL = flex + bodyPaper[i] * env2 * 0.88 + slapAir[i] * envAir * 0.44;
        flatR = flex * 0.94 + bodyPaper[j] * env2 * 0.88 + slapAir[j] * envAir * 0.44;
      }
      L[i] = cushion + flatL;
      R[i] = cushion * 0.96 + flatR;
    }
    return finalize(L, R, 0.35, 0.16);
  }

  function makeTick(v) {
    const dur = 0.075;
    const n = (sr * dur) | 0;
    const L = new Float32Array(n), R = new Float32Array(n);
    const rub = biquad(paperNoise(n, 0.007), 'bandpass', 1380 + v * 120, 1.1);
    const edge = biquad(paperNoise(n, 0.009), 'bandpass', 2150 + v * 140, 1.45);
    const d2 = ((0.008 + v * 0.0012) * sr) | 0;
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const env1 = (1 - Math.exp(-t * 750)) * Math.exp(-t * 68);
      let sig = rub[i] * env1 * 0.72;
      if (i >= d2) {
        const t2 = (i - d2) / sr;
        ph += (2 * Math.PI * (390 + v * 28)) / sr;
        const flex = Math.sin(ph) * (1 - Math.exp(-t2 * 1100)) * Math.exp(-t2 * 115) * 0.32;
        const env2 = (1 - Math.exp(-t2 * 950)) * Math.exp(-t2 * 82);
        sig += flex + edge[i] * env2 * 0.42;
      }
      L[i] = sig * (1 - v * 0.03);
      R[i] = sig * (0.94 + v * 0.03);
    }
    return finalize(L, R, 0.27, 0.16);
  }

  function makeSlide(v) {
    const dur = 0.29;
    const n = (sr * dur) | 0;
    const L = new Float32Array(n), R = new Float32Array(n);
    const rawL = paperNoise(n, 0.002), rawR = paperNoise(n, 0.002);
    const clothL = biquad(rawL, 'lowpass', 560 + v * 55, 0.75);
    const clothR = biquad(rawR, 'lowpass', 610 + v * 55, 0.75);
    const weave = biquad(rawL, 'bandpass', 1240 + v * 95, 1.15);
    const air = biquad(rawR, 'bandpass', 2250, 1.6);
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const env = Math.sin(Math.PI * Math.pow(u, 0.82)) ** 1.65;
      const panShift = 0.9 + 0.2 * Math.sin(Math.PI * u);
      const tex = weave[i] * 0.34 + air[i] * 0.11;
      L[i] = (clothL[i] * 0.78 + tex) * env * (2 - panShift) * 0.52;
      R[i] = (clothR[i] * 0.78 + tex) * env * panShift * 0.52;
    }
    return finalize(L, R, 0.17, 0.19);
  }

  function makeDealWave(v) {
    const dur = 0.4;
    const n = (sr * dur) | 0;
    const L = new Float32Array(n), R = new Float32Array(n);
    const brush = biquad(paperNoise(n, 0.008), 'bandpass', 1180 + v * 90, 1.0);
    const edge = biquad(paperNoise(n, 0.012), 'bandpass', 2350 + v * 120, 1.45);
    const groupTimes = [0.012 + rand(0, 0.006), 0.136 + rand(-0.005, 0.006), 0.266 + rand(-0.005, 0.006)];
    const groupWeights = [0.66, 1.0, 0.72];
    const groupPans = [-0.32 + v * 0.04, 0.03, 0.33 - v * 0.04];
    const leafOffsets = [
      [0, 0.019],
      [0, 0.016, 0.035],
      [0, 0.018],
    ];
    const leafWeights = [
      [0.62, 1.0],
      [0.54, 1.0, 0.68],
      [0.95, 0.58],
    ];
    for (let c = 0; c < 3; c++) {
      const leaves = leafOffsets[c];
      for (let m = 0; m < leaves.length; m++) {
        const start = ((groupTimes[c] + leaves[m]) * sr) | 0;
        const w = groupWeights[c] * leafWeights[c][m];
        const pan = clamp(groupPans[c] + (m - 0.5) * 0.06, -0.8, 0.8);
        const gL = Math.cos((pan + 1) * Math.PI * 0.25) * w;
        const gR = Math.sin((pan + 1) * Math.PI * 0.25) * w;
        let ph = 0;
        const fSoft = 122 + (c === 1 ? -8 : 6) + m * 9 + v * 4;
        const len = (sr * 0.088) | 0;
        for (let k = 0; k < len && start + k < n; k++) {
          const t = k / sr;
          ph += (2 * Math.PI * fSoft) / sr;
          const cushion = Math.sin(ph) * Math.exp(-t * 92) * 0.26;
          const glide = brush[start + k] * (1 - Math.exp(-t * 520)) * Math.exp(-t * 36) * 0.85;
          const flick = edge[start + k] * (1 - Math.exp(-t * 950)) * Math.exp(-t * 72) * 0.34;
          const s = cushion + glide + flick;
          L[start + k] += s * gL;
          R[start + k] += s * gR;
        }
      }
    }
    return finalize(L, R, 0.32, 0.16);
  }

  function makeBomb(v) {
    const dur = 0.66;
    const n = (sr * dur) | 0;
    const L = new Float32Array(n), R = new Float32Array(n);
    const blast = biquad(paperNoise(n, 0.025), 'lowpass', 420 + v * 35, 0.8);
    const deck = biquad(paperNoise(n, 0.055), 'bandpass', 1650, 1.1);
    let phSub = 0, phM1 = 0, phM2 = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const fSub = 39 + 92 * Math.exp(-t * 26);
      phSub += (2 * Math.PI * fSub) / sr;
      phM1 += (2 * Math.PI * (118 + v * 6)) / sr;
      phM2 += (2 * Math.PI * 246) / sr;
      const sub = Math.tanh(Math.sin(phSub) * 1.45) * Math.exp(-t * 6.8) * 0.95;
      const body =
        Math.sin(phM1) * Math.exp(-t * 22) * 0.48 +
        Math.sin(phM2) * Math.exp(-t * 42) * 0.24;
      const air = blast[i] * (1 - Math.exp(-t * 140)) * Math.exp(-t * 5.6) * 0.9;
      const cards = deck[i] * (1 - Math.exp(-t * 900)) * Math.exp(-t * 38) * 0.72;
      const w = 0.08 * Math.sin(t * 95);
      L[i] = sub + body + air * (1 + w) + cards * 1.04;
      R[i] = sub + body + air * (1 - w) + cards * 0.96;
    }
    return finalize(L, R, 0.54, 0.24);
  }

  function makeWhoosh() {
    const dur = 0.34;
    const n = (sr * dur) | 0;
    const L = new Float32Array(n), R = new Float32Array(n);
    const rawL = paperNoise(n, 0.008), rawR = paperNoise(n, 0.008);
    const lpL = biquad(rawL, 'lowpass', 950, 0.9);
    const lpR = biquad(rawR, 'lowpass', 1050, 0.9);
    const bp = biquad(rawL, 'bandpass', 520, 1.3);
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const env = Math.sin(Math.PI * Math.pow(u, 0.78)) ** 1.4;
      const sweep = Math.sin(Math.PI * u);
      L[i] = (lpL[i] * 0.65 + bp[i] * 0.55) * env * (1.12 - 0.24 * sweep);
      R[i] = (lpR[i] * 0.65 + bp[i] * 0.55) * env * (0.88 + 0.24 * sweep);
    }
    return finalize(L, R, 0.46, 0.24);
  }

  function makeTone(midi, dur = 0.42) {
    const n = (sr * dur) | 0;
    const L = new Float32Array(n), R = new Float32Array(n);
    const f0 = 440 * Math.pow(2, (midi - 69) / 12);
    const mallet = biquad(paperNoise(n, 0.02), 'bandpass', f0 * 2.4, 2.2);
    let p1 = 0, p2 = 0, p3 = 0, p4 = 0;
    const haas = Math.max(1, (sr * 0.0045) | 0);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const f = f0 * (1 + 0.012 * Math.exp(-t * 140));
      p1 += (2 * Math.PI * f) / sr;
      p2 += (2 * Math.PI * f * 2) / sr;
      p3 += (2 * Math.PI * f * 3.98) / sr;
      p4 += (2 * Math.PI * f * 2.75) / sr;
      const atk = 1 - Math.exp(-t * 420);
      const s =
        atk *
        (Math.sin(p1) * Math.exp(-t * 5.8) * 0.86 +
          Math.sin(p2) * Math.exp(-t * 9.5) * 0.26 +
          Math.sin(p3) * Math.exp(-t * 28) * 0.14 +
          Math.sin(p4) * Math.exp(-t * 46) * 0.09) +
        mallet[i] * (1 - Math.exp(-t * 900)) * Math.exp(-t * 85) * 0.16;
      L[i] = s;
      R[i] = i >= haas ? L[i - haas] * 0.92 + s * 0.08 : s * 0.95;
    }
    return finalize(L, R, 0.48, 0.22);
  }

  const bank = { thud: null, tick: null, slide: null, deal: null, bomb: null, whoosh: null, tones: new Map() };
  const idx = { thud: 0, tick: 0, slide: 0, deal: 0, bomb: 0 };

  function nextVar(key, factory, count) {
    if (!bank[key]) {
      bank[key] = Array.from({ length: count }, (_, i) => factory(i));
    }
    const list = bank[key];
    const buf = list[idx[key] % list.length];
    idx[key]++;
    return buf;
  }

  function getTone(midi, dur = 0.42) {
    const k = `${midi}_${dur}`;
    let b = bank.tones.get(k);
    if (!b) {
      b = makeTone(midi, dur);
      bank.tones.set(k, b);
    }
    return b;
  }

  function playBuf(buf, { time = 0, gain = 1, rate = 1, pan = 0 } = {}) {
    if (!buf || !output || ctx.state === 'closed') return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = clamp(gain, 0, 1.35);
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
      src.connect(g);
      g.connect(p);
      p.connect(output);
    } else {
      src.connect(g);
      g.connect(output);
    }
    src.start(ctx.currentTime + Math.max(0, time));
  }

  const seatPan = (seat) => (seat === 1 || seat === 'right' ? 0.46 : seat === 2 || seat === 'left' ? -0.46 : 0);
  const seatGain = (seat) => (seat === 1 || seat === 2 ? 0.86 : 1);

  let lastSelect = -1;
  let streak = 0;

  function deal() {
    const w = idx.deal % 3;
    playBuf(nextVar('deal', makeDealWave, 3), {
      gain: 0.94,
      rate: rand(0.985, 1.025),
      pan: (w - 1) * 0.05,
    });
  }

  function select() {
    const now = ctx.currentTime;
    if (now - lastSelect < 0.048) return;
    streak = now - lastSelect < 0.17 ? Math.min(streak + 1, 10) : 0;
    lastSelect = now;
    playBuf(nextVar('tick', makeTick, 4), {
      gain: 0.78 - streak * 0.018,
      rate: 0.98 + streak * 0.015 + rand(-0.01, 0.01),
      pan: (streak - 4) * 0.025,
    });
  }

  function play(move, seat = 0) {
    const type = typeof move === 'string' ? move : move?.type || '单张';
    const len = Math.max(1, move?.cards?.length || 1);
    const pan = seatPan(seat);
    const dg = seatGain(seat);

    if (type === '炸弹' || type === 'bomb') {
      bomb(seat);
      return;
    }
    if (type === '对子' || type === 'pair') {
      playBuf(nextVar('thud', makeThud, 4), { time: 0, gain: 0.78 * dg, rate: rand(1.01, 1.05), pan: pan - 0.04 });
      playBuf(nextVar('thud', makeThud, 4), { time: 0.032, gain: 0.9 * dg, rate: rand(0.95, 0.99), pan: pan + 0.04 });
      return;
    }
    if (type === '三张' || type === '三带二' || type === 'triple' || type === 'triple2') {
      for (let i = 0; i < 3; i++) {
        playBuf(nextVar('thud', makeThud, 4), {
          time: i * 0.026,
          gain: (0.72 + i * 0.09) * dg,
          rate: 1.04 - i * 0.035 + rand(-0.01, 0.01),
          pan: pan + (i - 1) * 0.05,
        });
      }
      if (type === '三带二' || type === 'triple2' || len >= 4) {
        playBuf(nextVar('tick', makeTick, 4), { time: 0.088, gain: 0.56 * dg, rate: 1.03, pan: pan + 0.07 });
        playBuf(nextVar('tick', makeTick, 4), { time: 0.114, gain: 0.52 * dg, rate: 0.98, pan: pan + 0.1 });
      }
      return;
    }
    if (type === '顺子' || type === '连对' || type === 'straight' || type === 'pairs') {
      const steps = clamp(len, 4, 10);
      const span = 0.185;
      playBuf(nextVar('slide', makeSlide, 3), { time: 0, gain: 0.7 * dg, rate: 1.02, pan });
      for (let i = 0; i < steps; i++) {
        const u = i / Math.max(1, steps - 1);
        playBuf(nextVar('tick', makeTick, 4), {
          time: u * span,
          gain: (0.48 + 0.16 * u) * dg,
          rate: 0.95 + 0.12 * u,
          pan: pan + (u - 0.5) * 0.24,
        });
      }
      playBuf(nextVar('thud', makeThud, 4), { time: span + 0.01, gain: 0.92 * dg, rate: 0.93, pan: pan + 0.1 });
      return;
    }
    if (type === '飞机' || type === 'airplane') {
      if (!bank.whoosh) bank.whoosh = makeWhoosh();
      playBuf(bank.whoosh, { time: 0, gain: 0.84 * dg, rate: 0.98, pan });
      for (let i = 0; i < 8; i++) {
        const u = i / 7;
        playBuf(nextVar('tick', makeTick, 4), {
          time: 0.015 + u * 0.2,
          gain: 0.52 * dg,
          rate: 0.94 + 0.14 * u,
          pan: pan + (u - 0.5) * 0.34,
        });
      }
      playBuf(nextVar('thud', makeThud, 4), { time: 0.055, gain: 0.9 * dg, rate: 0.9, pan: pan - 0.08 });
      playBuf(nextVar('thud', makeThud, 4), { time: 0.185, gain: 0.96 * dg, rate: 0.85, pan: pan + 0.08 });
      playBuf(getTone(62, 0.32), { time: 0.04, gain: 0.22 * dg, pan: pan - 0.12 });
      playBuf(getTone(69, 0.34), { time: 0.08, gain: 0.24 * dg, pan: pan + 0.12 });
      return;
    }
    playBuf(nextVar('thud', makeThud, 4), { time: 0, gain: 0.95 * dg, rate: rand(0.97, 1.04), pan });
  }

  function bomb(seat = 0) {
    const pan = seatPan(seat) * 0.55;
    playBuf(nextVar('bomb', makeBomb, 2), { time: 0, gain: 1.0, rate: rand(0.97, 1.02), pan });
    playBuf(nextVar('thud', makeThud, 4), { time: 0.008, gain: 0.68, rate: 0.84, pan });
  }

  function pass(seat = 0) {
    const pan = seatPan(seat);
    playBuf(nextVar('slide', makeSlide, 3), { time: 0, gain: 0.56, rate: rand(1.05, 1.13), pan });
    playBuf(nextVar('tick', makeTick, 4), { time: 0.016, gain: 0.3, rate: 1.06, pan });
  }

  function myTurn() {
    playBuf(nextVar('tick', makeTick, 4), { time: 0, gain: 0.28, rate: 1.04, pan: 0 });
    playBuf(getTone(66, 0.34), { time: 0, gain: 0.5, pan: -0.07 });
    playBuf(getTone(69, 0.44), { time: 0.085, gain: 0.6, pan: 0.07 });
  }

  function trickClear(leader = 0) {
    const pan = seatPan(leader) * 0.65;
    playBuf(nextVar('slide', makeSlide, 3), { time: 0, gain: 0.68, rate: 0.93, pan });
    playBuf(nextVar('tick', makeTick, 4), { time: 0.055, gain: 0.34, rate: 0.96, pan });
    playBuf(nextVar('tick', makeTick, 4), { time: 0.115, gain: 0.3, rate: 0.92, pan });
    if (leader === 0) {
      playBuf(getTone(74, 0.36), { time: 0.07, gain: 0.52, pan: 0 });
    }
  }

  function win() {
    playBuf(nextVar('slide', makeSlide, 3), { time: 0.02, gain: 0.46, rate: 1.06, pan: 0 });
    const chord = [
      [62, 0.0, -0.24, 0.56, 0.55],
      [66, 0.075, -0.1, 0.56, 0.55],
      [69, 0.15, 0.05, 0.6, 0.6],
      [73, 0.225, 0.18, 0.6, 0.65],
      [76, 0.305, 0.28, 0.66, 0.78],
    ];
    for (const [m, t, p, g, d] of chord) {
      playBuf(getTone(m, d), { time: t, gain: g, pan: p });
    }
  }

  function lose() {
    playBuf(nextVar('slide', makeSlide, 3), { time: 0.04, gain: 0.4, rate: 0.9, pan: 0 });
    const notes = [
      [59, 0.0, -0.2, 0.54, 0.55],
      [66, 0.09, -0.05, 0.52, 0.55],
      [62, 0.18, 0.1, 0.52, 0.55],
      [61, 0.28, 0.18, 0.48, 0.55],
      [59, 0.385, 0.0, 0.58, 0.76],
    ];
    for (const [m, t, p, g, d] of notes) {
      playBuf(getTone(m, d), { time: t, gain: g, pan: p });
    }
  }

  function quiz(ok) {
    if (ok) {
      playBuf(getTone(69, 0.32), { time: 0, gain: 0.52, pan: -0.06 });
      playBuf(getTone(74, 0.42), { time: 0.07, gain: 0.62, pan: 0.06 });
    } else {
      playBuf(getTone(67, 0.3), { time: 0, gain: 0.48, pan: 0.05 });
      playBuf(getTone(66, 0.4), { time: 0.085, gain: 0.5, pan: -0.05 });
    }
  }

  return { deal, select, play, bomb, pass, myTurn, trickClear, win, lose, quiz };
}
