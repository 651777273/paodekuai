import * as THREE from 'three';
import { cardFace } from './art.js';

const ROOT_ID = 'bomb-cinematic';
const SHOWCASE_LAYER_CLASS = 'bomb-showcase-layer';
const SHOWCASE_HOLD_MS = 3000;
const FLIGHT_MS = 310;
const TOTAL_MS = 720;
const REDUCED_TOTAL_MS = 460;
const MAX_DPR = 1.5;

const MAX_SPARKS = 54;
const MAX_DEBRIS = 22;
const MAX_SMOKE = 12;

let cachedState = null;
const stageShowcases = new Map();

function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function easeInQuad(t) {
  return t * t;
}

function easeOutCubic(t) {
  const f = 1 - t;
  return 1 - f * f * f;
}

function easeOutQuart(t) {
  const f = 1 - t;
  return 1 - f * f * f * f;
}

function easeOutExpo(t) {
  return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
}

function safeInvoke(fn) {
  if (typeof fn !== 'function') return;
  try {
    fn();
  } catch {
    // Isolate audio/external callback errors from game loop
  }
}

function normalizeSeat(seat) {
  if (seat === 0 || seat === 1 || seat === 2 || seat === '0' || seat === '1' || seat === '2') {
    return String(seat);
  }
  return '0';
}

function normalizeBombCards(cards) {
  if (!Array.isArray(cards) || cards.length === 0) return [];
  const out = [];
  for (let i = 0; i < cards.length && out.length < 4; i += 1) {
    const c = cards[i];
    if (c && typeof c === 'object') {
      out.push({ id: c.id, r: c.r, s: c.s });
    }
  }
  return out;
}

function findShowcaseLayer(stage) {
  if (!stage || typeof stage.querySelector !== 'function') return null;
  return stage.querySelector(`.${SHOWCASE_LAYER_CLASS}`);
}

function ensureShowcaseLayer(stage) {
  let layer = findShowcaseLayer(stage);
  if (!layer) {
    layer = document.createElement('div');
    layer.className = SHOWCASE_LAYER_CLASS;
    layer.setAttribute('aria-hidden', 'true');
    stage.appendChild(layer);
  }
  return layer;
}

function pruneShowcaseLayer(stage, layer) {
  const targetLayer = layer || findShowcaseLayer(stage);
  if (targetLayer && targetLayer.childElementCount === 0 && targetLayer.parentNode) {
    targetLayer.parentNode.removeChild(targetLayer);
  }
}

function showBombShowcase(stage, seat, cards) {
  if (!stage || typeof stage.appendChild !== 'function') return;
  const bombCards = normalizeBombCards(cards);
  if (bombCards.length === 0) return;

  const layer = ensureShowcaseLayer(stage);
  const row = document.createElement('div');
  row.className = 'bomb-showcase';
  row.dataset.seat = normalizeSeat(seat);

  for (let i = 0; i < bombCards.length; i += 1) {
    const cardEl = document.createElement('div');
    cardEl.className = 'bomb-showcase-card';
    cardEl.innerHTML = cardFace(bombCards[i]);
    row.appendChild(cardEl);
  }

  layer.appendChild(row);

  let entries = stageShowcases.get(stage);
  if (!entries) {
    entries = new Set();
    stageShowcases.set(stage, entries);
  }

  const entry = { row, timerId: 0 };
  entry.timerId = setTimeout(() => {
    entry.timerId = 0;
    entries.delete(entry);
    if (row.parentNode) {
      row.parentNode.removeChild(row);
    }
    if (entries.size === 0) {
      stageShowcases.delete(stage);
    }
    pruneShowcaseLayer(stage, layer);
  }, SHOWCASE_HOLD_MS);

  entries.add(entry);
}

function clearStageShowcases(targetStage) {
  const entries = stageShowcases.get(targetStage);
  if (entries) {
    for (const entry of entries) {
      if (entry.timerId) {
        clearTimeout(entry.timerId);
        entry.timerId = 0;
      }
      if (entry.row && entry.row.parentNode) {
        entry.row.parentNode.removeChild(entry.row);
      }
    }
    entries.clear();
    stageShowcases.delete(targetStage);
  }
  const layer = findShowcaseLayer(targetStage);
  if (layer && layer.parentNode) {
    layer.parentNode.removeChild(layer);
  }
}

function clearBombShowcases(stage) {
  if (stage) {
    clearStageShowcases(stage);
    return;
  }
  for (const trackedStage of Array.from(stageShowcases.keys())) {
    clearStageShowcases(trackedStage);
  }
}

function createSoftGlowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    g.addColorStop(0.28, 'rgba(255, 244, 214, 0.92)');
    g.addColorStop(0.62, 'rgba(255, 198, 92, 0.36)');
    g.addColorStop(1.0, 'rgba(255, 160, 40, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSmokeTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
    g.addColorStop(0.0, 'rgba(244, 238, 224, 0.42)');
    g.addColorStop(0.45, 'rgba(210, 206, 196, 0.22)');
    g.addColorStop(0.8, 'rgba(140, 152, 146, 0.07)');
    g.addColorStop(1.0, 'rgba(120, 134, 128, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createRingTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(64, 64, 26, 64, 64, 63);
    g.addColorStop(0.0, 'rgba(255, 215, 110, 0.0)');
    g.addColorStop(0.58, 'rgba(255, 210, 102, 0.08)');
    g.addColorStop(0.76, 'rgba(255, 234, 165, 0.88)');
    g.addColorStop(0.86, 'rgba(246, 192, 74, 0.96)');
    g.addColorStop(0.95, 'rgba(218, 152, 38, 0.35)');
    g.addColorStop(1.0, 'rgba(180, 120, 20, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function ensureOverlayElement(stage) {
  let root = stage.querySelector(`#${ROOT_ID}`);
  if (!root) {
    root = document.createElement('div');
    root.id = ROOT_ID;
    root.className = 'bomb-cinematic';
    root.setAttribute('aria-hidden', 'true');
    root.hidden = true;
    root.style.cssText = [
      'position:absolute',
      'inset:0',
      'width:100%',
      'height:100%',
      'pointer-events:none',
      'user-select:none',
      '-webkit-user-select:none',
      'z-index:14',
      'overflow:hidden',
      'display:none',
    ].join(';');
    stage.appendChild(root);
  }
  return root;
}

function initWebGL(state, root) {
  if (state.contextLost || state.webglFailed) return false;

  if (state.webglReady && state.renderer && !state.contextLost) {
    if (state.canvas2d && state.canvas2d.parentNode === root) {
      root.removeChild(state.canvas2d);
    }
    if (state.webglCanvas && state.webglCanvas.parentNode !== root) {
      root.appendChild(state.webglCanvas);
    }
    return true;
  }

  state.webglFailed = true;

  try {
    if (state.canvas2d && state.canvas2d.parentNode === root) {
      root.removeChild(state.canvas2d);
    }

    const canvas = state.webglCanvas || document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;';

    const renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
      depth: true,
      stencil: false,
      premultipliedAlpha: true,
    });
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.shadowMap.enabled = false;

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-400, 400, 300, -300, 1, 2000);
    camera.position.set(0, 0, 900);
    camera.lookAt(0, 0, 0);

    // Rich directional + dual-tone rim lighting for obsidian readability on dark green felt
    const ambientLight = new THREE.AmbientLight(0xd9e8df, 0.85);
    scene.add(ambientLight);

    const keyLight = new THREE.DirectionalLight(0xfff5dc, 2.35);
    keyLight.position.set(-220, 320, 460);
    scene.add(keyLight);

    const warmRimLight = new THREE.DirectionalLight(0xffb44c, 1.95);
    warmRimLight.position.set(280, 160, -180);
    scene.add(warmRimLight);

    const coolRimLight = new THREE.DirectionalLight(0x52d6e8, 1.45);
    coolRimLight.position.set(-260, -240, -140);
    scene.add(coolRimLight);

    const glowTex = createSoftGlowTexture();
    const smokeTex = createSmokeTexture();
    const ringTex = createRingTexture();

    // Soft contact/flight shadow on felt
    const shadowGeo = new THREE.PlaneGeometry(76, 76);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x05140d,
      alphaMap: smokeTex,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    scene.add(shadowMesh);

    // Bomb Group
    const bombGroup = new THREE.Group();
    scene.add(bombGroup);

    // Obsidian sphere body
    const sphereGeo = new THREE.SphereGeometry(23, 28, 22);
    const obsidianMat = new THREE.MeshStandardMaterial({
      color: 0x161a20,
      roughness: 0.24,
      metalness: 0.72,
      emissive: 0x121922,
      emissiveIntensity: 0.35,
    });
    const sphereMesh = new THREE.Mesh(sphereGeo, obsidianMat);
    bombGroup.add(sphereMesh);

    // Crisp rim outline shell (BackSide) so dark sphere never blends into dark green cloth
    const rimShellGeo = new THREE.SphereGeometry(24.3, 24, 18);
    const rimShellMat = new THREE.MeshBasicMaterial({
      color: 0xe6b85c,
      side: THREE.BackSide,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const rimShellMesh = new THREE.Mesh(rimShellGeo, rimShellMat);
    bombGroup.add(rimShellMesh);

    // Specular highlight cap accent
    const highlightGeo = new THREE.SphereGeometry(23.15, 20, 16);
    const highlightMat = new THREE.MeshBasicMaterial({
      color: 0x7be4f5,
      wireframe: false,
      transparent: true,
      opacity: 0.09,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const highlightMesh = new THREE.Mesh(highlightGeo, highlightMat);
    bombGroup.add(highlightMesh);

    // Brass top collar & cap
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xdca842,
      roughness: 0.3,
      metalness: 0.86,
      emissive: 0x3b2404,
      emissiveIntensity: 0.3,
    });
    const collarGeo = new THREE.CylinderGeometry(7.2, 8.8, 6.5, 18);
    const collarMesh = new THREE.Mesh(collarGeo, brassMat);
    collarMesh.position.set(0, 23.2, 0);
    bombGroup.add(collarMesh);

    const capRimGeo = new THREE.TorusGeometry(7.8, 1.35, 10, 20);
    const capRimMesh = new THREE.Mesh(capRimGeo, brassMat);
    capRimMesh.rotation.x = Math.PI * 0.5;
    capRimMesh.position.set(0, 26.2, 0);
    bombGroup.add(capRimMesh);

    // Slightly curved fuse (TubeGeometry along QuadraticBezierCurve3)
    const fuseCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0, 25.5, 0),
      new THREE.Vector3(4.5, 35.5, 2.2),
      new THREE.Vector3(12.5, 41.5, 4.0)
    );
    const fuseGeo = new THREE.TubeGeometry(fuseCurve, 12, 1.85, 8, false);
    const fuseMat = new THREE.MeshStandardMaterial({
      color: 0xd8c69e,
      roughness: 0.82,
      metalness: 0.08,
      emissive: 0x4a2508,
      emissiveIntensity: 0.35,
    });
    const fuseMesh = new THREE.Mesh(fuseGeo, fuseMat);
    bombGroup.add(fuseMesh);

    // Fuse tip flame sprite
    const flameMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xffd269,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flameSprite = new THREE.Sprite(flameMat);
    flameSprite.position.set(12.5, 41.5, 4.0);
    flameSprite.scale.set(28, 28, 1);
    bombGroup.add(flameSprite);

    const coreFlameMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xffffff,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreFlameSprite = new THREE.Sprite(coreFlameMat);
    coreFlameSprite.position.set(12.5, 41.5, 4.2);
    coreFlameSprite.scale.set(14, 14, 1);
    bombGroup.add(coreFlameSprite);

    // Dual Golden Shockwave Rings (low-profile elliptical perspective on table)
    const ringGeo = new THREE.PlaneGeometry(1, 1);
    const ring1Mat = new THREE.MeshBasicMaterial({
      map: ringTex,
      color: 0xffdf85,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring2Mat = new THREE.MeshBasicMaterial({
      map: ringTex,
      color: 0xf5b342,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring1Mesh = new THREE.Mesh(ringGeo, ring1Mat);
    const ring2Mesh = new THREE.Mesh(ringGeo, ring2Mat);
    ring1Mesh.visible = false;
    ring2Mesh.visible = false;
    scene.add(ring1Mesh);
    scene.add(ring2Mesh);

    // Central Flash Core (restrained, non-blinding gold/ivory burst)
    const burstFlashMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xffe6a3,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const burstFlashSprite = new THREE.Sprite(burstFlashMat);
    burstFlashSprite.visible = false;
    scene.add(burstFlashSprite);

    // Fixed-pool Golden/Orange Sparks (Points)
    const sparkPositions = new Float32Array(MAX_SPARKS * 3);
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPositions, 3));
    const sparkMat = new THREE.PointsMaterial({
      map: glowTex,
      color: 0xffbe55,
      size: 15,
      sizeAttenuation: false,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sparkPoints = new THREE.Points(sparkGeo, sparkMat);
    sparkPoints.frustumCulled = false;
    scene.add(sparkPoints);

    // Fixed-pool Ivory/Gold Geometric Shards (InstancedMesh)
    const shardGeo = new THREE.OctahedronGeometry(4.2, 0);
    const shardMat = new THREE.MeshStandardMaterial({
      color: 0xf7eed8,
      emissive: 0xd99b26,
      emissiveIntensity: 0.45,
      roughness: 0.35,
      metalness: 0.35,
      transparent: true,
      opacity: 1,
    });
    const debrisInstanced = new THREE.InstancedMesh(shardGeo, shardMat, MAX_DEBRIS);
    debrisInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    debrisInstanced.frustumCulled = false;
    scene.add(debrisInstanced);

    // Fixed-pool Lightweight Felt Dust / Smoke Sprites
    const smokeSprites = [];
    for (let i = 0; i < MAX_SMOKE; i += 1) {
      const sMat = new THREE.SpriteMaterial({
        map: smokeTex,
        color: i % 2 === 0 ? 0xf2ead7 : 0xcad6cf,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(sMat);
      sprite.visible = false;
      scene.add(sprite);
      smokeSprites.push(sprite);
    }

    if (!canvas.parentNode) {
      root.appendChild(canvas);
    }

    state.webglFailed = false;

    const onContextLost = (ev) => {
      if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
      state.contextLost = true;
      state.webglFailed = true;
      state.webglReady = false;
    };
    canvas.addEventListener('webglcontextlost', onContextLost, false);

    state.webglCanvas = canvas;
    state.renderer = renderer;
    state.scene = scene;
    state.camera = camera;
    state.shadowMesh = shadowMesh;
    state.bombGroup = bombGroup;
    state.flameSprite = flameSprite;
    state.coreFlameSprite = coreFlameSprite;
    state.ring1Mesh = ring1Mesh;
    state.ring2Mesh = ring2Mesh;
    state.burstFlashSprite = burstFlashSprite;
    state.sparkPositions = sparkPositions;
    state.sparkGeo = sparkGeo;
    state.sparkMat = sparkMat;
    state.sparkPoints = sparkPoints;
    state.debrisInstanced = debrisInstanced;
    state.shardMat = shardMat;
    state.smokeSprites = smokeSprites;
    state.dummy = new THREE.Object3D();
    state.fuseTipLocal = new THREE.Vector3(12.5, 41.5, 4.0);
    state.fuseTipWorld = new THREE.Vector3();
    state.webglReady = true;
    state.contextLost = false;
    return true;
  } catch {
    state.webglReady = false;
    return false;
  }
}

function initCanvas2D(state, root) {
  if (state.webglCanvas && state.webglCanvas.parentNode === root) {
    root.removeChild(state.webglCanvas);
  }
  let canvas = state.canvas2d;
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;';
    state.canvas2d = canvas;
  }
  if (!canvas.parentNode) {
    root.appendChild(canvas);
  }
  if (!state.ctx2d) {
    state.ctx2d = canvas.getContext('2d');
  }
  return Boolean(state.ctx2d);
}

function getOrCreateState(stage) {
  if (!cachedState) {
    const sparks = [];
    for (let i = 0; i < MAX_SPARKS; i += 1) {
      sparks.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 0.3 });
    }
    const debris = [];
    for (let i = 0; i < MAX_DEBRIS; i += 1) {
      debris.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        vrx: 0,
        vry: 0,
        vrz: 0,
        scale: 1,
        age: 0,
        life: 0.35,
      });
    }
    const smoke = [];
    for (let i = 0; i < MAX_SMOKE; i += 1) {
      smoke.push({ active: false, x: 0, y: 0, vx: 0, vy: 0, size: 32, maxScale: 1.8, age: 0, life: 0.42 });
    }
    cachedState = {
      stage: null,
      root: null,
      mode: 'webgl',
      webglReady: false,
      contextLost: false,
      webglCanvas: null,
      renderer: null,
      scene: null,
      camera: null,
      canvas2d: null,
      ctx2d: null,
      rafId: 0,
      running: false,
      startTime: 0,
      lastTime: 0,
      impactTriggered: false,
      pendingImpact: null,
      pendingSeat: '0',
      pendingCards: null,
      reducedMotion: false,
      width: 800,
      height: 600,
      dpr: 1,
      startX: 0,
      startY: 0,
      endX: 0,
      endY: 0,
      ctrlX: 0,
      ctrlY: 0,
      spinDir: 1,
      sparkCursor: 0,
      sparkEmitAccum: 0,
      sparks,
      debris,
      smoke,
      visibilityBound: false,
      onVisibilityChange: null,
    };
  }

  const root = ensureOverlayElement(stage);
  cachedState.stage = stage;
  cachedState.root = root;

  if (!cachedState.visibilityBound && typeof document !== 'undefined') {
    cachedState.onVisibilityChange = () => {
      if (document.hidden && cachedState && cachedState.running) {
        clearBombVisual(cachedState.stage);
      }
    };
    document.addEventListener('visibilitychange', cachedState.onVisibilityChange, false);
    cachedState.visibilityBound = true;
  }

  return cachedState;
}

