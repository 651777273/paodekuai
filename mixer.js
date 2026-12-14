const MUTE_ICON_SVG = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>`;

const SOUND_ICON_SVG = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>`;

const NOTE_ICON_SVG = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg>`;

function clampPercent(val) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, n));
}

function createMixerDialog() {
  let dialog = document.getElementById('mix-dialog');
  if (dialog) return dialog;

  dialog = document.createElement('dialog');
  dialog.id = 'mix-dialog';
  dialog.className = 'mix-dialog';
  dialog.setAttribute('aria-labelledby', 'mix-dialog-title');

  dialog.innerHTML = `
    <div class="mix-panel">
      <header class="mix-header">
        <div class="mix-title-wrap">
          <h2 id="mix-dialog-title" class="mix-title">声音设置</h2>
          <span class="mix-subtitle">《玉竹小调》· D调茶馆爵士</span>
        </div>
        <button type="button" id="mix-close" class="mix-close" aria-label="关闭声音设置" title="关闭">✕</button>
      </header>

      <div class="mix-body">
        <div class="mix-master-row">
          <div class="mix-master-info">
            <span class="mix-label">声音总开关</span>
            <span id="mix-master-state" class="mix-state">已开启</span>
          </div>
          <button type="button" id="mix-master" class="mix-master-btn" aria-pressed="true" title="点击静音">
            <span class="mix-master-icon" aria-hidden="true"></span>
            <span class="mix-master-text">开启</span>
          </button>
        </div>

        <div class="mix-control">
          <div class="mix-control-head">
            <label for="mix-music" class="mix-label">背景音乐</label>
            <output id="mix-music-val" for="mix-music" class="mix-val">0%</output>
          </div>
          <input id="mix-music" class="mix-range" type="range" min="0" max="100" step="1" value="0" />
        </div>

        <div class="mix-control">
          <div class="mix-control-head">
            <label for="mix-effects" class="mix-label">纸牌音效</label>
            <output id="mix-effects-val" for="mix-effects" class="mix-val">0%</output>
          </div>
          <input id="mix-effects" class="mix-range" type="range" min="0" max="100" step="1" value="0" />
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(dialog);
  return dialog;
}

function ensureLobbyButton() {
  let btnLobby = document.getElementById('mix-lobby');
  if (btnLobby) return btnLobby;

  const mpHeader = document.querySelector('#modal-multiplayer .modal-header');
  const mpClose = document.getElementById('btn-mp-close');
  if (!mpHeader) return null;

  btnLobby = document.createElement('button');
  btnLobby.type = 'button';
  btnLobby.id = 'mix-lobby';
  btnLobby.className = 'mix-lobby-btn';
  btnLobby.setAttribute('aria-pressed', 'true');
  btnLobby.innerHTML = `${NOTE_ICON_SVG}<span class="mix-lobby-label">声音</span>`;

  if (mpClose && mpClose.parentElement === mpHeader) {
    mpHeader.insertBefore(btnLobby, mpClose);
  } else {
    mpHeader.appendChild(btnLobby);
  }

  return btnLobby;
}

