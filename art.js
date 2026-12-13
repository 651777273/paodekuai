import * as THREE from 'three';

let _uid = 0;
function uid(prefix) {
  return `rl_${prefix}_${++_uid}`;
}

function makeRoundedRectPath(w, h, r, clockwise = false) {
  const path = clockwise ? new THREE.Path() : new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  const cr = Math.max(0.01, Math.min(r, hw * 0.48, hh * 0.48));

  if (!clockwise) {
    path.moveTo(-hw + cr, -hh);
    path.lineTo(hw - cr, -hh);
    path.absarc(hw - cr, -hh + cr, cr, -Math.PI / 2, 0, false);
    path.lineTo(hw, hh - cr);
    path.absarc(hw - cr, hh - cr, cr, 0, Math.PI / 2, false);
    path.lineTo(-hw + cr, hh);
    path.absarc(-hw + cr, hh - cr, cr, Math.PI / 2, Math.PI, false);
    path.lineTo(-hw, -hh + cr);
    path.absarc(-hw + cr, -hh + cr, cr, Math.PI, Math.PI * 1.5, false);
  } else {
    path.moveTo(-hw + cr, -hh);
    path.absarc(-hw + cr, -hh + cr, cr, -Math.PI / 2, -Math.PI, true);
    path.lineTo(-hw, hh - cr);
    path.absarc(-hw + cr, hh - cr, cr, Math.PI, Math.PI / 2, true);
    path.lineTo(hw - cr, hh);
    path.absarc(hw - cr, hh - cr, cr, Math.PI / 2, 0, true);
    path.lineTo(hw, -hh + cr);
    path.absarc(hw - cr, -hh + cr, cr, 0, -Math.PI / 2, true);
    path.lineTo(-hw + cr, -hh);
  }
  return path;
}

function makeRoundedFrameGeometry(outerW, outerH, outerR, innerW, innerH, innerR, depth, bevel = 0.004) {
  const shape = makeRoundedRectPath(outerW, outerH, outerR, false);
  const hole = makeRoundedRectPath(innerW, innerH, innerR, true);
  shape.holes.push(hole);
  return new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 28,
  });
}

function createFeltTextures() {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  cCtx.fillStyle = '#0e4e47';
  cCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  const cImg = cCtx.getImageData(0, 0, size, size);
  const bImg = bCtx.getImageData(0, 0, size, size);
  const cd = cImg.data;
  const bd = bImg.data;

  let seed = 13379;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const twill = ((x + y) & 3) === 0 ? 4.5 : ((x - y) & 3) === 0 ? -3.5 : 0;
      const fineWeave = ((x & 1) ^ (y & 1)) ? 2.2 : -2.2;
      const woolNoise = (rand() - 0.5) * 14;
      const cloud =
        Math.sin((x / size) * Math.PI * 4) * Math.cos((y / size) * Math.PI * 4) * 3.5 +
        Math.sin(((x + y) / size) * Math.PI * 6) * 2;
      const delta = twill + fineWeave + woolNoise + cloud;

      cd[idx] = Math.max(0, Math.min(255, 13 + delta * 0.55));
      cd[idx + 1] = Math.max(0, Math.min(255, 79 + delta * 1.05));
      cd[idx + 2] = Math.max(0, Math.min(255, 72 + delta * 0.95));
      cd[idx + 3] = 255;

      const bVal = Math.max(0, Math.min(255, 128 + twill * 6 + fineWeave * 5 + woolNoise * 3.2));
      bd[idx] = bVal;
      bd[idx + 1] = bVal;
      bd[idx + 2] = bVal;
      bd[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  // Subtle cross-hatched brushed wool fibers
  cCtx.strokeStyle = 'rgba(255, 245, 220, 0.022)';
  cCtx.lineWidth = 1;
  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 5 + rand() * 14;
    const ang = rand() * Math.PI * 2;
    cCtx.beginPath();
    cCtx.moveTo(x, y);
    cCtx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    cCtx.stroke();
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.repeat.set(6, 4);

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(6, 4);

  return { map, bumpMap };
}

function createVignetteTexture() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createRadialGradient(
    size * 0.5,
    size * 0.48,
    size * 0.08,
    size * 0.5,
    size * 0.5,
    size * 0.66
  );
  grad.addColorStop(0, 'rgba(38, 138, 122, 0.24)');
  grad.addColorStop(0.45, 'rgba(10, 52, 47, 0.04)');
  grad.addColorStop(0.8, 'rgba(3, 21, 20, 0.36)');
  grad.addColorStop(1, 'rgba(2, 13, 13, 0.72)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWoodTexture() {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#1d1612';
  ctx.fillRect(0, 0, w, h);

  for (let y = 0; y < h; y++) {
    const wave = Math.sin(y * 0.14) * 5 + Math.cos(y * 0.045) * 8;
    const r = Math.max(12, Math.min(54, Math.round(32 + wave * 0.6)));
    const g = Math.max(8, Math.min(40, Math.round(23 + wave * 0.45)));
    const b = Math.max(6, Math.min(32, Math.round(18 + wave * 0.3)));
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, y, w, 1);
  }

  ctx.strokeStyle = 'rgba(210, 168, 108, 0.04)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 40; i++) {
    const y = (i / 40) * h;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(w * 0.33, y + Math.sin(i) * 4, w * 0.66, y - Math.cos(i) * 4, w, y);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.repeat.set(3, 3);
  return tex;
}

function createCornerOrnamentTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = '#e3c47f';
  ctx.fillStyle = '#d9b566';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Delicate Chinese geometric corner scroll (top-left orientation)
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(24, 178);
  ctx.lineTo(24, 48);
  ctx.quadraticCurveTo(24, 24, 48, 24);
  ctx.lineTo(178, 24);
  ctx.stroke();

  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(42, 148);
  ctx.lineTo(42, 62);
  ctx.quadraticCurveTo(42, 42, 62, 42);
  ctx.lineTo(148, 42);
  ctx.stroke();

  // Inner fretwork key curl
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(64, 104);
  ctx.lineTo(64, 64);
  ctx.lineTo(104, 64);
  ctx.lineTo(104, 82);
  ctx.lineTo(82, 82);
  ctx.lineTo(82, 92);
  ctx.stroke();

  // Ruyi flourish terminals
  ctx.beginPath();
  ctx.arc(166, 42, 5.5, 0, Math.PI * 2);
  ctx.arc(42, 166, 5.5, 0, Math.PI * 2);
  ctx.fill();

  // Corner diamond jewel accent
  ctx.beginPath();
  ctx.moveTo(54, 46);
  ctx.lineTo(62, 54);
  ctx.lineTo(54, 62);
  ctx.lineTo(46, 54);
  ctx.closePath();
  ctx.fill();

  // Subtle decorative lotus petals fanning into corner
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(74, 74);
  ctx.quadraticCurveTo(106, 76, 114, 114);
  ctx.quadraticCurveTo(76, 106, 74, 74);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createMedallionTexture() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;

  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(222, 190, 120, 0.9)';
  ctx.fillStyle = 'rgba(222, 190, 120, 0.85)';

  // Outer fine concentric rings
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(cx, cy, 210, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(cx, cy, 196, 0, Math.PI * 2);
  ctx.stroke();

  ctx.setLineDash([4, 8]);
  ctx.beginPath();
  ctx.arc(cx, cy, 178, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Eight-petal subtle lotus compass
  ctx.lineWidth = 1.8;
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(0, -48);
    ctx.quadraticCurveTo(26, -108, 0, -162);
    ctx.quadraticCurveTo(-26, -108, 0, -48);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, -186, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Rotated double square seal motif
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 2; i++) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((i * Math.PI) / 4);
    ctx.strokeRect(-72, -72, 144, 144);
    ctx.restore();
  }

  // Inner circle + central diamond
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(cx, cy, 42, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx, cy - 22);
  ctx.lineTo(cx + 16, cy);
  ctx.lineTo(cx, cy + 22);
  ctx.lineTo(cx - 16, cy);
  ctx.closePath();
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function mountFallbackTable(container) {
  const idBg = uid('fb_bg');
  const idVig = uid('fb_vig');
  const idGold = uid('fb_gold');
  const idNoise = uid('fb_noise');

  const wrap = document.createElement('div');
  wrap.style.cssText =
    'position:absolute;inset:0;width:100%;height:100%;overflow:hidden;pointer-events:none;background:#082d2a;';

  wrap.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" preserveAspectRatio="none" width="100%" height="100%" style="display:block;width:100%;height:100%">
    <defs>
      <radialGradient id="${idBg}" cx="50%" cy="46%" r="68%">
        <stop offset="0%" stop-color="#19695f"/>
        <stop offset="52%" stop-color="#0f4e47"/>
        <stop offset="88%" stop-color="#09312e"/>
        <stop offset="100%" stop-color="#051c1b"/>
      </radialGradient>
      <radialGradient id="${idVig}" cx="50%" cy="50%" r="72%">
        <stop offset="58%" stop-color="#000000" stop-opacity="0"/>
        <stop offset="100%" stop-color="#020c0c" stop-opacity="0.62"/>
      </radialGradient>
      <linearGradient id="${idGold}" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#eed596"/>
        <stop offset="50%" stop-color="#c49a4c"/>
        <stop offset="100%" stop-color="#e5c77e"/>
      </linearGradient>
      <pattern id="${idNoise}" width="6" height="6" patternUnits="userSpaceOnUse">
        <path d="M0 0L6 6M6 0L0 6" stroke="#ffffff" stroke-opacity="0.025" stroke-width="0.7"/>
      </pattern>
    </defs>
    <rect width="1200" height="800" fill="url(#${idBg})"/>
    <rect width="1200" height="800" fill="url(#${idNoise})"/>
    <rect width="1200" height="800" fill="url(#${idVig})"/>
    <rect x="6" y="6" width="1188" height="788" rx="18" fill="none" stroke="#1e1510" stroke-width="14"/>
    <rect x="13" y="13" width="1174" height="774" rx="14" fill="none" stroke="url(#${idGold})" stroke-opacity="0.45" stroke-width="1.5"/>
    <rect x="34" y="34" width="1132" height="732" rx="44" fill="none" stroke="url(#${idGold})" stroke-opacity="0.68" stroke-width="2.2"/>
    <rect x="46" y="46" width="1108" height="708" rx="34" fill="none" stroke="url(#${idGold})" stroke-opacity="0.42" stroke-width="1.2"/>
    <g stroke="url(#${idGold})" stroke-opacity="0.5" fill="none" stroke-width="1.6">
      <path d="M56 112 L56 64 Q56 56 64 56 L112 56"/>
      <path d="M1144 112 L1144 64 Q1144 56 1136 56 L1088 56"/>
      <path d="M56 688 L56 736 Q56 744 64 744 L112 744"/>
      <path d="M1144 688 L1144 736 Q1144 744 1136 744 L1088 744"/>
    </g>
    <g transform="translate(600,400)" stroke="url(#${idGold})" stroke-opacity="0.14" fill="none">
      <circle r="118" stroke-width="1.5"/>
      <circle r="106" stroke-width="1" stroke-dasharray="4 6"/>
      <rect x="-54" y="-54" width="108" height="108" transform="rotate(45)" stroke-width="1.2"/>
      <rect x="-54" y="-54" width="108" height="108" stroke-width="1.2"/>
    </g>
  </svg>`;

  container.innerHTML = '';
  container.appendChild(wrap);

  return () => {
    if (wrap.parentNode === container) container.removeChild(wrap);
  };
}

export function mountTable(container) {
  if (!container) return () => {};

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
  } catch {
    return mountFallbackTable(container);
  }

  const gl = renderer.getContext();
  if (!gl) {
    renderer.dispose();
    return mountFallbackTable(container);
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.domElement.style.cssText =
    'position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;';

  container.innerHTML = '';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x06201e);

  const camZ = 10;
  const fov = 34;
  const camera = new THREE.PerspectiveCamera(fov, 16 / 9, 0.1, 60);
  camera.position.set(0, 0, camZ);
  camera.lookAt(0, 0, 0);

  // Lighting rig: soft warm overhead pool + subtle drifting specular rim + cool jade fill
  const hemiLight = new THREE.HemisphereLight(0xd9f2ea, 0x041817, 0.72);
  scene.add(hemiLight);

  const keySpot = new THREE.SpotLight(0xfff0d4, 3.0, 28, Math.PI / 2.45, 0.82, 0);
  keySpot.position.set(0, 0.5, 9.2);
  keySpot.target.position.set(0, -0.1, 0);
  scene.add(keySpot);
  scene.add(keySpot.target);

  const shimmerLight = new THREE.PointLight(0xffe09c, 1.15, 22, 0);
  shimmerLight.position.set(2.8, 1.8, 4.6);
  scene.add(shimmerLight);

  const coolFill = new THREE.PointLight(0x45b8a8, 0.45, 22, 0);
  coolFill.position.set(-3.2, -2.0, 5.2);
  scene.add(coolFill);

  // Procedural textures & PBR materials
  const { map: feltMap, bumpMap: feltBump } = createFeltTextures();
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  feltMap.anisotropy = maxAniso;
  feltBump.anisotropy = maxAniso;

  const vignetteTex = createVignetteTexture();
  const woodTex = createWoodTexture();
  const cornerTex = createCornerOrnamentTexture();
  const medallionTex = createMedallionTexture();

  const feltMat = new THREE.MeshStandardMaterial({
    map: feltMap,
    bumpMap: feltBump,
    bumpScale: 0.018,
    roughness: 0.92,
    metalness: 0.02,
  });

  const vignetteMat = new THREE.MeshBasicMaterial({
    map: vignetteTex,
    transparent: true,
    depthWrite: false,
  });

  const woodMat = new THREE.MeshStandardMaterial({
    map: woodTex,
    roughness: 0.46,
    metalness: 0.14,
  });

  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xdab66a,
    roughness: 0.28,
    metalness: 0.86,
  });

  const brassSubtleMat = new THREE.MeshStandardMaterial({
    color: 0xc9a359,
    roughness: 0.34,
    metalness: 0.8,
  });

  const cornerMat = new THREE.MeshStandardMaterial({
    map: cornerTex,
    transparent: true,
    opacity: 0.78,
    roughness: 0.32,
    metalness: 0.78,
    depthWrite: false,
  });

  const medallionMat = new THREE.MeshStandardMaterial({
    map: medallionTex,
    transparent: true,
    opacity: 0.14,
    roughness: 0.4,
    metalness: 0.72,
    depthWrite: false,
  });

  // Base oversized felt plane
  const feltGeo = new THREE.PlaneGeometry(36, 26);
  const feltMesh = new THREE.Mesh(feltGeo, feltMat);
  feltMesh.position.z = 0;
  scene.add(feltMesh);

  // Vignette plane dynamically scaled to viewport
  const vignetteGeo = new THREE.PlaneGeometry(1, 1);
  const vignetteMesh = new THREE.Mesh(vignetteGeo, vignetteMat);
  vignetteMesh.position.z = 0.002;
  scene.add(vignetteMesh);

  // Subtle central medallion
  const medallionGeo = new THREE.PlaneGeometry(1, 1);
  const medallionMesh = new THREE.Mesh(medallionGeo, medallionMat);
  medallionMesh.position.z = 0.003;
  scene.add(medallionMesh);

  // Dynamic group for responsive 3D bezel, double brass racetrack lines & corner flourishes
  const dynamicGroup = new THREE.Group();
  scene.add(dynamicGroup);

  const cornerPlaneGeo = new THREE.PlaneGeometry(1, 1);
  const studGeo = new THREE.OctahedronGeometry(0.022, 0);

  function clearDynamicGroup() {
    while (dynamicGroup.children.length > 0) {
      const child = dynamicGroup.children.pop();
      if (child.geometry && child.geometry !== cornerPlaneGeo && child.geometry !== studGeo) {
        child.geometry.dispose();
      }
    }
  }

  let visW = 10;
  let visH = 6;

  function rebuildTableTrim(widthPx, heightPx) {
    const aspect = widthPx / heightPx;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    renderer.setSize(widthPx, heightPx, false);

    visH = 2 * Math.tan((fov * Math.PI) / 360) * camZ;
    visW = visH * aspect;

    // Maintain consistent felt weave scale across viewports
    feltMap.repeat.set(Math.max(4, visW * 0.65), Math.max(4, visH * 0.65));
    feltBump.repeat.copy(feltMap.repeat);

    vignetteMesh.scale.set(visW * 1.04, visH * 1.04, 1);

    const minDim = Math.min(visW, visH);
    const medSize = minDim * 0.34;
    medallionMesh.scale.set(medSize, medSize, 1);
    medallionMesh.position.set(0, 0.05 * minDim, 0.003);

    clearDynamicGroup();

    const isCompact = widthPx < 640 || heightPx < 540;
    const railThickness = minDim * (isCompact ? 0.016 : 0.022);
    const railOuterR = minDim * 0.03;
    const railInnerW = Math.max(0.5, visW - railThickness * 2);
    const railInnerH = Math.max(0.5, visH - railThickness * 2);
    const railInnerR = minDim * (isCompact ? 0.022 : 0.032);

    // 1. 3D beveled dark walnut perimeter rail framing the viewport
    const railGeo = makeRoundedFrameGeometry(
      visW + 0.8,
      visH + 0.8,
      railOuterR,
      railInnerW,
      railInnerH,
      railInnerR,
      0.22,
      0.032
    );
    const railMesh = new THREE.Mesh(railGeo, woodMat);
    railMesh.position.z = -0.01;
    dynamicGroup.add(railMesh);

    // 2. Slim inlaid brass bezel along inner edge of wood rail
    const bezelT = minDim * 0.0036;
    const bezelGeo = makeRoundedFrameGeometry(
      railInnerW + bezelT * 2,
      railInnerH + bezelT * 2,
      railInnerR + bezelT,
      railInnerW - bezelT * 0.5,
      railInnerH - bezelT * 0.5,
      Math.max(0.02, railInnerR - bezelT),
      0.045,
      0.004
    );
    const bezelMesh = new THREE.Mesh(bezelGeo, brassSubtleMat);
    bezelMesh.position.z = 0.002;
    dynamicGroup.add(bezelMesh);

    // 3. Double gold-brass inset racetrack lines on the jade felt
    const marginX = Math.max(railThickness + minDim * 0.028, visW * (isCompact ? 0.032 : 0.034));
    const marginY = Math.max(railThickness + minDim * 0.028, visH * (isCompact ? 0.028 : 0.038));

    const outerTrackW = Math.max(0.5, visW - marginX * 2);
    const outerTrackH = Math.max(0.5, visH - marginY * 2);
    const outerTrackR = Math.min(minDim * 0.088, outerTrackW * 0.18, outerTrackH * 0.18);
    const line1T = Math.max(0.011, minDim * 0.0026);

    const track1Geo = makeRoundedFrameGeometry(
      outerTrackW,
      outerTrackH,
      outerTrackR,
      outerTrackW - line1T * 2,
      outerTrackH - line1T * 2,
      Math.max(0.02, outerTrackR - line1T),
      0.008,
      0.002
    );
    const track1Mesh = new THREE.Mesh(track1Geo, brassMat);
    track1Mesh.position.z = 0.003;
    dynamicGroup.add(track1Mesh);

    const trackGap = Math.max(0.055, minDim * 0.0135);
    const innerTrackW = Math.max(0.4, outerTrackW - trackGap * 2);
    const innerTrackH = Math.max(0.4, outerTrackH - trackGap * 2);
    const innerTrackR = Math.max(0.02, outerTrackR - trackGap * 0.85);
    const line2T = Math.max(0.007, minDim * 0.0016);

    const track2Geo = makeRoundedFrameGeometry(
      innerTrackW,
      innerTrackH,
      innerTrackR,
      innerTrackW - line2T * 2,
      innerTrackH - line2T * 2,
      Math.max(0.015, innerTrackR - line2T),
      0.006,
      0.0015
    );
    const track2Mesh = new THREE.Mesh(track2Geo, brassSubtleMat);
    track2Mesh.position.z = 0.003;
    dynamicGroup.add(track2Mesh);

    // 4. Four corner Chinese brass filigree flourishes + 3D brass corner studs
    const ornSize = Math.min(minDim * (isCompact ? 0.11 : 0.125), innerTrackW * 0.24, innerTrackH * 0.24);
    const cx = innerTrackW / 2 - ornSize * 0.5 - trackGap * 0.12;
    const cy = innerTrackH / 2 - ornSize * 0.5 - trackGap * 0.12;

    const corners = [
      { x: -cx, y: cy, sx: 1, sy: 1 },
      { x: cx, y: cy, sx: -1, sy: 1 },
      { x: -cx, y: -cy, sx: 1, sy: -1 },
      { x: cx, y: -cy, sx: -1, sy: -1 },
    ];

    for (const c of corners) {
      const orn = new THREE.Mesh(cornerPlaneGeo, cornerMat);
      orn.scale.set(ornSize * c.sx, ornSize * c.sy, 1);
      orn.position.set(c.x, c.y, 0.005);
      dynamicGroup.add(orn);

      const stud = new THREE.Mesh(studGeo, brassMat);
      stud.scale.set(minDim * 0.14, minDim * 0.14, minDim * 0.05);
      stud.position.set(
        c.x - c.sx * ornSize * 0.34,
        c.y + c.sy * ornSize * 0.34,
        0.008
      );
      dynamicGroup.add(stud);
    }
  }

  let disposed = false;
  let rafId = 0;
  let lastW = 0;
  let lastH = 0;

  function syncSize() {
    if (disposed) return;
    const w = Math.max(1, container.clientWidth || window.innerWidth || 1024);
    const h = Math.max(1, container.clientHeight || window.innerHeight || 720);
    if (w !== lastW || h !== lastH) {
      lastW = w;
      lastH = h;
      rebuildTableTrim(w, h);
      renderer.render(scene, camera);
    }
  }

  syncSize();

  let resizeObserver = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(syncSize);
    resizeObserver.observe(container);
  }
  window.addEventListener('resize', syncSize);

  const reducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const startTime = performance.now();
  function animate(now) {
    if (disposed) return;
    rafId = requestAnimationFrame(animate);
    if (document.hidden) return;
    const t = (now - startTime) * 0.001;
    shimmerLight.position.x = Math.cos(t * 0.24) * (visW * 0.34);
    shimmerLight.position.y = Math.sin(t * 0.19) * (visH * 0.28);
    keySpot.intensity = 2.95 + Math.sin(t * 0.45) * 0.08;
    renderer.render(scene, camera);
  }

  if (reducedMotion) {
    renderer.render(scene, camera);
  } else {
    rafId = requestAnimationFrame(animate);
  }

  function onContextLost(e) {
    e.preventDefault();
    cancelAnimationFrame(rafId);
  }
  renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);

  return () => {
    disposed = true;
    cancelAnimationFrame(rafId);
    window.removeEventListener('resize', syncSize);
    if (resizeObserver) resizeObserver.disconnect();
    renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
    clearDynamicGroup();
    feltGeo.dispose();
    vignetteGeo.dispose();
    medallionGeo.dispose();
    cornerPlaneGeo.dispose();
    studGeo.dispose();
    feltMat.dispose();
    vignetteMat.dispose();
    woodMat.dispose();
    brassMat.dispose();
    brassSubtleMat.dispose();
    cornerMat.dispose();
    medallionMat.dispose();
    feltMap.dispose();
    feltBump.dispose();
    vignetteTex.dispose();
    woodTex.dispose();
    cornerTex.dispose();
    medallionTex.dispose();
    renderer.dispose();
    if (renderer.domElement.parentNode === container) {
      container.removeChild(renderer.domElement);
    }
  };
}

export function avatar(i) {
  const idx = ((Number(i) || 0) % 3 + 3) % 3;
  const clip = uid(`avc${idx}`);
  const bg = uid(`avbg${idx}`);
  const skin = uid(`avsk${idx}`);
  const hair = uid(`avhr${idx}`);
  const cloth = uid(`avcl${idx}`);
  const ring = uid(`avrn${idx}`);

  // 0: Human Male — Warm amber-cream backdrop, deep jade modern mandarin jacket, lively friendly expression
  if (idx === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="100%" height="100%">
      <defs>
        <clipPath id="${clip}"><circle cx="60" cy="60" r="56"/></clipPath>
        <radialGradient id="${bg}" cx="45%" cy="32%" r="72%">
          <stop offset="0%" stop-color="#fbf0d5"/>
          <stop offset="62%" stop-color="#ebd09e"/>
          <stop offset="100%" stop-color="#cfa664"/>
        </radialGradient>
        <linearGradient id="${skin}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fde3cc"/>
          <stop offset="100%" stop-color="#f1c29b"/>
        </linearGradient>
        <linearGradient id="${hair}" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#352a25"/>
          <stop offset="55%" stop-color="#1e1816"/>
          <stop offset="100%" stop-color="#2c221d"/>
        </linearGradient>
        <linearGradient id="${cloth}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#1a6a60"/>
          <stop offset="100%" stop-color="#0d3d38"/>
        </linearGradient>
        <linearGradient id="${ring}" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#f4dca2"/>
          <stop offset="50%" stop-color="#c69c4c"/>
          <stop offset="100%" stop-color="#ebd08c"/>
        </linearGradient>
      </defs>
      <g clip-path="url(#${clip})">
        <rect width="120" height="120" fill="url(#${bg})"/>
        <circle cx="60" cy="48" r="40" fill="#fff8e8" fill-opacity="0.34"/>
        <!-- Shoulders & modern Chinese-collar casual jacket -->
        <path d="M16 122 C18 96 34 86 60 86 C86 86 102 96 104 122 Z" fill="url(#${cloth})"/>
        <path d="M47 86 L60 105 L73 86 Z" fill="#fbf5e8"/>
        <path d="M44 86 C48 94 54 98 60 104 C66 98 72 94 76 86" fill="none" stroke="#d8b56c" stroke-width="2.2" stroke-linecap="round"/>
        <path d="M60 104 L60 122" stroke="#0a2d29" stroke-width="1.6"/>
        <circle cx="65" cy="108" r="1.8" fill="#e5c57e"/>
        <circle cx="65" cy="116" r="1.8" fill="#e5c57e"/>
        <!-- Neck & cast shadow -->
        <path d="M51 74 L51 90 C51 95 69 95 69 90 L69 74 Z" fill="#ebb890"/>
        <path d="M51 76 Q60 85 69 76 L69 83 Q60 90 51 83 Z" fill="#d89d73" opacity="0.65"/>
        <!-- Ears -->
        <ellipse cx="34.5" cy="57" rx="5.2" ry="7.2" fill="#f3c59e"/>
        <path d="M33.5 54 Q36 57 34 60" fill="none" stroke="#d2986e" stroke-width="1.4" stroke-linecap="round"/>
        <ellipse cx="85.5" cy="57" rx="5.2" ry="7.2" fill="#f3c59e"/>
        <path d="M86.5 54 Q84 57 86 60" fill="none" stroke="#d2986e" stroke-width="1.4" stroke-linecap="round"/>
        <!-- Face -->
        <path d="M36 48 C36 30 46 24 60 24 C74 24 84 30 84 48 C84 66 74 80 60 81 C46 80 36 66 36 48 Z" fill="url(#${skin})"/>
        <!-- Subtle warm cheek glow -->
        <ellipse cx="44.5" cy="61.5" rx="5.5" ry="3.2" fill="#ea8a74" opacity="0.25"/>
        <ellipse cx="75.5" cy="61.5" rx="5.5" ry="3.2" fill="#ea8a74" opacity="0.25"/>
        <!-- Expressive brows -->
        <path d="M43 45.5 Q49 42 55 44.5" fill="none" stroke="#241c19" stroke-width="2.7" stroke-linecap="round"/>
        <path d="M65 44.5 Q71 42 77 45.5" fill="none" stroke="#241c19" stroke-width="2.7" stroke-linecap="round"/>
        <!-- Eyes -->
        <ellipse cx="49" cy="53" rx="4.4" ry="4.7" fill="#ffffff"/>
        <circle cx="49.5" cy="53.3" r="3.1" fill="#231b17"/>
        <circle cx="50.8" cy="51.8" r="1.2" fill="#ffffff"/>
        <path d="M44 51.5 Q49 47.6 54 51.5" fill="none" stroke="#1e1714" stroke-width="1.9" stroke-linecap="round"/>
        <ellipse cx="71" cy="53" rx="4.4" ry="4.7" fill="#ffffff"/>
        <circle cx="70.5" cy="53.3" r="3.1" fill="#231b17"/>
        <circle cx="71.8" cy="51.8" r="1.2" fill="#ffffff"/>
        <path d="M66 51.5 Q71 47.6 76 51.5" fill="none" stroke="#1e1714" stroke-width="1.9" stroke-linecap="round"/>
        <!-- Nose & confident warm smile -->
        <path d="M60 54 L58.8 61.5 Q60 63 62 62" fill="none" stroke="#d59c72" stroke-width="1.6" stroke-linecap="round"/>
        <path d="M51.5 67.5 Q60 74.5 68.5 67.5" fill="#ffffff" stroke="#b95a4c" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M53.5 68.5 Q60 71.8 66.5 68.5" fill="none" stroke="#e4b7a8" stroke-width="0.8"/>
        <!-- Styled layered dark hair -->
        <path d="M33 53 C31 35 37 19 56 16 C73 14 89 23 88 45 C88 50 86.5 54 85 56 C84 44 80 35 72 32 C64 38 51 39 41 37 C37 42 36 48 35 55 Z" fill="url(#${hair})"/>
        <path d="M41 31 C49 24 66 23 77 32 C69 34 61 31 53 35 C47 37 42 35 41 31 Z" fill="url(#${hair})"/>
        <path d="M46 23 Q58 19 72 25" fill="none" stroke="#5a4942" stroke-width="2" stroke-linecap="round" opacity="0.55"/>
        <path d="M52 29 Q62 27 70 31" fill="none" stroke="#5a4942" stroke-width="1.4" stroke-linecap="round" opacity="0.45"/>
      </g>
      <circle cx="60" cy="60" r="56.5" fill="none" stroke="url(#${ring})" stroke-width="3"/>
    </svg>`;
  }

  // 1: Female Opponent — Soft rose-apricot backdrop, modern coral-red Chinese chic top, graceful bun + jade hairpin
  if (idx === 1) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="100%" height="100%">
      <defs>
        <clipPath id="${clip}"><circle cx="60" cy="60" r="56"/></clipPath>
        <radialGradient id="${bg}" cx="48%" cy="34%" r="72%">
          <stop offset="0%" stop-color="#fdf1ec"/>
          <stop offset="60%" stop-color="#f0cfc5"/>
          <stop offset="100%" stop-color="#d59d92"/>
        </radialGradient>
        <linearGradient id="${skin}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fff0e3"/>
          <stop offset="100%" stop-color="#f7d2ba"/>
        </linearGradient>
        <linearGradient id="${hair}" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#3c2627"/>
          <stop offset="55%" stop-color="#211517"/>
          <stop offset="100%" stop-color="#311f21"/>
        </linearGradient>
        <linearGradient id="${cloth}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#cc5256"/>
          <stop offset="100%" stop-color="#8f2d34"/>
        </linearGradient>
        <linearGradient id="${ring}" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#f6e0aa"/>
          <stop offset="50%" stop-color="#c99e52"/>
          <stop offset="100%" stop-color="#efd492"/>
        </linearGradient>
      </defs>
      <g clip-path="url(#${clip})">
        <rect width="120" height="120" fill="url(#${bg})"/>
        <circle cx="60" cy="50" r="42" fill="#fffaf6" fill-opacity="0.38"/>
        <!-- Hair back volume & chic low side bun + golden jade hairpin -->
        <circle cx="88" cy="40" r="14" fill="url(#${hair})"/>
        <line x1="74" y1="26" x2="102" y2="52" stroke="#e4c274" stroke-width="2.4" stroke-linecap="round"/>
        <circle cx="74" cy="26" r="4" fill="#2a8d7e" stroke="#f0d58e" stroke-width="1.3"/>
        <path d="M31 46 C26 68 27 89 35 104 L85 104 C93 89 94 68 89 46 Z" fill="url(#${hair})"/>
        <!-- Modern qipao-inspired coral blouse -->
        <path d="M22 122 C24 98 38 89 60 89 C82 89 96 98 98 122 Z" fill="url(#${cloth})"/>
        <path d="M49 87 C53 93 67 93 71 87 L73 95 C67 100 53 100 47 95 Z" fill="#b43d43" stroke="#f7ebd8" stroke-width="1.6"/>
        <path d="M60 97 C67 99 74 103 82 114" fill="none" stroke="#f6e6cc" stroke-width="1.8" stroke-linecap="round"/>
        <circle cx="69" cy="102" r="2" fill="#f3d68e"/>
        <circle cx="76" cy="108" r="2" fill="#f3d68e"/>
        <!-- Slender neck -->
        <path d="M53 75 L53 91 C53 95 67 95 67 91 L67 75 Z" fill="#f3c8ad"/>
        <path d="M53 77 Q60 85 67 77 L67 83 Q60 89 53 83 Z" fill="#dfa586" opacity="0.55"/>
        <!-- Ears & pearl drop earrings -->
        <ellipse cx="36.5" cy="58" rx="4.4" ry="6.2" fill="#f8d4bc"/>
        <circle cx="36" cy="66.5" r="2.6" fill="#fff8ee" stroke="#ddb96c" stroke-width="1"/>
        <ellipse cx="83.5" cy="58" rx="4.4" ry="6.2" fill="#f8d4bc"/>
        <circle cx="84" cy="66.5" r="2.6" fill="#fff8ee" stroke="#ddb96c" stroke-width="1"/>
        <!-- Soft oval face -->
        <path d="M38 49 C38 32 47 25 60 25 C73 25 82 32 82 49 C82 67 72 80 60 81 C48 80 38 67 38 49 Z" fill="url(#${skin})"/>
        <!-- Rosy cheeks -->
        <ellipse cx="45" cy="62" rx="6" ry="3.4" fill="#eb8284" opacity="0.34"/>
        <ellipse cx="75" cy="62" rx="6" ry="3.4" fill="#eb8284" opacity="0.34"/>
        <!-- Delicate arched brows -->
        <path d="M44 46.5 Q49.5 43.8 55 46" fill="none" stroke="#362223" stroke-width="1.8" stroke-linecap="round"/>
        <path d="M65 46 Q70.5 43.8 76 46.5" fill="none" stroke="#362223" stroke-width="1.8" stroke-linecap="round"/>
        <!-- Bright expressive almond eyes -->
        <ellipse cx="49.5" cy="54.2" rx="4.6" ry="4.9" fill="#ffffff"/>
        <circle cx="50" cy="54.5" r="3.4" fill="#2c1c1e"/>
        <circle cx="51.4" cy="52.8" r="1.35" fill="#ffffff"/>
        <circle cx="48.5" cy="56" r="0.7" fill="#ffffff"/>
        <path d="M43.8 52.8 Q49.5 48.2 55 53" fill="none" stroke="#1e1314" stroke-width="2.1" stroke-linecap="round"/>
        <path d="M43.5 52.5 L41.5 50.8" stroke="#1e1314" stroke-width="1.4" stroke-linecap="round"/>
        <ellipse cx="70.5" cy="54.2" rx="4.6" ry="4.9" fill="#ffffff"/>
        <circle cx="70" cy="54.5" r="3.4" fill="#2c1c1e"/>
        <circle cx="71.4" cy="52.8" r="1.35" fill="#ffffff"/>
        <circle cx="68.5" cy="56" r="0.7" fill="#ffffff"/>
        <path d="M65 53 Q70.5 48.2 76.2 52.8" fill="none" stroke="#1e1314" stroke-width="2.1" stroke-linecap="round"/>
        <path d="M76.5 52.5 L78.5 50.8" stroke="#1e1314" stroke-width="1.4" stroke-linecap="round"/>
        <!-- Delicate nose & warm coral smile -->
        <path d="M60 55.5 L59.4 61.5 Q60.2 62.5 61.4 61.8" fill="none" stroke="#dca587" stroke-width="1.3" stroke-linecap="round"/>
        <path d="M53.5 68.5 Q60 73.8 66.5 68.5 Q60 71 53.5 68.5 Z" fill="#d3585c"/>
        <path d="M53.5 68.5 Q60 73.2 66.5 68.5" fill="none" stroke="#b64247" stroke-width="1.4" stroke-linecap="round"/>
        <!-- Swept bangs & framing side strands -->
        <path d="M35 55 C33 34 42 18 60 18 C78 18 87 34 85 55 C83 43 79 34 70 30 C64 38 51 40 43 34 C39 40 37 47 35 55 Z" fill="url(#${hair})"/>
        <path d="M46 28 C53 34 61 36 69 30 C63 38 54 41 47 36 Z" fill="url(#${hair})"/>
        <path d="M36 53 C34 64 35 76 41 84 C39 74 39 64 40 55 Z" fill="url(#${hair})"/>
        <path d="M84 53 C86 64 85 76 79 84 C81 74 81 64 80 55 Z" fill="url(#${hair})"/>
        <path d="M46 25 Q59 20 73 26" fill="none" stroke="#6d484b" stroke-width="2" stroke-linecap="round" opacity="0.55"/>
      </g>
      <circle cx="60" cy="60" r="56.5" fill="none" stroke="url(#${ring})" stroke-width="3"/>
    </svg>`;
  }

  // 2: Male Opponent — Cool slate-mist backdrop, refined midnight navy blazer, gold-rimmed glasses, composed smirk
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="100%" height="100%">
    <defs>
      <clipPath id="${clip}"><circle cx="60" cy="60" r="56"/></clipPath>
      <radialGradient id="${bg}" cx="52%" cy="32%" r="72%">
        <stop offset="0%" stop-color="#e3eef3"/>
        <stop offset="62%" stop-color="#b4cad8"/>
        <stop offset="100%" stop-color="#7c98ad"/>
      </radialGradient>
      <linearGradient id="${skin}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#f9dfc8"/>
        <stop offset="100%" stop-color="#e9bc96"/>
      </linearGradient>
      <linearGradient id="${hair}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#2c3543"/>
        <stop offset="55%" stop-color="#171d27"/>
        <stop offset="100%" stop-color="#232c3a"/>
      </linearGradient>
      <linearGradient id="${cloth}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#243a59"/>
        <stop offset="100%" stop-color="#132136"/>
      </linearGradient>
      <linearGradient id="${ring}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#f2da9e"/>
        <stop offset="50%" stop-color="#bfa05a"/>
        <stop offset="100%" stop-color="#e7cd8a"/>
      </linearGradient>
    </defs>
    <g clip-path="url(#${clip})">
      <rect width="120" height="120" fill="url(#${bg})"/>
      <circle cx="60" cy="48" r="40" fill="#f5fbff" fill-opacity="0.32"/>
      <!-- Structured navy blazer + crisp white shirt + burgundy tie -->
      <path d="M14 122 C17 95 34 86 60 86 C86 86 103 95 106 122 Z" fill="url(#${cloth})"/>
      <path d="M47 86 L60 116 L73 86 Z" fill="#faf7f0"/>
      <path d="M56 91 L64 91 L62 115 L60 120 L58 115 Z" fill="#8b2e35"/>
      <path d="M47 86 L55 105 L43 102 L40 90 Z" fill="#1a2c46"/>
      <path d="M73 86 L65 105 L77 102 L80 90 Z" fill="#1a2c46"/>
      <circle cx="77" cy="107" r="2.2" fill="#dfbe72"/>
      <!-- Neck -->
      <path d="M51 74 L51 90 C51 95 69 95 69 90 L69 74 Z" fill="#e5b38c"/>
      <path d="M51 76 Q60 84 69 76 L69 83 Q60 89 51 83 Z" fill="#ce956d" opacity="0.6"/>
      <!-- Ears -->
      <ellipse cx="35.5" cy="57" rx="4.8" ry="6.8" fill="#ecc09a"/>
      <ellipse cx="84.5" cy="57" rx="4.8" ry="6.8" fill="#ecc09a"/>
      <!-- Angular dignified face -->
      <path d="M37 47 C37 30 46 24 60 24 C74 24 83 30 83 47 C83 64 74 79 60 81 C46 79 37 64 37 47 Z" fill="url(#${skin})"/>
      <!-- Sharp composed brows -->
      <path d="M43 45.5 L55 46.8" fill="none" stroke="#1c222d" stroke-width="2.5" stroke-linecap="round"/>
      <path d="M65 46.8 L77 45.2" fill="none" stroke="#1c222d" stroke-width="2.5" stroke-linecap="round"/>
      <!-- Calm focused eyes -->
      <ellipse cx="49" cy="53.5" rx="4.1" ry="3.8" fill="#ffffff"/>
      <circle cx="49.6" cy="53.7" r="2.7" fill="#1d2430"/>
      <circle cx="50.7" cy="52.6" r="1" fill="#ffffff"/>
      <path d="M44 52 Q49 49.4 54 52" fill="none" stroke="#181e27" stroke-width="1.8" stroke-linecap="round"/>
      <ellipse cx="71" cy="53.5" rx="4.1" ry="3.8" fill="#ffffff"/>
      <circle cx="70.4" cy="53.7" r="2.7" fill="#1d2430"/>
      <circle cx="71.5" cy="52.6" r="1" fill="#ffffff"/>
      <path d="M66 52 Q71 49.4 76 52" fill="none" stroke="#181e27" stroke-width="1.8" stroke-linecap="round"/>
      <!-- Thin gold-rimmed glasses -->
      <rect x="41.5" y="48.5" width="15" height="10.5" rx="3.2" fill="#e9f4fa" fill-opacity="0.18" stroke="#cca656" stroke-width="1.5"/>
      <rect x="63.5" y="48.5" width="15" height="10.5" rx="3.2" fill="#e9f4fa" fill-opacity="0.18" stroke="#cca656" stroke-width="1.5"/>
      <path d="M56.5 53 Q60 51.2 63.5 53" fill="none" stroke="#cca656" stroke-width="1.5"/>
      <line x1="36.5" y1="52.5" x2="41.5" y2="52.8" stroke="#cca656" stroke-width="1.3"/>
      <line x1="78.5" y1="52.8" x2="83.5" y2="52.5" stroke="#cca656" stroke-width="1.3"/>
      <!-- Nose & poised knowing smirk -->
      <path d="M60 54 L59.2 62.2 Q60.4 63.2 62 62.2" fill="none" stroke="#cc956d" stroke-width="1.5" stroke-linecap="round"/>
      <path d="M53 69.2 Q61 72.5 68 67.6" fill="none" stroke="#9e5347" stroke-width="1.9" stroke-linecap="round"/>
      <!-- Sleek swept-back hair with subtle silver-slate temple highlight -->
      <path d="M35 52 C33 34 40 18 59 17 C76 16 88 26 86 50 L84 53 C83 41 79 33 70 30 C61 28 50 30 43 34 C38 38 37 45 36 53 Z" fill="url(#${hair})"/>
      <path d="M44 26 Q58 20 75 26" fill="none" stroke="#5c6c82" stroke-width="2" stroke-linecap="round" opacity="0.6"/>
      <path d="M49 30 Q62 26 73 30" fill="none" stroke="#5c6c82" stroke-width="1.3" stroke-linecap="round" opacity="0.45"/>
    </g>
    <circle cx="60" cy="60" r="56.5" fill="none" stroke="url(#${ring})" stroke-width="3"/>
  </svg>`;
}