function measureTrajectory(state, stage, seat) {
  const stageRect = stage.getBoundingClientRect();
  const w = Math.max(1, stageRect.width || stage.clientWidth || 800);
  const h = Math.max(1, stageRect.height || stage.clientHeight || 600);
  const dpr = Math.min(MAX_DPR, Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1));

  state.width = w;
  state.height = h;
  state.dpr = dpr;

  // Target: slightly above the center of .arena
  const arena = stage.querySelector('.arena');
  const arenaRect = arena ? arena.getBoundingClientRect() : stageRect;
  const targetClientX = arenaRect.left + arenaRect.width * 0.5;
  const targetClientY = arenaRect.top + arenaRect.height * 0.45;

  // Source: avatar for the given seat, with seat-aware fallback
  const seatId = (seat === 0 || seat === 1 || seat === 2 || seat === '0' || seat === '1' || seat === '2') ? String(seat) : '';
  const avatar = seatId ? stage.querySelector(`#avatar-${seatId}`) : null;
  let sourceClientX;
  let sourceClientY;

  if (avatar) {
    const avRect = avatar.getBoundingClientRect();
    if (avRect.width > 0 && avRect.height > 0) {
      sourceClientX = avRect.left + avRect.width * 0.5;
      sourceClientY = avRect.top + avRect.height * 0.5;
    }
  }

  if (sourceClientX === undefined || sourceClientY === undefined) {
    if (seatId === '1') {
      sourceClientX = stageRect.left + w * 0.86;
      sourceClientY = stageRect.top + h * 0.36;
    } else if (seatId === '2') {
      sourceClientX = stageRect.left + w * 0.14;
      sourceClientY = stageRect.top + h * 0.36;
    } else {
      sourceClientX = stageRect.left + w * 0.5;
      sourceClientY = stageRect.top + h * 0.82;
    }
  }

  // Convert client px -> centered orthographic camera coordinates (1 unit = 1 CSS px, +Y up)
  const startX = sourceClientX - stageRect.left - w * 0.5;
  const startY = h * 0.5 - (sourceClientY - stageRect.top);
  const endX = targetClientX - stageRect.left - w * 0.5;
  const endY = h * 0.5 - (targetClientY - stageRect.top);

  const dx = endX - startX;
  const dy = endY - startY;
  const dist = Math.hypot(dx, dy);
  const arcLift = clamp(dist * 0.24 + 34, 42, Math.min(130, h * 0.22));
  const sideBow = clamp(dx * -0.14, -46, 46);

  state.startX = startX;
  state.startY = startY;
  state.endX = endX;
  state.endY = endY;
  state.ctrlX = (startX + endX) * 0.5 + sideBow;
  state.ctrlY = Math.max(startY, endY) + arcLift;
  state.spinDir = dx >= 0 ? -1 : 1;
}