export function initAudioMixer({ sfx, btnSound, showToast } = {}) {
  if (!sfx) return null;

  const dialog = createMixerDialog();
  const btnLobby = ensureLobbyButton();

  const btnClose = dialog.querySelector('#mix-close');
  const btnMaster = dialog.querySelector('#mix-master');
  const masterIcon = dialog.querySelector('.mix-master-icon');
  const masterText = dialog.querySelector('.mix-master-text');
  const masterState = dialog.querySelector('#mix-master-state');
  const rangeMusic = dialog.querySelector('#mix-music');
  const valMusic = dialog.querySelector('#mix-music-val');
  const rangeEffects = dialog.querySelector('#mix-effects');
  const valEffects = dialog.querySelector('#mix-effects-val');

  let lastTrigger = null;

  function updateRangeFill(input, value) {
    input.style.setProperty('--mix-pct', `${value}%`);
  }

  function syncUI() {
    const enabled = Boolean(sfx.enabled);
    const music = clampPercent(sfx.music);
    const effects = clampPercent(sfx.effects);

    if (btnSound) {
      btnSound.classList.toggle('is-active', enabled);
      btnSound.setAttribute('aria-pressed', String(enabled));
      btnSound.setAttribute('aria-label', '声音设置');
      btnSound.setAttribute('aria-haspopup', 'dialog');
      btnSound.title = enabled ? '声音设置（已开启）' : '声音设置（已静音）';
    }

    if (btnLobby) {
      btnLobby.classList.toggle('is-active', enabled);
      btnLobby.classList.toggle('is-muted', !enabled);
      btnLobby.setAttribute('aria-pressed', String(enabled));
      btnLobby.title = enabled ? '声音设置（已开启）' : '声音设置（已静音）';
      const iconEl = btnLobby.querySelector('svg');
      if (iconEl) {
        iconEl.outerHTML = enabled ? NOTE_ICON_SVG : MUTE_ICON_SVG;
      }
    }

    if (btnMaster) {
      btnMaster.classList.toggle('is-active', enabled);
      btnMaster.setAttribute('aria-pressed', String(enabled));
      btnMaster.title = enabled ? '点击全部静音' : '点击恢复声音';
    }
    if (masterIcon) {
      masterIcon.innerHTML = enabled ? SOUND_ICON_SVG : MUTE_ICON_SVG;
    }
    if (masterText) {
      masterText.textContent = enabled ? '静音' : '开启';
    }
    if (masterState) {
      masterState.textContent = enabled ? '总开关已开' : '已静音';
    }

    if (rangeMusic) {
      rangeMusic.value = String(music);
      rangeMusic.disabled = !enabled;
      updateRangeFill(rangeMusic, enabled ? music : 0);
    }
    if (valMusic) {
      valMusic.textContent = `${music}%`;
    }

    if (rangeEffects) {
      rangeEffects.value = String(effects);
      rangeEffects.disabled = !enabled;
      updateRangeFill(rangeEffects, enabled ? effects : 0);
    }
    if (valEffects) {
      valEffects.textContent = `${effects}%`;
    }

    dialog.classList.toggle('is-muted', !enabled);
  }

  function openMixer(triggerEl) {
    lastTrigger = triggerEl || document.activeElement;
    syncUI();
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
    }
  }

  function closeMixer() {
    if (!dialog.open) return;
    if (typeof dialog.close === 'function') {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
    if (lastTrigger && typeof lastTrigger.focus === 'function') {
      lastTrigger.focus();
    }
  }

  if (btnSound && !btnSound.dataset.mixBound) {
    btnSound.dataset.mixBound = '1';
    btnSound.addEventListener('click', (e) => {
      e.preventDefault();
      openMixer(btnSound);
    });
  }

  if (btnLobby && !btnLobby.dataset.mixBound) {
    btnLobby.dataset.mixBound = '1';
    btnLobby.addEventListener('click', (e) => {
      e.preventDefault();
      openMixer(btnLobby);
    });
  }

  if (btnClose && !btnClose.dataset.mixBound) {
    btnClose.dataset.mixBound = '1';
    btnClose.addEventListener('click', closeMixer);
  }

  if (btnMaster && !btnMaster.dataset.mixBound) {
    btnMaster.dataset.mixBound = '1';
    btnMaster.addEventListener('click', () => {
      const enabled = sfx.toggle();
      syncUI();
      // sfx.toggle() 内部已自动触发开启提示试音，此处不再重复播放
      if (typeof showToast === 'function') {
        showToast(enabled ? '声音已开启' : '声音已静音', 1400);
      }
    });
  }

  if (rangeMusic && !rangeMusic.dataset.mixBound) {
    rangeMusic.dataset.mixBound = '1';
    rangeMusic.addEventListener('input', () => {
      const val = clampPercent(rangeMusic.value);
      sfx.setMusic(val);
      if (valMusic) valMusic.textContent = `${val}%`;
      updateRangeFill(rangeMusic, sfx.enabled ? val : 0);
    });
  }

  if (rangeEffects && !rangeEffects.dataset.mixBound) {
    rangeEffects.dataset.mixBound = '1';
    rangeEffects.addEventListener('input', () => {
      const val = clampPercent(rangeEffects.value);
      sfx.setEffects(val);
      if (valEffects) valEffects.textContent = `${val}%`;
      updateRangeFill(rangeEffects, sfx.enabled ? val : 0);
    });
    rangeEffects.addEventListener('change', () => {
      if (sfx.enabled && sfx.effects > 0 && typeof sfx.select === 'function') {
        sfx.select();
      }
    });
  }

  if (!dialog.dataset.mixBound) {
    dialog.dataset.mixBound = '1';

    dialog.addEventListener('pointerdown', (e) => {
      if (e.target === dialog) {
        closeMixer();
      }
    });

    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      closeMixer();
    });

    window.addEventListener(
      'keydown',
      (e) => {
        if (!dialog.open) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          closeMixer();
          return;
        }
        const tag = e.target && e.target.tagName;
        const isRange = tag === 'INPUT' && e.target.type === 'range';
        if (isRange && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'Home' || e.key === 'End')) {
          e.stopPropagation();
          return;
        }
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (e.key === ' ' && tag !== 'BUTTON' && tag !== 'INPUT') {
          e.preventDefault();
        }
      },
      true
    );
  }

  syncUI();
  return { open: openMixer, close: closeMixer, sync: syncUI };
}