const RANK_LABELS = {
  3: '3',
  4: '4',
  5: '5',
  6: '6',
  7: '7',
  8: '8',
  9: '9',
  10: '10',
  11: 'J',
  12: 'Q',
  13: 'K',
  14: 'A',
  15: '2',
};

function suitPath(suit) {
  // Normalized around center (0, 0), spanning roughly [-10, 10] in both axes
  switch (suit) {
    case '♠':
      return 'M0 -10 C2.6 -6.2 9.4 -1.4 9.4 3.4 C9.4 6.8 6.6 8.6 3.9 8.6 C2.3 8.6 1.2 7.8 0.7 6.8 C0.9 8.4 1.8 9.6 3.4 10.4 L-3.4 10.4 C-1.8 9.6 -0.9 8.4 -0.7 6.8 C-1.2 7.8 -2.3 8.6 -3.9 8.6 C-6.6 8.6 -9.4 6.8 -9.4 3.4 C-9.4 -1.4 -2.6 -6.2 0 -10 Z';
    case '♥':
      return 'M0 9.6 C-1.6 7.8 -9.4 2.2 -9.4 -3.2 C-9.4 -6.9 -6.6 -9.4 -3.5 -9.4 C-1.5 -9.4 -0.4 -8.2 0 -6.9 C0.4 -8.2 1.5 -9.4 3.5 -9.4 C6.6 -9.4 9.4 -6.9 9.4 -3.2 C9.4 2.2 1.6 7.8 0 9.6 Z';
    case '♦':
      return 'M0 -10.2 C2.4 -5.8 5.2 -2.6 8.8 0 C5.2 2.6 2.4 5.8 0 10.2 C-2.4 5.8 -5.2 2.6 -8.8 0 C-5.2 -2.6 -2.4 -5.8 0 -10.2 Z';
    case '♣':
    default:
      return 'M0 -9.8 C2.7 -9.8 4.8 -7.7 4.8 -5 C4.8 -3.6 4.2 -2.4 3.3 -1.6 C4.1 -2 5 -2.2 5.9 -2.2 C8.4 -2.2 10.2 -0.2 10.2 2.3 C10.2 4.9 8.2 6.8 5.6 6.8 C3.6 6.8 1.9 5.6 1.1 3.9 C1.2 6.6 2 8.7 3.8 10.2 L-3.8 10.2 C-2 8.7 -1.2 6.6 -1.1 3.9 C-1.9 5.6 -3.6 6.8 -5.6 6.8 C-8.2 6.8 -10.2 4.9 -10.2 2.3 C-10.2 -0.2 -8.4 -2.2 -5.9 -2.2 C-5 -2.2 -4.1 -2 -3.3 -1.6 C-4.2 -2.4 -4.8 -3.6 -4.8 -5 C-4.8 -7.7 -2.7 -9.8 0 -9.8 Z';
  }
}