function resizeRenderer(state) {
  const { width, height, dpr, mode } = state;
  if (mode === 'webgl' && state.renderer && state.camera) {
    state.renderer.setPixelRatio(dpr);
    state.renderer.setSize(width, height, false);
    state.camera.left = -width * 0.5;
    state.camera.right = width * 0.5;
    state.camera.top = height * 0.5;
    state.camera.bottom = -height * 0.5;
    state.camera.updateProjectionMatrix();
  } else if (state.canvas2d) {
    const bw = Math.round(width * dpr);
    const bh = Math.round(height * dpr);
    if (state.canvas2d.width !== bw || state.canvas2d.height !== bh) {
      state.canvas2d.width = bw;
      state.canvas2d.height = bh;
    }
  }
}

function resetPools(state) {
  state.sparkCursor = 0;
  state.sparkEmitAccum = 0;

  for (let i = 0; i < MAX_SPARKS; i += 1) {
    state.sparks[i].active = false;
    if (state.sparkPositions) {
      state.sparkPositions[i * 3] = 0;
      state.sparkPositions[i * 3 + 1] = 0;
      state.sparkPositions[i * 3 + 2] = -9999;
    }
  }

  for (let i = 0; i < MAX_DEBRIS; i += 1) {
    state.debris[i].active = false;
    if (state.debrisInstanced && state.dummy) {
      state.dummy.position.set(0, 0, -9999);
      state.dummy.scale.set(0.0001, 0.0001, 0.0001);
      state.dummy.updateMatrix();
      state.debrisInstanced.setMatrixAt(i, state.dummy.matrix);
    }
  }

  for (let i = 0; i < MAX_SMOKE; i += 1) {
    state.smoke[i].active = false;
    if (state.smokeSprites && state.smokeSprites[i]) {
      state.smokeSprites[i].visible = false;
    }
  }

  if (state.sparkGeo && state.sparkGeo.attributes.position) {
    state.sparkGeo.attributes.position.needsUpdate = true;
  }
  if (state.debrisInstanced) {
    state.debrisInstanced.instanceMatrix.needsUpdate = true;
  }
  if (state.ring1Mesh) state.ring1Mesh.visible = false;
  if (state.ring2Mesh) state.ring2Mesh.visible = false;
  if (state.burstFlashSprite) state.burstFlashSprite.visible = false;
  if (state.bombGroup) state.bombGroup.visible = true;
  if (state.shadowMesh) state.shadowMesh.visible = true;
}

function spawnSpark(state, x, y, z, vx, vy, vz, life) {
  const idx = state.sparkCursor;
  state.sparkCursor = (state.sparkCursor + 1) % MAX_SPARKS;
  const s = state.sparks[idx];
  s.active = true;
  s.x = x;
  s.y = y;
  s.z = z;
  s.vx = vx;
  s.vy = vy;
  s.vz = vz;
  s.age = 0;
  s.life = life;
}

function triggerDetonation(state) {
  if (state.impactTriggered) return;
  state.impactTriggered = true;
  if (state.root) {
    state.root.dataset.phase = 'impact';
  }

  const cb = state.pendingImpact;
  const showcaseStage = state.stage;
  const showcaseSeat = state.pendingSeat;
  const showcaseCards = state.pendingCards;
  state.pendingImpact = null;
  state.pendingCards = null;
  safeInvoke(cb);
  if (showcaseCards && showcaseCards.length > 0) {
    showBombShowcase(showcaseStage, showcaseSeat, showcaseCards);
  }

  const cx = state.endX;
  const cy = state.endY;

  // Radial gold/orange sparks
  const burstCount = state.reducedMotion ? 14 : 36;
  for (let i = 0; i < burstCount; i += 1) {
    const angle = (Math.PI * 2 * i) / burstCount + (Math.random() - 0.5) * 0.28;
    const speed = (state.reducedMotion ? 90 : 170) + Math.random() * 230;
    const life = (state.reducedMotion ? 0.22 : 0.26) + Math.random() * 0.14;
    spawnSpark(
      state,
      cx + Math.cos(angle) * 6,
      cy + Math.sin(angle) * 6,
      18,
      Math.cos(angle) * speed,
      Math.sin(angle) * speed * 0.78 + 38,
      (Math.random() - 0.3) * 90,
      life
    );
  }

  // Ivory & gold geometric shards (WebGL)
  if (!state.reducedMotion) {
    for (let i = 0; i < MAX_DEBRIS; i += 1) {
      const d = state.debris[i];
      const angle = (Math.PI * 2 * i) / MAX_DEBRIS + (Math.random() - 0.5) * 0.35;
      const speed = 135 + Math.random() * 210;
      d.active = true;
      d.x = cx;
      d.y = cy;
      d.z = 22;
      d.vx = Math.cos(angle) * speed;
      d.vy = Math.sin(angle) * speed * 0.8 + 55;
      d.vz = 40 + Math.random() * 80;
      d.rx = Math.random() * Math.PI * 2;
      d.ry = Math.random() * Math.PI * 2;
      d.rz = Math.random() * Math.PI * 2;
      d.vrx = (Math.random() - 0.5) * 18;
      d.vry = (Math.random() - 0.5) * 18;
      d.vrz = (Math.random() - 0.5) * 18;
      d.scale = 0.72 + Math.random() * 0.75;
      d.age = 0;
      d.life = 0.28 + Math.random() * 0.12;
    }
  }

  // Soft ivory/felt-dust puffs
  const smokeCount = state.reducedMotion ? 5 : MAX_SMOKE;
  for (let i = 0; i < smokeCount; i += 1) {
    const sm = state.smoke[i];
    const angle = (Math.PI * 2 * i) / smokeCount + Math.random() * 0.4;
    const speed = 28 + Math.random() * 68;
    sm.active = true;
    sm.x = cx + Math.cos(angle) * 10;
    sm.y = cy + Math.sin(angle) * 8;
    sm.vx = Math.cos(angle) * speed;
    sm.vy = Math.sin(angle) * speed * 0.72 + 18;
    sm.size = 44 + Math.random() * 28;
    sm.maxScale = 1.55 + Math.random() * 0.65;
    sm.age = 0;
    sm.life = 0.34 + Math.random() * 0.08;
  }
}

