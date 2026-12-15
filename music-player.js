export const DEFAULT_TRACK_ID = 'coffee-house';
export const SHUFFLE_TRACK_ID = 'shuffle';
const MAX_BUFFER_CACHE_ENTRIES = 2;

export const DEFAULT_TRACK_META = Object.freeze({
  id: DEFAULT_TRACK_ID,
  title: 'Coffee House Bump',
  artist: 'OatCog',
  trimLoopPadding: true,
});

function extractTrackIdFromPath(path) {
  const match = String(path || '').match(/([^/\\]+)\.mp3$/i);
  return match ? match[1] : '';
}

function formatFallbackTitle(id) {
  return String(id || '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function buildTrackCatalog({ defaultUrl = '', bgmUrls = {}, library = {} } = {}) {
  const tracks = [
    {
      ...DEFAULT_TRACK_META,
      url: defaultUrl,
    },
  ];

  const urlById = new Map();
  if (bgmUrls && typeof bgmUrls === 'object') {
    for (const [assetPath, assetUrl] of Object.entries(bgmUrls)) {
      const id = extractTrackIdFromPath(assetPath);
      if (id && assetUrl) {
        urlById.set(id, assetUrl);
      }
    }
  }

  const added = new Set([DEFAULT_TRACK_ID]);

  if (library && typeof library === 'object') {
    for (const [id, meta] of Object.entries(library)) {
      if (!id || added.has(id)) continue;
      const url = urlById.get(id);
      if (!url) continue;
      tracks.push({
        id,
        title: typeof meta?.title === 'string' && meta.title.trim() ? meta.title.trim() : formatFallbackTitle(id),
        artist: typeof meta?.artist === 'string' && meta.artist.trim() ? meta.artist.trim() : 'FlowMusic',
        url,
        trimLoopPadding: Boolean(meta?.trimLoopPadding),
      });
      added.add(id);
    }
  }

  for (const [id, url] of urlById.entries()) {
    if (added.has(id)) continue;
    tracks.push({
      id,
      title: formatFallbackTitle(id),
      artist: 'FlowMusic',
      url,
      trimLoopPadding: false,
    });
    added.add(id);
  }

  return tracks;
}

export function createShuffleBag(trackIds, avoidId = null, randomFn = Math.random) {
  const bag = Array.isArray(trackIds) ? trackIds.slice() : [];
  if (bag.length <= 1) return bag;

  const rand = typeof randomFn === 'function' ? randomFn : Math.random;
  for (let i = bag.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = bag[i];
    bag[i] = bag[j];
    bag[j] = tmp;
  }

  if (avoidId && bag[0] === avoidId) {
    const swapIdx = 1 + Math.floor(rand() * (bag.length - 1));
    const tmp = bag[0];
    bag[0] = bag[swapIdx];
    bag[swapIdx] = tmp;
  }

  return bag;
}

export function detectMp3PaddingFrames(buffer) {
  // Trim minor encoder delay / trailing silence (~576..2304 samples) for seamless Chrome MP3 loops
  if (!buffer || typeof buffer.getChannelData !== 'function' || !buffer.sampleRate || !buffer.length) {
    return { loopStart: 0, loopEnd: buffer?.duration || 0 };
  }

  const sampleRate = buffer.sampleRate;
  const maxProbe = Math.min(buffer.length, Math.round(sampleRate * 0.12));
  const threshold = 0.0008;
  const channels = [];
  for (let c = 0; c < buffer.numberOfChannels; c += 1) {
    channels.push(buffer.getChannelData(c));
  }

  let start = 0;
  outerStart: for (let i = 0; i < maxProbe; i += 1) {
    for (let c = 0; c < channels.length; c += 1) {
      if (Math.abs(channels[c][i]) > threshold) {
        start = i;
        break outerStart;
      }
    }
  }

  let end = buffer.length;
  const minEnd = Math.max(start + Math.round(sampleRate * 1.0), buffer.length - maxProbe);
  outerEnd: for (let i = buffer.length - 1; i >= minEnd; i -= 1) {
    for (let c = 0; c < channels.length; c += 1) {
      if (Math.abs(channels[c][i]) > threshold) {
        end = i + 1;
        break outerEnd;
      }
    }
  }

  return {
    loopStart: start > 240 ? start / sampleRate : 0,
    loopEnd: end < buffer.length - 240 ? end / sampleRate : buffer.duration,
  };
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

export function loadUrlArrayBuffer(url) {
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

export function decodeAudioDataCompat(ctx, arrayBuffer) {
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

export class MusicPlayer {
  #tracks;
  #trackMap;
  #trackIds;
  #random;
  #loadArrayBuffer;
  #decodeAudioData;
  #onChange;

  #selection;
  #activeTrackId;
  #shuffleBag = [];

  #ctx = null;
  #gainNode = null;
  #canPlay = () => false;
  #getTargetGain = () => 0;

  #bufferCache = new Map();
  #loadingPromises = new Map();

  #activeSource = null;
  #playingTrackId = null;
  #playToken = 0;
  #pendingTrackId = null;
  #pendingToken = 0;
  #fadeDone = false;
  #destroyed = false;

  constructor({
    tracks = [],
    initialSelection = DEFAULT_TRACK_ID,
    random = Math.random,
    loadArrayBuffer = loadUrlArrayBuffer,
    decodeAudioData = decodeAudioDataCompat,
    onChange = null,
  } = {}) {
    this.#tracks = Array.isArray(tracks) && tracks.length > 0 ? tracks.map((t) => ({ ...t })) : [{ ...DEFAULT_TRACK_META, url: '' }];
    this.#trackMap = new Map(this.#tracks.map((t) => [t.id, t]));
    this.#trackIds = this.#tracks.map((t) => t.id);
    this.#random = typeof random === 'function' ? random : Math.random;
    this.#loadArrayBuffer = typeof loadArrayBuffer === 'function' ? loadArrayBuffer : loadUrlArrayBuffer;
    this.#decodeAudioData = typeof decodeAudioData === 'function' ? decodeAudioData : decodeAudioDataCompat;
    this.#onChange = typeof onChange === 'function' ? onChange : null;

    this.#selection = this.normalizeSelection(initialSelection);
    if (this.#selection === SHUFFLE_TRACK_ID) {
      this.#activeTrackId = this.#drawNextShuffleTrack(null);
    } else {
      this.#activeTrackId = this.#selection;
    }
  }

  get tracks() {
    return this.#tracks.map((t) => ({ ...t }));
  }

  get selection() {
    return this.#selection;
  }

  get isShuffle() {
    return this.#selection === SHUFFLE_TRACK_ID;
  }

  get activeTrackId() {
    return this.#activeTrackId;
  }

  get activeTrack() {
    const track = this.#trackMap.get(this.#activeTrackId) || this.#tracks[0];
    return track ? { ...track } : null;
  }

  get isPlaying() {
    return Boolean(this.#activeSource);
  }

  get isPlayingActiveTrack() {
    return Boolean(this.#activeSource && this.#playingTrackId === this.#activeTrackId);
  }

  normalizeSelection(value) {
    if (value === SHUFFLE_TRACK_ID) return SHUFFLE_TRACK_ID;
    if (typeof value === 'string' && this.#trackMap.has(value)) return value;
    return this.#trackMap.has(DEFAULT_TRACK_ID) ? DEFAULT_TRACK_ID : this.#trackIds[0];
  }

  #emitChange() {
    if (!this.#onChange) return;
    try {
      this.#onChange({
        selection: this.#selection,
        isShuffle: this.isShuffle,
        activeTrack: this.activeTrack,
      });
    } catch {
      // swallow listener errors
    }
  }

  #drawNextShuffleTrack(avoidId) {
    if (this.#trackIds.length === 0) return DEFAULT_TRACK_ID;
    if (this.#trackIds.length === 1) return this.#trackIds[0];

    if (this.#shuffleBag.length === 0) {
      this.#shuffleBag = createShuffleBag(this.#trackIds, avoidId, this.#random);
    } else if (avoidId && this.#shuffleBag[0] === avoidId) {
      if (this.#shuffleBag.length > 1) {
        const swapIdx = 1 + Math.floor(this.#random() * (this.#shuffleBag.length - 1));
        const tmp = this.#shuffleBag[0];
        this.#shuffleBag[0] = this.#shuffleBag[swapIdx];
        this.#shuffleBag[swapIdx] = tmp;
      } else {
        this.#shuffleBag = createShuffleBag(this.#trackIds, avoidId, this.#random);
      }
    }

    return this.#shuffleBag.shift();
  }

  #applyLoopSettings(source, track, loopPoints) {
    const shouldLoop = !this.isShuffle;
    source.loop = shouldLoop;
    if (shouldLoop && track?.trimLoopPadding && loopPoints && loopPoints.loopEnd > loopPoints.loopStart) {
      source.loopStart = loopPoints.loopStart;
      source.loopEnd = loopPoints.loopEnd;
    } else {
      try {
        source.loopStart = 0;
        source.loopEnd = 0;
      } catch {
        // ignore if unsupported in mock
      }
    }
  }

  #stopActiveSource() {
    const source = this.#activeSource;
    if (!source) return;
    this.#activeSource = null;
    this.#playingTrackId = null;
    source.onended = null;
    try {
      source.stop();
    } catch {
      // ignore if already stopped
    }
    try {
      source.disconnect();
    } catch {
      // ignore
    }
  }

  setSelection(selectionId) {
    const nextSelection = this.normalizeSelection(selectionId);
    if (nextSelection === this.#selection) {
      return this.#selection;
    }

    const prevTrackId = this.#activeTrackId;
    this.#selection = nextSelection;

    if (nextSelection === SHUFFLE_TRACK_ID) {
      this.#shuffleBag = [];
      this.#activeTrackId = this.#drawNextShuffleTrack(prevTrackId);
      this.#playToken += 1;
      this.#pendingTrackId = null;
      this.#stopActiveSource();
    } else {
      this.#shuffleBag = [];
      this.#activeTrackId = nextSelection;
      if (this.#activeSource && this.#playingTrackId === nextSelection) {
        const track = this.#trackMap.get(nextSelection);
        const cached = this.#getCachedBuffer(nextSelection);
        this.#applyLoopSettings(this.#activeSource, track, cached?.loopPoints);
      } else {
        this.#playToken += 1;
        this.#pendingTrackId = null;
        this.#stopActiveSource();
      }
    }

    this.#emitChange();
    return this.#selection;
  }

  next({ autoStart = false } = {}) {
    if (!this.isShuffle || this.#destroyed) return null;

    const nextId = this.#drawNextShuffleTrack(this.#activeTrackId);
    this.#activeTrackId = nextId;
    this.#playToken += 1;
    this.#pendingTrackId = null;
    this.#stopActiveSource();
    this.#emitChange();

    if (autoStart && this.#ctx && this.#gainNode && this.#canPlay()) {
      void this.#startTrack(nextId);
    }

    return this.activeTrack;
  }

  #getCachedBuffer(trackId) {
    const cached = this.#bufferCache.get(trackId);
    if (!cached) return null;
    this.#bufferCache.delete(trackId);
    this.#bufferCache.set(trackId, cached);
    return cached;
  }

  #setCachedBuffer(trackId, entry) {
    if (this.#destroyed) return;
    this.#bufferCache.delete(trackId);
    this.#bufferCache.set(trackId, entry);
    while (this.#bufferCache.size > MAX_BUFFER_CACHE_ENTRIES) {
      const oldestTrackId = this.#bufferCache.keys().next().value;
      this.#bufferCache.delete(oldestTrackId);
    }
  }

  async #loadTrackBuffer(track) {
    if (!track || !track.url || !this.#ctx || this.#destroyed) return null;
    const cached = this.#getCachedBuffer(track.id);
    if (cached) return cached;

    const inflight = this.#loadingPromises.get(track.id);
    if (inflight) return inflight;

    const ctx = this.#ctx;
    const promise = (async () => {
      try {
        const arrayBuf = await this.#loadArrayBuffer(track.url);
        if (this.#destroyed) return null;
        const audioBuf = await this.#decodeAudioData(ctx, arrayBuf);
        if (this.#destroyed) return null;
        const loopPoints = track.trimLoopPadding
          ? detectMp3PaddingFrames(audioBuf)
          : { loopStart: 0, loopEnd: audioBuf?.duration || 0 };
        const entry = { buffer: audioBuf, loopPoints };
        this.#setCachedBuffer(track.id, entry);
        return entry;
      } catch {
        return null;
      } finally {
        if (this.#loadingPromises.get(track.id) === promise) {
          this.#loadingPromises.delete(track.id);
        }
      }
    })();

    this.#loadingPromises.set(track.id, promise);
    return promise;
  }

  async #startTrack(trackId) {
    const track = this.#trackMap.get(trackId);
    if (!track || !this.#ctx || !this.#gainNode || this.#destroyed) return false;
    if (!this.#canPlay()) return false;

    const token = ++this.#playToken;
    this.#pendingTrackId = trackId;
    this.#pendingToken = token;

    this.#stopActiveSource();

    const loaded = await this.#loadTrackBuffer(track);
    if (this.#pendingToken === token) {
      this.#pendingTrackId = null;
    }

    if (
      this.#destroyed ||
      token !== this.#playToken ||
      this.#activeTrackId !== trackId ||
      !loaded ||
      !this.#ctx ||
      !this.#gainNode ||
      !this.#canPlay()
    ) {
      return false;
    }

    this.#stopActiveSource();

    try {
      const { buffer, loopPoints } = loaded;
      const source = this.#ctx.createBufferSource();
      source.buffer = buffer;
      this.#applyLoopSettings(source, track, loopPoints);
      source.connect(this.#gainNode);

      const targetVol = this.#getTargetGain();
      const now = this.#ctx.currentTime;
      const param = this.#gainNode.gain;
      try {
        param.cancelScheduledValues(now);
        if (!this.#fadeDone) {
          param.setValueAtTime(0, now);
          param.linearRampToValueAtTime(targetVol, now + 0.55);
          this.#fadeDone = true;
        } else {
          param.setValueAtTime(0, now);
          param.linearRampToValueAtTime(targetVol, now + 0.08);
        }
      } catch {
        param.value = targetVol;
        this.#fadeDone = true;
      }

      source.onended = () => {
        if (this.#activeSource !== source) return;
        this.#activeSource = null;
        this.#playingTrackId = null;
        try {
          source.disconnect();
        } catch {
          // ignore
        }
        if (this.#destroyed) return;
        if (this.isShuffle) {
          this.next({ autoStart: Boolean(this.#canPlay()) });
        }
      };

      const hasTrim = Boolean(track.trimLoopPadding && loopPoints && loopPoints.loopEnd > loopPoints.loopStart);
      const startOffset = hasTrim ? loopPoints.loopStart || 0 : 0;
      source.start(now, startOffset);
      this.#activeSource = source;
      this.#playingTrackId = trackId;
      return true;
    } catch {
      this.#activeSource = null;
      this.#playingTrackId = null;
      return false;
    }
  }

  async sync({ ctx, gainNode, canPlay, getTargetGain } = {}) {
    if (this.#destroyed) return false;
    if (ctx) this.#ctx = ctx;
    if (gainNode) this.#gainNode = gainNode;
    if (typeof canPlay === 'function') this.#canPlay = canPlay;
    if (typeof getTargetGain === 'function') this.#getTargetGain = getTargetGain;

    if (!this.#ctx || !this.#gainNode || !this.#canPlay()) {
      return false;
    }

    if (this.isPlayingActiveTrack) {
      const track = this.#trackMap.get(this.#activeTrackId);
      const cached = this.#getCachedBuffer(this.#activeTrackId);
      this.#applyLoopSettings(this.#activeSource, track, cached?.loopPoints);
      return true;
    }

    if (this.#pendingTrackId === this.#activeTrackId && this.#pendingToken === this.#playToken) {
      return false;
    }

    return this.#startTrack(this.#activeTrackId);
  }

  stop() {
    this.#playToken += 1;
    this.#pendingTrackId = null;
    this.#stopActiveSource();
  }

  destroy() {
    this.#destroyed = true;
    this.stop();
    this.#bufferCache.clear();
    this.#loadingPromises.clear();
    this.#ctx = null;
    this.#gainNode = null;
  }
}