function renderPip(suit, x, y, scale, color, invert = false) {
  const rot = invert ? ' rotate(180)' : '';
  return `<path d="${suitPath(suit)}" fill="${color}" transform="translate(${x},${y})${rot} scale(${scale})"/>`;
}

function renderStandardPips(r, suit, color) {
  const XL = 37;
  const XM = 50;
  const XR = 63;
  const S = 0.68;

  if (r === 14) {
    // Ace: refined oversized centerpiece emblem
    if (suit === '♠') {
      return `<g transform="translate(50,70)">
        <circle r="21" fill="none" stroke="#d5b36a" stroke-width="0.9" stroke-opacity="0.7"/>
        <circle r="18.2" fill="none" stroke="#d5b36a" stroke-width="0.55" stroke-dasharray="2 2.5" stroke-opacity="0.75"/>
        <path d="${suitPath('♠')}" fill="${color}" transform="scale(1.62)"/>
        <path d="M0 -9.5 C1.5 -5 4.2 -1.8 4.2 1.8 C4.2 4 2.5 5 0 4 C-2.5 5 -4.2 4 -4.2 1.8 C-4.2 -1.8 -1.5 -5 0 -9.5 Z" fill="none" stroke="#e4c57e" stroke-width="0.95"/>
        <circle cx="0" cy="-0.6" r="1.8" fill="#e4c57e"/>
      </g>`;
    }
    return `<g transform="translate(50,70)">
      <circle r="19.5" fill="none" stroke="#d5b36a" stroke-width="0.7" stroke-opacity="0.55"/>
      <path d="${suitPath(suit)}" fill="${color}" transform="scale(1.68)"/>
      <path d="${suitPath(suit)}" fill="#ffffff" fill-opacity="0.14" transform="translate(-1,-1.5) scale(0.95)"/>
    </g>`;
  }

  if (r === 15) {
    // 2 (highest rank in Paodekuai): bold twin vertical pips with subtle golden hairline center divider
    return (
      `<line x1="42" y1="70" x2="58" y2="70" stroke="#d6b46c" stroke-width="0.8" stroke-opacity="0.55"/>` +
      `<circle cx="50" cy="70" r="1.5" fill="#d6b46c" fill-opacity="0.7"/>` +
      renderPip(suit, XM, 34, 0.92, color, false) +
      renderPip(suit, XM, 106, 0.92, color, true)
    );
  }

  const layouts = {
    3: [
      [XM, 28, false],
      [XM, 70, false],
      [XM, 112, true],
    ],
    4: [
      [XL, 29, false],
      [XR, 29, false],
      [XL, 111, true],
      [XR, 111, true],
    ],
    5: [
      [XL, 29, false],
      [XR, 29, false],
      [XM, 70, false],
      [XL, 111, true],
      [XR, 111, true],
    ],
    6: [
      [XL, 28, false],
      [XR, 28, false],
      [XL, 70, false],
      [XR, 70, false],
      [XL, 112, true],
      [XR, 112, true],
    ],
    7: [
      [XL, 28, false],
      [XR, 28, false],
      [XM, 49, false],
      [XL, 70, false],
      [XR, 70, false],
      [XL, 112, true],
      [XR, 112, true],
    ],
    8: [
      [XL, 28, false],
      [XR, 28, false],
      [XM, 49, false],
      [XL, 70, false],
      [XR, 70, false],
      [XM, 91, true],
      [XL, 112, true],
      [XR, 112, true],
    ],
    9: [
      [XL, 26, false],
      [XR, 26, false],
      [XL, 55, false],
      [XR, 55, false],
      [XM, 70, false],
      [XL, 85, true],
      [XR, 85, true],
      [XL, 114, true],
      [XR, 114, true],
    ],
    10: [
      [XL, 25, false],
      [XR, 25, false],
      [XM, 40, false],
      [XL, 55, false],
      [XR, 55, false],
      [XL, 85, true],
      [XR, 85, true],
      [XM, 100, true],
      [XL, 115, true],
      [XR, 115, true],
    ],
  };

  const pts = layouts[r] || layouts[3];
  const pipScale = r >= 9 ? 0.6 : S;
  return pts.map(([x, y, inv]) => renderPip(suit, x, y, pipScale, color, inv)).join('');
}