function updateAndRenderWebGL(state, elapsedMs, dt) {
  const {
    renderer,
    scene,
    camera,
    bombGroup,
    shadowMesh,
    flameSprite,
    coreFlameSprite,
    ring1Mesh,
    ring2Mesh,
    burstFlashSprite,
    sparkPositions,
    sparkGeo,
    sparkMat,
    debrisInstanced,
    shardMat,
    smokeSprites,
    dummy,
    reducedMotion,
    startX,
    startY,
    endX,
    endY,
    ctrlX,
    ctrlY,
    spinDir,
    width,
    height,
  } = state;

  const isMobile = Math.min(width, height) < 540;
  const mobileScale = isMobile ? 0.84 : 1.0;
  const flightDuration = reducedMotion ? 130 : FLIGHT_MS;

  if (elapsedMs < flightDuration) {
    const rawT = clamp(elapsedMs / flightDuration, 0, 1);
    const t = reducedMotion ? easeOutCubic(rawT) : easeInQuad(rawT);

    if (reducedMotion) {
      // Gentle in-place scale pulse at target without flight or shake
      const pulse = 1 + Math.sin(rawT * Math.PI) * 0.24;
      bombGroup.visible = true;
      bombGroup.position.set(endX, endY, 45);
      bombGroup.rotation.set(0.18, 0.25, -0.2);
      bombGroup.scale.setScalar(pulse * mobileScale);

      shadowMesh.visible = true;
      shadowMesh.position.set(endX, endY - 22 * mobileScale, 5);
      shadowMesh.scale.set(1.05 * mobileScale, 0.56 * mobileScale, 1);
      shadowMesh.material.opacity = 0.35;
    } else {
      // Quadratic Bezier trajectory with perspective Z-arch
      const inv = 1 - t;
      const bx = inv * inv * startX + 2 * inv * t * ctrlX + t * t * endX;
      const by = inv * inv * startY + 2 * inv * t * ctrlY + t * t * endY;
      const zArch = Math.sin(rawT * Math.PI) * 145;
      const perspScale = (0.76 + 0.38 * Math.sin(rawT * Math.PI) + 0.22 * t) * mobileScale;

      bombGroup.visible = true;
      bombGroup.position.set(bx, by, 38 + zArch);
      bombGroup.scale.setScalar(perspScale);

      // Dynamic 3D tumble with fuse facing motion & camera
      bombGroup.rotation.z = spinDir * (rawT * Math.PI * 2.15 - 0.35);
      bombGroup.rotation.x = 0.28 + Math.sin(rawT * Math.PI) * 0.42;
      bombGroup.rotation.y = spinDir * (rawT * 1.45);

      // Ground shadow tracking below arc
      const groundY = inv * startY + t * endY - 20 * mobileScale;
      const shadowScale = (1.12 - Math.sin(rawT * Math.PI) * 0.34) * mobileScale;
      shadowMesh.visible = true;
      shadowMesh.position.set(bx, groundY, 4);
      shadowMesh.scale.set(shadowScale, shadowScale * 0.52, 1);
      shadowMesh.material.opacity = 0.44 - Math.sin(rawT * Math.PI) * 0.18;
    }

    // Flicker fuse flame & trail golden-orange sparks
    const flicker = 0.85 + Math.sin(elapsedMs * 0.085) * 0.25;
    flameSprite.scale.set(28 * flicker, 28 * flicker, 1);
    coreFlameSprite.scale.set(14 * flicker, 14 * flicker, 1);

    bombGroup.updateMatrixWorld(true);
    state.fuseTipWorld.copy(state.fuseTipLocal).applyMatrix4(bombGroup.matrixWorld);

    if (!reducedMotion) {
      state.sparkEmitAccum += dt * 78;
      while (state.sparkEmitAccum >= 1) {
        state.sparkEmitAccum -= 1;
        spawnSpark(
          state,
          state.fuseTipWorld.x + (Math.random() - 0.5) * 4,
          state.fuseTipWorld.y + (Math.random() - 0.5) * 4,
          state.fuseTipWorld.z,
          (Math.random() - 0.5) * 65 - spinDir * 24,
          -25 - Math.random() * 55,
          (Math.random() - 0.5) * 30,
          0.2 + Math.random() * 0.12
        );
      }
    }
  } else {
    // Impact & Post-blast phase
    triggerDetonation(state);
    bombGroup.visible = false;
    shadowMesh.visible = false;

    const impactElapsed = elapsedMs - flightDuration;
    const totalAfter = (reducedMotion ? REDUCED_TOTAL_MS : TOTAL_MS) - flightDuration;
    const p = clamp(impactElapsed / Math.max(1, totalAfter), 0, 1);

    // Subtle micro-camera settle (disabled under reduced motion)
    if (!reducedMotion && impactElapsed < 140) {
      const shakeDecay = 1 - impactElapsed / 140;
      const amp = 4.2 * shakeDecay * shakeDecay * mobileScale;
      camera.position.x = Math.sin(impactElapsed * 0.16) * amp;
      camera.position.y = Math.cos(impactElapsed * 0.21) * amp * 0.7;
    } else {
      camera.position.x = 0;
      camera.position.y = 0;
    }

    // Restrained central burst flash (non-fullscreen, warm ivory-gold)
    if (p < 0.34) {
      const fp = p / 0.34;
      const fEase = easeOutCubic(fp);
      const flashSize = (reducedMotion ? 96 : 148) * (0.45 + 0.65 * fEase) * mobileScale;
      burstFlashSprite.visible = true;
      burstFlashSprite.position.set(endX, endY, 30);
      burstFlashSprite.scale.set(flashSize, flashSize * 0.78, 1);
      burstFlashSprite.material.opacity = (1 - fp) * (reducedMotion ? 0.52 : 0.78);
    } else {
      burstFlashSprite.visible = false;
    }

    // Dual low-profile golden shockwave rings on the felt plane
    const maxRingDiameter = (reducedMotion ? 190 : isMobile ? 235 : 295);
    if (p < 0.78) {
      const r1 = easeOutQuart(clamp(p / 0.78, 0, 1));
      const d1 = 26 + maxRingDiameter * r1;
      ring1Mesh.visible = true;
      ring1Mesh.position.set(endX, endY, 10);
      ring1Mesh.scale.set(d1, d1 * 0.56, 1);
      ring1Mesh.material.opacity = (1 - r1) * 0.88;
    } else {
      ring1Mesh.visible = false;
    }

    if (!reducedMotion && p > 0.08 && p < 0.92) {
      const r2 = easeOutExpo(clamp((p - 0.08) / 0.84, 0, 1));
      const d2 = 20 + maxRingDiameter * 0.82 * r2;
      ring2Mesh.visible = true;
      ring2Mesh.position.set(endX, endY, 11);
      ring2Mesh.scale.set(d2, d2 * 0.56, 1);
      ring2Mesh.material.opacity = (1 - r2) * 0.72;
    } else {
      ring2Mesh.visible = false;
    }
  }

  // Update spark particles
  let maxSparkAlpha = 0;
  for (let i = 0; i < MAX_SPARKS; i += 1) {
    const s = state.sparks[i];
    if (!s.active) {
      sparkPositions[i * 3 + 2] = -9999;
      continue;
    }
    s.age += dt;
    if (s.age >= s.life) {
      s.active = false;
      sparkPositions[i * 3 + 2] = -9999;
      continue;
    }
    s.vy -= 260 * dt;
    s.vx *= 1 - 2.2 * dt;
    s.vy *= 1 - 1.6 * dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.z += s.vz * dt;
    sparkPositions[i * 3] = s.x;
    sparkPositions[i * 3 + 1] = s.y;
    sparkPositions[i * 3 + 2] = s.z;
    const rem = 1 - s.age / s.life;
    if (rem > maxSparkAlpha) maxSparkAlpha = rem;
  }
  sparkMat.opacity = clamp(maxSparkAlpha * 1.15, 0, 1);
  sparkGeo.attributes.position.needsUpdate = true;

  // Update instanced geometric shards
  let maxShardAlpha = 0;
  for (let i = 0; i < MAX_DEBRIS; i += 1) {
    const d = state.debris[i];
    if (!d.active) {
      dummy.position.set(0, 0, -9999);
      dummy.scale.set(0.0001, 0.0001, 0.0001);
      dummy.updateMatrix();
      debrisInstanced.setMatrixAt(i, dummy.matrix);
      continue;
    }
    d.age += dt;
    if (d.age >= d.life) {
      d.active = false;
      dummy.position.set(0, 0, -9999);
      dummy.scale.set(0.0001, 0.0001, 0.0001);
      dummy.updateMatrix();
      debrisInstanced.setMatrixAt(i, dummy.matrix);
      continue;
    }
    const lifeRatio = d.age / d.life;
    d.vy -= 310 * dt;
    d.vx *= 1 - 2.4 * dt;
    d.vy *= 1 - 2.0 * dt;
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    d.z += d.vz * dt;
    d.rx += d.vrx * dt;
    d.ry += d.vry * dt;
    d.rz += d.vrz * dt;

    const sc = d.scale * (1 - lifeRatio * 0.72) * mobileScale;
    dummy.position.set(d.x, d.y, d.z);
    dummy.rotation.set(d.rx, d.ry, d.rz);
    dummy.scale.set(sc, sc * 0.65, sc);
    dummy.updateMatrix();
    debrisInstanced.setMatrixAt(i, dummy.matrix);

    const alpha = 1 - lifeRatio;
    if (alpha > maxShardAlpha) maxShardAlpha = alpha;
  }
  shardMat.opacity = clamp(maxShardAlpha * 1.1, 0, 1);
  debrisInstanced.instanceMatrix.needsUpdate = true;

  // Update lightweight felt dust / smoke puffs
  for (let i = 0; i < MAX_SMOKE; i += 1) {
    const sm = state.smoke[i];
    const sprite = smokeSprites[i];
    if (!sm.active) {
      sprite.visible = false;
      continue;
    }
    sm.age += dt;
    if (sm.age >= sm.life) {
      sm.active = false;
      sprite.visible = false;
      continue;
    }
    const sr = sm.age / sm.life;
    const ease = easeOutCubic(sr);
    sm.x += sm.vx * dt * (1 - sr * 0.6);
    sm.y += sm.vy * dt * (1 - sr * 0.6);
    const sz = sm.size * (0.65 + sm.maxScale * ease) * mobileScale;
    sprite.visible = true;
    sprite.position.set(sm.x, sm.y, 16 + i * 0.2);
    sprite.scale.set(sz, sz * 0.82, 1);
    sprite.material.opacity = (1 - sr) * (1 - sr) * 0.42;
  }

  renderer.render(scene, camera);
}

