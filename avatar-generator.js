// 虚拟人物头像选择器：从 4x4 科幻写实人物精灵图（16 格无缝拼贴）原生分辨率裁切并输出 WebP Data URL
const cinemaSheetUrl = new URL('./avatars/cinema.png', import.meta.url).href;

const GRID_COLS = 4;
const GRID_ROWS = 4;
const TOTAL_AVATARS = GRID_COLS * GRID_ROWS;
const EDGE_INSET_RATIO = 0.03;
const DEFAULT_BATCH_SIZE = 4;

let sheetPromise = null;
const cropCache = new Map();
let shuffleDeck = [];
let lastBatchIndices = [];

function shuffleArray(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function loadSpriteSheet() {
  if (sheetPromise) return sheetPromise;
  sheetPromise = new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (w < GRID_COLS || h < GRID_ROWS) {
        sheetPromise = null;
        reject(new Error('虚拟人物图集尺寸异常'));
        return;
      }
      resolve(img);
    };
    img.onerror = () => {
      sheetPromise = null;
      reject(new Error('虚拟人物图集加载失败，请确认 avatars/cinema.png 已就绪'));
    };
    img.src = cinemaSheetUrl;
  });
  return sheetPromise;
}

function cropAvatarCell(img, index) {
  if (cropCache.has(index)) {
    return cropCache.get(index);
  }

  const imgW = img.naturalWidth || img.width;
  const imgH = img.naturalHeight || img.height;
  const cellW = imgW / GRID_COLS;
  const cellH = imgH / GRID_ROWS;
  const col = index % GRID_COLS;
  const row = Math.floor(index / GRID_COLS);

  const insetX = cellW * EDGE_INSET_RATIO;
  const insetY = cellH * EDGE_INSET_RATIO;
  const sx = col * cellW + insetX;
  const sy = row * cellH + insetY;
  const sw = Math.max(1, cellW - insetX * 2);
  const sh = Math.max(1, cellH - insetY * 2);

  const outSize = Math.max(1, Math.round(Math.min(cellW, cellH)));
  const canvas = document.createElement('canvas');
  canvas.width = outSize;
  canvas.height = outSize;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('浏览器不支持画布渲染');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outSize, outSize);

  const webp = canvas.toDataURL('image/webp', 0.9);
  const dataUrl = webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
  cropCache.set(index, dataUrl);
  return dataUrl;
}

function refillShuffleDeck(avoidIndices, batchSize) {
  const avoidSet = new Set(avoidIndices);
  const fresh = [];
  const recent = [];

  for (let i = 0; i < TOTAL_AVATARS; i++) {
    if (avoidSet.has(i)) {
      recent.push(i);
    } else {
      fresh.push(i);
    }
  }

  const shuffledFresh = shuffleArray(fresh);
  const shuffledRecent = shuffleArray(recent);

  if (shuffledFresh.length >= batchSize) {
    const firstBatch = shuffledFresh.slice(0, batchSize);
    const remainder = shuffleArray([...shuffledFresh.slice(batchSize), ...shuffledRecent]);
    shuffleDeck = [...firstBatch, ...remainder];
    return;
  }

  shuffleDeck = [...shuffledFresh, ...shuffledRecent];
}

export function drawNextIndices(count = DEFAULT_BATCH_SIZE) {
  const batchSize = Math.max(1, Math.min(TOTAL_AVATARS, Math.floor(count) || DEFAULT_BATCH_SIZE));
  const picked = [];

  while (picked.length < batchSize) {
    if (shuffleDeck.length === 0) {
      const avoid = picked.length > 0 ? [...lastBatchIndices, ...picked] : lastBatchIndices;
      refillShuffleDeck(avoid, batchSize - picked.length);
    }
    const nextIdx = shuffleDeck.shift();
    if (nextIdx === undefined) break;
    if (!picked.includes(nextIdx)) {
      picked.push(nextIdx);
    }
  }

  lastBatchIndices = [...picked];
  return picked;
}

export function resetVirtualAvatarDeck() {
  shuffleDeck = [];
  lastBatchIndices = [];
}

export async function drawVirtualAvatarBatch(count = DEFAULT_BATCH_SIZE) {
  const img = await loadSpriteSheet();
  const indices = drawNextIndices(count);
  return indices.map((index) => ({
    id: `cinema-${index}`,
    index,
    dataUrl: cropAvatarCell(img, index),
  }));
}