function renderCourtHalf(r, suit, primary, secondary, gold) {
  const skin = '#f8dec4';
  const skinShade = '#e3b590';
  const hairDark = r === 12 ? '#5c3924' : '#352720';
  const suitMini = renderPip(suit, 35.5, 22, 0.34, primary, false);

  if (r === 11) {
    // Jack: feathered royal cap, clean youthful noble face, brocade tunic, golden halberd
    return `<g>
      ${suitMini}
      <!-- Tunic & cape -->
      <path d="M30 70 L30 56 C35 50 43 48 50 48 C57 48 65 50 70 56 L70 70 Z" fill="${primary}"/>
      <path d="M40 50 L50 69 L60 50 Z" fill="${secondary}"/>
      <path d="M44 49 L50 61 L56 49 Z" fill="#fbf5e8"/>
      <path d="M35 55 L46 70 M65 55 L54 70" stroke="${gold}" stroke-width="1.3"/>
      <circle cx="50" cy="64" r="1.8" fill="${gold}"/>
      <!-- Hair & noble face -->
      <path d="M41 37 C40 44 41 48 44 50 L56 50 C59 48 60 44 59 37 Z" fill="${hairDark}"/>
      <ellipse cx="50" cy="40.5" rx="7.6" ry="8.8" fill="${skin}"/>
      <path d="M45.5 39.2 L48.3 39.2 M51.7 39.2 L54.5 39.2" stroke="#241c18" stroke-width="1.2" stroke-linecap="round"/>
      <circle cx="47" cy="41.2" r="1" fill="#1e1714"/>
      <circle cx="53" cy="41.2" r="1" fill="#1e1714"/>
      <path d="M50 41 L49.5 43.8 L50.8 44" fill="none" stroke="${skinShade}" stroke-width="0.9"/>
      <path d="M47.8 46 Q50 47.4 52.2 46" fill="none" stroke="#b6544a" stroke-width="1" stroke-linecap="round"/>
      <!-- Feathered velvet cap -->
      <path d="M39 34 C40 26 48 23 58 25 C61 26 62 30 60 34 Z" fill="${secondary}"/>
      <path d="M39 34 Q50 30.5 61 34" fill="none" stroke="${gold}" stroke-width="1.9" stroke-linecap="round"/>
      <path d="M55 24 C60 19 66 18 68 22 C64 23 60 25 57 27 Z" fill="${gold}"/>
      <!-- Ceremonial halberd on right -->
      <line x1="65" y1="22" x2="65" y2="70" stroke="${gold}" stroke-width="1.6"/>
      <path d="M65 21 L68 27 L65 31 L62 27 Z" fill="${gold}"/>
      <path d="M65 26 C61 26 59 29 61 33 L65 31 Z" fill="#dfe4ea" stroke="${gold}" stroke-width="0.6"/>
    </g>`;
  }

  if (r === 12) {
    // Queen: jeweled gold tiara, wavy chestnut curls, royal bodice, blooming rose
    return `<g>
      ${suitMini}
      <!-- Royal gown & lace collar -->
      <path d="M30 70 L30 57 C36 50 43 48 50 48 C57 48 64 50 70 57 L70 70 Z" fill="${primary}"/>
      <path d="M41 51 Q50 61 59 51 L56 70 L44 70 Z" fill="${secondary}"/>
      <path d="M41 51 Q50 58 59 51" fill="none" stroke="#fbf6ec" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M44 56 L50 65 L56 56" fill="none" stroke="${gold}" stroke-width="1.2"/>
      <circle cx="50" cy="59" r="1.8" fill="${gold}"/>
      <!-- Flowing coiffed hair -->
      <path d="M39 36 C37 44 37 51 42 54 L58 54 C63 51 63 44 61 36 C60 28 40 28 39 36 Z" fill="${hairDark}"/>
      <!-- Graceful face -->
      <ellipse cx="50" cy="40.8" rx="7.2" ry="8.5" fill="${skin}"/>
      <ellipse cx="45.6" cy="43.8" rx="1.6" ry="0.9" fill="#e78484" opacity="0.45"/>
      <ellipse cx="54.4" cy="43.8" rx="1.6" ry="0.9" fill="#e78484" opacity="0.45"/>
      <path d="M45.5 39.2 Q47.2 38.2 48.6 39.2 M51.4 39.2 Q52.8 38.2 54.5 39.2" fill="none" stroke="#3c261d" stroke-width="0.95" stroke-linecap="round"/>
      <circle cx="47.1" cy="41.2" r="1.05" fill="#231614"/>
      <circle cx="52.9" cy="41.2" r="1.05" fill="#231614"/>
      <path d="M48 46 Q50 47.6 52 46" fill="none" stroke="#c74b52" stroke-width="1.15" stroke-linecap="round"/>
      <!-- Jeweled gold crown -->
      <path d="M41 33 L43 24 L47 28.5 L50 21.5 L53 28.5 L57 24 L59 33 Z" fill="${gold}" stroke="#9d7732" stroke-width="0.6" stroke-linejoin="round"/>
      <circle cx="50" cy="29.8" r="1.3" fill="${primary}"/>
      <!-- Rose stem & blossom -->
      <path d="M64 70 L64 46" stroke="#2d7052" stroke-width="1.4"/>
      <circle cx="64" cy="43.5" r="3.6" fill="#c9363c"/>
      <circle cx="64" cy="43.5" r="1.8" fill="#f19598"/>
      <path d="M64 53 Q60 50 61 47" fill="none" stroke="#2d7052" stroke-width="1.2"/>
    </g>`;
  }

  // King (r === 13): grand jeweled crown, bearded dignified ruler, ermine mantle, upright ceremonial sword
  return `<g>
    ${suitMini}
    <!-- Royal mantle & gold sash -->
    <path d="M30 70 L30 55 C35 49 43 48 50 48 C57 48 65 49 70 55 L70 70 Z" fill="${primary}"/>
    <path d="M34 52 L50 70 L66 52 L59 50 L50 62 L41 50 Z" fill="${secondary}"/>
    <path d="M37 51 L50 67 L63 51" fill="none" stroke="${gold}" stroke-width="1.7"/>
    <path d="M31 61 L39 61 M61 61 L69 61" stroke="#faf5eb" stroke-width="2.4" stroke-dasharray="2 2"/>
    <!-- Hair & regal bearded face -->
    <path d="M39 36 C38 44 40 50 44 52 L56 52 C60 50 62 44 61 36 Z" fill="#4b3a2e"/>
    <ellipse cx="50" cy="40.5" rx="7.6" ry="8.6" fill="${skin}"/>
    <path d="M42.8 43.2 C43 49 46.5 52 50 52 C53.5 52 57 49 57.2 43.2 C55 46 52.5 46.2 50 45.2 C47.5 46.2 45 46 42.8 43.2 Z" fill="#4b3a2e"/>
    <path d="M46.5 45.2 Q50 43.6 53.5 45.2" fill="none" stroke="#36281f" stroke-width="1.3" stroke-linecap="round"/>
    <path d="M45 38.6 L48.6 39.2 M51.4 39.2 L55 38.6" stroke="#261d17" stroke-width="1.3" stroke-linecap="round"/>
    <circle cx="47" cy="40.8" r="1.05" fill="#1e1714"/>
    <circle cx="53" cy="40.8" r="1.05" fill="#1e1714"/>
    <!-- Majestic crown -->
    <path d="M40 33 L41.5 23 L46.5 27.5 L50 20.5 L53.5 27.5 L58.5 23 L60 33 Z" fill="${gold}" stroke="#9b752f" stroke-width="0.65" stroke-linejoin="round"/>
    <rect x="40" y="31.5" width="20" height="2.6" rx="0.8" fill="${primary}"/>
    <circle cx="50" cy="28.2" r="1.4" fill="${secondary}"/>
    <!-- Upright ceremonial sword -->
    <path d="M64.5 22 L66.3 27 L65.8 54 L63.2 54 L62.7 27 Z" fill="#d8e0e8" stroke="#8b96a3" stroke-width="0.5"/>
    <line x1="60.5" y1="54.5" x2="68.5" y2="54.5" stroke="${gold}" stroke-width="2.2" stroke-linecap="round"/>
    <line x1="64.5" y1="54.5" x2="64.5" y2="63" stroke="${gold}" stroke-width="1.8"/>
    <circle cx="64.5" cy="64" r="1.8" fill="${gold}"/>
  </g>`;
}