function drawCardBomb2D(ctx, x, y, radius, angle, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.globalAlpha = alpha;

  // Soft drop shadow on felt
  ctx.save();
  ctx.fillStyle = 'rgba(4, 18, 12, 0.42)';
  ctx.beginPath();
  ctx.ellipse(3, radius * 0.88, radius * 0.92, radius * 0.44, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Obsidian 3D shaded sphere silhouette
  const bodyGrad = ctx.createRadialGradient(
    -radius * 0.34,
    -radius * 0.36,
    radius * 0.1,
    0,
    0,
    radius
  );
  bodyGrad.addColorStop(0.0, '#4f5d6b');
  bodyGrad.addColorStop(0.32, '#222832');
  bodyGrad.addColorStop(0.82, '#10141a');
  bodyGrad.addColorStop(1.0, '#2c2212');

  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();

  // Golden-cyan crisp rim highlight
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = 'rgba(238, 191, 92, 0.72)';
  ctx.stroke();

  // Brass cap
  const capW = radius * 0.56;
  const capH = radius * 0.26;
  const capGrad = ctx.createLinearGradient(-capW * 0.5, -radius - capH, capW * 0.5, -radius);
  capGrad.addColorStop(0, '#f3ca6b');
  capGrad.addColorStop(0.5, '#c8922c');
  capGrad.addColorStop(1, '#8c6114');
  ctx.fillStyle = capGrad;
  ctx.fillRect(-capW * 0.5, -radius - capH * 0.75, capW, capH);

  // Curved fuse
  ctx.strokeStyle = '#dfd0af';
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -radius - capH * 0.7);
  ctx.quadraticCurveTo(radius * 0.22, -radius * 1.48, radius * 0.56, -radius * 1.66);
  ctx.stroke();

  // Fuse tip spark glow
  const tipX = radius * 0.56;
  const tipY = -radius * 1.66;
  const tipGrad = ctx.createRadialGradient(tipX, tipY, 0, tipX, tipY, radius * 0.55);
  tipGrad.addColorStop(0, 'rgba(255, 255, 240, 0.98)');
  tipGrad.addColorStop(0.4, 'rgba(255, 204, 88, 0.72)');
  tipGrad.addColorStop(1, 'rgba(255, 150, 30, 0)');
  ctx.fillStyle = tipGrad;
  ctx.beginPath();
  ctx.arc(tipX, tipY, radius * 0.55, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function updateAndRenderCanvas2D(state, elapsedMs, dt) {
  const ctx = state.ctx2d;
  if (!ctx) return;

  const { width, height, dpr, reducedMotion, startX, startY, endX, endY, ctrlX, ctrlY, spinDir } = state;
  const isMobile = Math.min(width, height) < 540;
  const mobileScale = isMobile ? 0.84 : 1.0;
  const flightDuration = reducedMotion ? 130 : FLIGHT_MS;

  // Convert centered camera coords (+Y up) to Canvas2D coords (+Y down)
  const toScreenX = (cx) => width * 0.5 + cx;
  const toScreenY = (cy) => height * 0.5 - cy;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, width, height);

  if (elapsedMs < flightDuration) {
    const rawT = clamp(elapsedMs / flightDuration, 0, 1);
    const t = reducedMotion ? easeOutCubic(rawT) : easeInQuad(rawT);

    if (reducedMotion) {
      const pulse = 1 + Math.sin(rawT * Math.PI) * 0.22;
      drawCardBomb2D(ctx, toScreenX(endX), toScreenY(endY), 22 * pulse * mobileScale, -0.18, 0.95);
    } else {
      const inv = 1 - t;
      const bx = inv * inv * startX + 2 * inv * t * ctrlX + t * t * endX;
      const by = inv * inv * startY + 2 * inv * t * ctrlY + t * t * endY;
      const sx = toScreenX(bx);
      const sy = toScreenY(by);

      // Short subtle golden arc trail
      const trailT = Math.max(0, t - 0.24);
      const tInv = 1 - trailT;
      const tx = tInv * tInv * startX + 2 * tInv * trailT * ctrlX + trailT * trailT * endX;
      const ty = tInv * tInv * startY + 2 * tInv * trailT * ctrlY + trailT * trailT * endY;

      const trailGrad = ctx.createLinearGradient(toScreenX(tx), toScreenY(ty), sx, sy);
      trailGrad.addColorStop(0, 'rgba(246, 198, 92, 0)');
      trailGrad.addColorStop(1, 'rgba(255, 214, 118, 0.36)');
      ctx.strokeStyle = trailGrad;
      ctx.lineWidth = 6 * mobileScale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(toScreenX(tx), toScreenY(ty));
      ctx.lineTo(sx, sy);
      ctx.stroke();

      const scale = (0.8 + 0.32 * Math.sin(rawT * Math.PI) + 0.18 * t) * mobileScale;
      const angle = -spinDir * (rawT * Math.PI * 1.9 - 0.3);
      drawCardBomb2D(ctx, sx, sy, 22 * scale, angle, 1);

      state.sparkEmitAccum += dt * 48;
      while (state.sparkEmitAccum >= 1) {
        state.sparkEmitAccum -= 1;
        spawnSpark(
          state,
          bx + (Math.random() - 0.5) * 8,
          by + 24 * scale,
          0,
          (Math.random() - 0.5) * 55,
          -20 - Math.random() * 45,
          0,
          0.2
        );
      }
    }
  } else {
    triggerDetonation(state);
    const impactElapsed = elapsedMs - flightDuration;
    const totalAfter = (reducedMotion ? REDUCED_TOTAL_MS : TOTAL_MS) - flightDuration;
    const p = clamp(impactElapsed / Math.max(1, totalAfter), 0, 1);

    const cx = toScreenX(endX);
    const cy = toScreenY(endY);

    // Soft central glow
    if (p < 0.38) {
      const fp = p / 0.38;
      const r = (reducedMotion ? 44 : 68) * (0.4 + 0.65 * easeOutCubic(fp)) * mobileScale;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, `rgba(255, 246, 214, ${(1 - fp) * 0.75})`);
      g.addColorStop(0.55, `rgba(248, 194, 78, ${(1 - fp) * 0.38})`);
      g.addColorStop(1, 'rgba(240, 175, 50, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Single crisp elliptical golden shockwave ring in 2D fallback
    if (p < 0.85) {
      const rp = easeOutQuart(p / 0.85);
      const rx = (16 + (reducedMotion ? 86 : 126) * rp) * mobileScale;
      const ry = rx * 0.56;
      ctx.save();
      ctx.strokeStyle = `rgba(248, 206, 102, ${(1 - rp) * 0.88})`;
      ctx.lineWidth = (3.4 - 1.8 * rp) * mobileScale;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Update & draw 2D sparks
  for (let i = 0; i < MAX_SPARKS; i += 1) {
    const s = state.sparks[i];
    if (!s.active) continue;
    s.age += dt;
    if (s.age >= s.life) {
      s.active = false;
      continue;
    }
    s.vy -= 240 * dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    const rem = 1 - s.age / s.life;
    ctx.fillStyle = `rgba(255, 206, 96, ${rem * 0.92})`;
    ctx.beginPath();
    ctx.arc(toScreenX(s.x), toScreenY(s.y), 2.3 * rem + 0.8, 0, Math.PI * 2);
    ctx.fill();
  }

  // Update & draw 2D lightweight dust puffs
  for (let i = 0; i < MAX_SMOKE; i += 1) {
    const sm = state.smoke[i];
    if (!sm.active) continue;
    sm.age += dt;
    if (sm.age >= sm.life) {
      sm.active = false;
      continue;
    }
    const sr = sm.age / sm.life;
    sm.x += sm.vx * dt * (1 - sr * 0.6);
    sm.y += sm.vy * dt * (1 - sr * 0.6);
    const rad = sm.size * 0.45 * (0.65 + sm.maxScale * easeOutCubic(sr)) * mobileScale;
    const alpha = (1 - sr) * (1 - sr) * 0.26;
    ctx.fillStyle = `rgba(232, 226, 210, ${alpha})`;
    ctx.beginPath();
    ctx.ellipse(toScreenX(sm.x), toScreenY(sm.y), rad, rad * 0.78, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function clearBombVisual(stage, force = false) {
  const state = cachedState;
  if (!state) return;
  if (!force && stage && state.stage && stage !== state.stage) return;

  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = 0;
  }
  state.running = false;
  state.pendingImpact = null;
  state.pendingCards = null;
  state.impactTriggered = false;

  if (state.camera) {
    state.camera.position.set(0, 0, 900);
  }
  resetPools(state);

  if (state.mode === 'webgl' && state.renderer && state.scene && state.camera && !state.contextLost) {
    try {
      state.renderer.clear();
    } catch {
      // Ignore context-loss errors during cleanup
    }
  } else if (state.ctx2d && state.canvas2d) {
    state.ctx2d.clearRect(0, 0, state.canvas2d.width, state.canvas2d.height);
  }

  const root = (!force && stage && stage.querySelector(`#${ROOT_ID}`)) || state.root;
  if (root) {
    delete root.dataset.phase;
    root.hidden = true;
    root.style.display = 'none';
  }
}

export function clearBombEffect(stage) {
  clearBombVisual(stage);
  clearBombShowcases(stage);
}

export function playBombEffect(stage, seat, onImpact, cards = []) {
  const bombCards = normalizeBombCards(cards);
  const seatId = normalizeSeat(seat);

  if (!stage || typeof stage.querySelector !== 'function') {
    safeInvoke(onImpact);
    return;
  }

  let impactHandled = false;
  const invokeImpactOnce = () => {
    if (impactHandled) return;
    impactHandled = true;
    safeInvoke(onImpact);
  };

  try {
    if (
      cachedState &&
      cachedState.running &&
      !cachedState.impactTriggered &&
      cachedState.pendingCards &&
      cachedState.pendingCards.length > 0
    ) {
      const pendingCards = cachedState.pendingCards;
      cachedState.pendingCards = null;
      showBombShowcase(cachedState.stage, cachedState.pendingSeat, pendingCards);
    }

    // Cancel any active flight animation & unplayed callback without removing active showcase holds
    clearBombVisual(stage, true);

    const state = getOrCreateState(stage);
    const root = state.root;
    const reduced = prefersReducedMotion();
    state.reducedMotion = reduced;

    // Choose renderer: WebGL when available and motion is not reduced; Canvas2D fallback otherwise
    let useWebGL = !reduced && initWebGL(state, root);
    if (!useWebGL) {
      const ok2d = initCanvas2D(state, root);
      if (!ok2d) {
        invokeImpactOnce();
        showBombShowcase(stage, seatId, bombCards);
        return;
      }
      state.mode = 'canvas';
    } else {
      state.mode = 'webgl';
    }

    root.dataset.renderer = state.mode;
    root.dataset.phase = 'flight';
    root.hidden = false;
    root.style.display = 'block';

    measureTrajectory(state, stage, seat);
    resizeRenderer(state);
    resetPools(state);

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    state.startTime = now;
    state.lastTime = now;
    state.impactTriggered = false;
    state.pendingImpact = typeof onImpact === 'function' ? invokeImpactOnce : null;
    state.pendingSeat = seatId;
    state.pendingCards = bombCards;
    state.running = true;

    const duration = reduced ? REDUCED_TOTAL_MS : TOTAL_MS;

    const tick = (frameNow) => {
      if (!state.running) return;
      if (typeof document !== 'undefined' && document.hidden) {
        clearBombVisual(stage);
        return;
      }

      let elapsedMs = Math.max(0, frameNow - state.startTime);
      const impactCapMs = (reduced ? 130 : FLIGHT_MS) + 16;
      if (!state.impactTriggered && elapsedMs > impactCapMs) {
        elapsedMs = impactCapMs;
        state.startTime = frameNow - elapsedMs;
      }
      const dt = clamp((frameNow - state.lastTime) / 1000, 0.001, 0.05);
      state.lastTime = frameNow;

      try {
        if (state.mode === 'webgl' && !state.contextLost) {
          updateAndRenderWebGL(state, elapsedMs, dt);
        } else {
          if (state.mode === 'webgl' && state.contextLost) {
            if (initCanvas2D(state, root)) {
              state.mode = 'canvas';
              root.dataset.renderer = 'canvas';
              resizeRenderer(state);
            }
          }
          updateAndRenderCanvas2D(state, elapsedMs, dt);
        }
      } catch {
        // Never allow visual effect error to disrupt gameplay or audio callback
        triggerDetonation(state);
        clearBombVisual(stage);
        return;
      }

      if (elapsedMs >= duration) {
        triggerDetonation(state);
        clearBombVisual(stage);
        return;
      }

      state.rafId = requestAnimationFrame(tick);
    };

    // Render initial frame synchronously so screenshot/first-paint checks capture immediately
    if (state.mode === 'webgl') {
      updateAndRenderWebGL(state, 0, 0.016);
    } else {
      updateAndRenderCanvas2D(state, 0, 0.016);
    }

    const firstPaintTime = performance.now();
    state.startTime = firstPaintTime;
    state.lastTime = firstPaintTime;

    state.rafId = requestAnimationFrame(tick);
  } catch {
    const alreadyImpacted = Boolean(cachedState && cachedState.impactTriggered);
    if (cachedState && cachedState.pendingImpact) {
      const cb = cachedState.pendingImpact;
      cachedState.pendingImpact = null;
      safeInvoke(cb);
    } else if (!alreadyImpacted) {
      invokeImpactOnce();
    }
    if (!alreadyImpacted) {
      showBombShowcase(stage, seatId, bombCards);
    }
    clearBombVisual(stage, true);
  }
}