function renderCourtArt(r, suit, color) {
  const clipTop = uid('ct_t');
  const clipBot = uid('ct_b');
  const isRed = suit === '♥' || suit === '♦';
  const primary = isRed ? '#b7282d' : '#1b314f';
  const secondary = isRed ? '#1d3556' : '#a8292f';
  const gold = '#d8ae58';
  const half = renderCourtHalf(r, suit, primary, secondary, gold);

  return `<g>
    <defs>
      <clipPath id="${clipTop}"><rect x="30" y="16" width="40" height="54"/></clipPath>
      <clipPath id="${clipBot}"><rect x="30" y="70" width="40" height="54"/></clipPath>
    </defs>
    <rect x="29.5" y="15.5" width="41" height="109" rx="2.5" fill="#fbf6ec" stroke="${gold}" stroke-width="1.15"/>
    <rect x="31.2" y="17.2" width="37.6" height="105.6" rx="1.6" fill="none" stroke="${color}" stroke-opacity="0.22" stroke-width="0.6"/>
    <g clip-path="url(#${clipTop})">${half}</g>
    <g clip-path="url(#${clipBot})"><g transform="rotate(180 50 70)">${half}</g></g>
    <line x1="30" y1="70" x2="70" y2="70" stroke="${gold}" stroke-width="1" stroke-opacity="0.75"/>
    <circle cx="50" cy="70" r="2.2" fill="#fbf6ec" stroke="${gold}" stroke-width="0.9"/>
  </g>`;
}

export function cardFace(card) {
  const r = Number(card && card.r) || 3;
  const suit = (card && card.s) || '♠';
  const label = RANK_LABELS[r] || String(r);
  const isRed = suit === '♥' || suit === '♦';
  const ink = isRed ? '#c2272c' : '#182128';
  const paperGrad = uid('cf_p');
  const isTen = label === '10';

  const fontStack =
    '"DIN Alternate","Bahnschrift","SF Pro Display","Segoe UI","Arial",sans-serif';

  // Top-left index stays strictly inside x = 4..28 (left 30% of card width) for 35% overlap legibility
  const rankEl = isTen
    ? `<text x="16" y="27.5" text-anchor="middle" fill="${ink}" font-family='${fontStack}' font-size="22.5" font-weight="800" letter-spacing="-1.6" textLength="22.5" lengthAdjust="spacingAndGlyphs">10</text>`
    : `<text x="16" y="28" text-anchor="middle" fill="${ink}" font-family='${fontStack}' font-size="24.5" font-weight="800">${label}</text>`;

  const cornerSuit = renderPip(suit, 16, 40.5, 0.72, ink, false);
  const indexGroup = `${rankEl}${cornerSuit}`;

  const centerArt =
    r >= 11 && r <= 13 ? renderCourtArt(r, suit, ink) : renderStandardPips(r, suit, ink);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 140" width="100%" height="100%">
    <defs>
      <linearGradient id="${paperGrad}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#ffffff"/>
        <stop offset="68%" stop-color="#fdfbf7"/>
        <stop offset="100%" stop-color="#f5efe3"/>
      </linearGradient>
    </defs>
    <rect x="0.75" y="0.75" width="98.5" height="138.5" rx="7" ry="7" fill="url(#${paperGrad})" stroke="#d6cebe" stroke-width="1.35"/>
    <rect x="2.2" y="2.2" width="95.6" height="135.6" rx="5.6" ry="5.6" fill="none" stroke="#ffffff" stroke-opacity="0.75" stroke-width="0.7"/>
    <g>${indexGroup}</g>
    <g transform="rotate(180 50 70)">${indexGroup}</g>
    ${centerArt}
  </svg>`;
}

export function cardBack() {
  const navy = uid('cb_nv');
  const gold = uid('cb_gd');
  const pat = uid('cb_pt');
  const paper = uid('cb_pp');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 140" width="100%" height="100%">
    <defs>
      <linearGradient id="${paper}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#fcf9f2"/>
        <stop offset="100%" stop-color="#efe7d8"/>
      </linearGradient>
      <radialGradient id="${navy}" cx="50%" cy="46%" r="65%">
        <stop offset="0%" stop-color="#1d3c66"/>
        <stop offset="60%" stop-color="#112645"/>
        <stop offset="100%" stop-color="#09162b"/>
      </radialGradient>
      <linearGradient id="${gold}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#f2db9e"/>
        <stop offset="50%" stop-color="#c9a152"/>
        <stop offset="100%" stop-color="#ebd18d"/>
      </linearGradient>
      <pattern id="${pat}" width="10" height="10" patternUnits="userSpaceOnUse">
        <path d="M5 0 L10 5 L5 10 L0 5 Z" fill="none" stroke="#e4c57b" stroke-opacity="0.22" stroke-width="0.65"/>
        <circle cx="5" cy="5" r="0.85" fill="#e4c57b" fill-opacity="0.28"/>
      </pattern>
    </defs>
    <rect x="0.75" y="0.75" width="98.5" height="138.5" rx="7" ry="7" fill="url(#${paper})" stroke="#d4cbb8" stroke-width="1.35"/>
    <rect x="5.2" y="5.2" width="89.6" height="129.6" rx="4.5" ry="4.5" fill="url(#${navy})"/>
    <rect x="7.5" y="7.5" width="85" height="125" rx="3.4" ry="3.4" fill="url(#${pat})"/>
    <!-- Double gold filigree frame -->
    <rect x="8.2" y="8.2" width="83.6" height="123.6" rx="3.2" ry="3.2" fill="none" stroke="url(#${gold})" stroke-width="1.15"/>
    <rect x="11.2" y="11.2" width="77.6" height="117.6" rx="2.2" ry="2.2" fill="none" stroke="url(#${gold})" stroke-opacity="0.65" stroke-width="0.65"/>
    <!-- Four corner Chinese fret flourishes -->
    <g stroke="url(#${gold})" fill="none" stroke-width="1" stroke-linecap="round">
      <path d="M14 25 L14 14 L25 14 M17.5 22 L17.5 17.5 L22 17.5"/>
      <path d="M86 25 L86 14 L75 14 M82.5 22 L82.5 17.5 L78 17.5"/>
      <path d="M14 115 L14 126 L25 126 M17.5 118 L17.5 122.5 L22 122.5"/>
      <path d="M86 115 L86 126 L75 126 M82.5 118 L82.5 122.5 L78 122.5"/>
    </g>
    <!-- Vertical ornamental diamond lattice accents -->
    <g stroke="url(#${gold})" fill="none" stroke-opacity="0.72" stroke-width="0.85">
      <path d="M50 18 L57 28 L50 38 L43 28 Z"/>
      <path d="M50 102 L57 112 L50 122 L43 112 Z"/>
      <circle cx="50" cy="28" r="1.8" fill="url(#${gold})"/>
      <circle cx="50" cy="112" r="1.8" fill="url(#${gold})"/>
    </g>
    <!-- Central symmetrical lotus-compass medallion -->
    <g transform="translate(50,70)">
      <ellipse rx="23" ry="31" fill="#0d1f3a" fill-opacity="0.88" stroke="url(#${gold})" stroke-width="1.1"/>
      <ellipse rx="19.5" ry="27.2" fill="none" stroke="url(#${gold})" stroke-opacity="0.65" stroke-width="0.65" stroke-dasharray="2 2"/>
      <path d="M0 -22 L14 0 L0 22 L-14 0 Z" fill="none" stroke="url(#${gold})" stroke-width="1"/>
      <path d="M0 -15 L9 0 L0 15 L-9 0 Z" fill="url(#${gold})" fill-opacity="0.2" stroke="url(#${gold})" stroke-width="0.8"/>
      <path d="M0 -10 Q3 -3 10 0 Q3 3 0 10 Q-3 3 -10 0 Q-3 -3 0 -10 Z" fill="url(#${gold})"/>
      <circle r="2.6" fill="#102544" stroke="#f4dea3" stroke-width="0.8"/>
    </g>
  </svg>`;
}
