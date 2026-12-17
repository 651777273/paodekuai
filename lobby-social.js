const STATUS_META = {
  lobby: { label: '在大厅', cls: 'is-lobby' },
  seated: { label: '已入座', cls: 'is-seated' },
  playing: { label: '对局中', cls: 'is-playing' },
  settled: { label: '结算中', cls: 'is-settled' },
  spectating: { label: '三电脑观战', cls: 'is-spectating' },
};

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sanitizeAvatarUrl(url) {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('./') ||
    trimmed.startsWith('../') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('blob:')
  ) {
    return trimmed;
  }
  return '';
}

function parseExpiresAt(expiresAt) {
  if (typeof expiresAt === 'number' && Number.isFinite(expiresAt)) {
    return expiresAt;
  }
  if (typeof expiresAt === 'string' && expiresAt.trim()) {
    const num = Number(expiresAt);
    if (Number.isFinite(num)) return num;
    const parsed = Date.parse(expiresAt);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function getRemainingSeconds(expiresAt) {
  const ts = parseExpiresAt(expiresAt);
  if (ts === null) return null;
  return Math.max(0, Math.ceil((ts - Date.now()) / 1000));
}

function formatCountdown(sec) {
  if (sec === null) return '';
  return sec > 0 ? `${sec}s` : '即将过期';
}

export function createLobbySocialController({
  countEl,
  outgoingEl,
  listEl,
  inviteCardEl,
  resolveAvatarUrl,
  isConnected,
  isLoggedIn,
  isSpectating,
  onInvite,
  onReply,
} = {}) {
  let socialState = {
    players: [],
    incoming: null,
    outgoing: null,
  };
  let invitingTargetId = '';
  let replyingInviteId = '';
  let tickTimer = null;

  function stopTick() {
    if (tickTimer !== null) {
      window.clearInterval(tickTimer);
      tickTimer = null;
    }
  }

  function syncTick() {
    const hasIncomingTimer = Boolean(socialState.incoming && parseExpiresAt(socialState.incoming.expiresAt) !== null);
    const hasOutgoingTimer = Boolean(socialState.outgoing && parseExpiresAt(socialState.outgoing.expiresAt) !== null);
    if (!hasIncomingTimer && !hasOutgoingTimer) {
      stopTick();
      return;
    }
    if (tickTimer === null) {
      tickTimer = window.setInterval(updateCountdowns, 1000);
    }
  }

  function updateCountdowns() {
    if (socialState.incoming && inviteCardEl && !inviteCardEl.hidden) {
      const el = inviteCardEl.querySelector('[data-social-countdown="incoming"]');
      if (el) {
        const sec = getRemainingSeconds(socialState.incoming.expiresAt);
        el.textContent = sec !== null ? (sec > 0 ? `剩余 ${sec}s` : '即将过期') : '';
      }
    }
    if (socialState.outgoing) {
      const sec = getRemainingSeconds(socialState.outgoing.expiresAt);
      const compact = formatCountdown(sec);
      if (outgoingEl) {
        const el = outgoingEl.querySelector('[data-social-countdown="outgoing"]');
        if (el) el.textContent = compact ? ` · ${compact}` : '';
      }
      if (listEl) {
        const btnSpan = listEl.querySelector('[data-social-countdown="outgoing-btn"]');
        if (btnSpan) btnSpan.textContent = compact ? ` (${compact})` : '';
      }
    }
  }

  function getSafeAvatarHtml(player) {
    const rawUrl = typeof resolveAvatarUrl === 'function' ? resolveAvatarUrl(player) : player?.avatarUrl || '';
    const safeUrl = sanitizeAvatarUrl(rawUrl) || sanitizeAvatarUrl(resolveAvatarUrl?.({}) || '');
    const alt = escapeHtml(player?.nickname || '玩家头像');
    return `<img class="custom-avatar-img" src="${escapeHtml(safeUrl)}" alt="${alt}" />`;
  }

  function renderOnlinePanel() {
    if (!listEl) return;

    const loggedIn = Boolean(isLoggedIn?.());
    const connected = Boolean(loggedIn && isConnected?.());
    const players = Array.isArray(socialState.players) ? socialState.players : [];
    const incoming = socialState.incoming;
    const outgoing = socialState.outgoing;

    if (countEl) {
      countEl.textContent = connected ? `${players.length} 人在线` : '连接中…';
      countEl.classList.toggle('is-online', connected);
    }

    if (outgoingEl) {
      if (connected && outgoing) {
        const sec = getRemainingSeconds(outgoing.expiresAt);
        const cdText = formatCountdown(sec);
        const nick = escapeHtml(outgoing.nickname || '在线玩家');
        outgoingEl.hidden = false;
        outgoingEl.innerHTML = `已邀请 <strong>${nick}</strong><span data-social-countdown="outgoing">${cdText ? ` · ${escapeHtml(cdText)}` : ''}</span>`;
      } else {
        outgoingEl.hidden = true;
        outgoingEl.textContent = '';
      }
    }

    if (!connected) {
      listEl.innerHTML = '<div class="mp-social-empty">正在连接联机大厅，获取在线玩家…</div>';
      return;
    }

    if (players.length === 0) {
      listEl.innerHTML = '<div class="mp-social-empty">当前暂无其他在线玩家，邀请好友登录后即可一同入座开局。</div>';
      return;
    }

    listEl.innerHTML = players
      .map((player) => {
        const pid = String(player?.id ?? '');
        const safeId = escapeHtml(pid);
        const nickname = escapeHtml(player?.nickname || '玩家');
        const statusKey = typeof player?.status === 'string' ? player.status : '';
        const meta = STATUS_META[statusKey] || { label: '在线', cls: 'is-lobby' };
        const isOutgoingTarget = Boolean(outgoing && String(outgoing.toId ?? '') === pid);
        const isIncomingSender = Boolean(incoming && String(incoming.fromId ?? '') === pid);
        const isSending = Boolean(invitingTargetId && invitingTargetId === pid);

        let btnHtml = '';
        if (isOutgoingTarget) {
          const sec = getRemainingSeconds(outgoing.expiresAt);
          const cd = formatCountdown(sec);
          btnHtml = `<button class="mp-social-btn is-waiting" type="button" disabled>等待回应<span data-social-countdown="outgoing-btn">${cd ? ` (${escapeHtml(cd)})` : ''}</span></button>`;
        } else if (isIncomingSender) {
          btnHtml = `<button class="mp-social-btn is-incoming" type="button" disabled>邀请了你</button>`;
        } else if (isSending) {
          btnHtml = `<button class="mp-social-btn is-waiting" type="button" disabled>发送中…</button>`;
        } else if (player?.canInvite && !outgoing && !incoming) {
          btnHtml = `<button class="mp-social-btn is-invite" type="button" data-social-invite="${safeId}">邀请</button>`;
        } else {
          const disabledLabel = outgoing
            ? '已有邀请'
            : incoming
              ? '待你回应'
              : '暂不可邀';
          btnHtml = `<button class="mp-social-btn is-disabled" type="button" disabled>${disabledLabel}</button>`;
        }

        return `
          <div class="mp-social-item${isOutgoingTarget ? ' is-pending' : ''}${isIncomingSender ? ' is-incoming' : ''}">
            <div class="mp-social-avatar">${getSafeAvatarHtml(player)}</div>
            <div class="mp-social-meta">
              <div class="mp-social-name" title="${nickname}">${nickname}</div>
              <span class="mp-social-status ${meta.cls}">${meta.label}</span>
            </div>
            <div class="mp-social-action">${btnHtml}</div>
          </div>
        `;
      })
      .join('');
  }

  function renderInviteCard() {
    if (!inviteCardEl) return;

    const loggedIn = Boolean(isLoggedIn?.());
    const connected = Boolean(loggedIn && isConnected?.());
    const incoming = socialState.incoming;

    if (!connected || !incoming || !incoming.id) {
      inviteCardEl.hidden = true;
      inviteCardEl.innerHTML = '';
      return;
    }

    const inviteId = String(incoming.id);
    const inviterName = escapeHtml(incoming.nickname || '在线玩家');
    const sec = getRemainingSeconds(incoming.expiresAt);
    const countdownText = sec !== null ? (sec > 0 ? `剩余 ${sec}s` : '即将过期') : '';
    const spectating = Boolean(isSpectating?.());
    const busy = replyingInviteId === inviteId;

    inviteCardEl.hidden = false;
    inviteCardEl.innerHTML = `
      <div class="mp-invite-head">
        <div class="mp-invite-title-wrap">
          <span class="mp-invite-dot" aria-hidden="true"></span>
          <span class="mp-invite-title">收到联机邀请</span>
        </div>
        ${countdownText ? `<span class="mp-invite-timer" data-social-countdown="incoming">${escapeHtml(countdownText)}</span>` : ''}
      </div>
      <div class="mp-invite-body">
        <div class="mp-invite-from">邀请人：<strong>${inviterName}</strong></div>
        <div class="mp-invite-desc">邀请你加入公开牌桌入座等待开局</div>
        ${spectating ? '<div class="mp-invite-warn" role="note">提示：接受将结束当前观战</div>' : ''}
      </div>
      <div class="mp-invite-actions">
        <button class="mp-invite-btn is-decline" type="button" data-invite-reply="decline" data-invite-id="${escapeHtml(inviteId)}" ${busy ? 'disabled' : ''}>拒绝</button>
        <button class="mp-invite-btn is-accept" type="button" data-invite-reply="accept" data-invite-id="${escapeHtml(inviteId)}" ${busy ? 'disabled' : ''}>${busy ? '处理中…' : '接受'}</button>
      </div>
    `;
  }

  function renderAll() {
    renderOnlinePanel();
    renderInviteCard();
    syncTick();
  }

  function applySocial(msg) {
    const players = Array.isArray(msg?.players) ? msg.players : [];
    const incoming = msg?.incoming && typeof msg.incoming === 'object' ? msg.incoming : null;
    const outgoing = msg?.outgoing && typeof msg.outgoing === 'object' ? msg.outgoing : null;

    socialState = { players, incoming, outgoing };
    invitingTargetId = '';
    if (!incoming || String(incoming.id ?? '') !== replyingInviteId) {
      replyingInviteId = '';
    }
    renderAll();
  }

  function resetPendingActions() {
    if (!invitingTargetId && !replyingInviteId) return;
    invitingTargetId = '';
    replyingInviteId = '';
    renderAll();
  }

  function clear() {
    stopTick();
    invitingTargetId = '';
    replyingInviteId = '';
    socialState = {
      players: [],
      incoming: null,
      outgoing: null,
    };
    renderAll();
  }

  function bindEvents() {
    if (listEl && !listEl.dataset.socialBound) {
      listEl.dataset.socialBound = '1';
      listEl.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-social-invite]');
        if (!btn || btn.disabled) return;
        const targetId = btn.dataset.socialInvite;
        if (!targetId) return;
        invitingTargetId = targetId;
        renderOnlinePanel();
        const sent = onInvite?.(targetId);
        if (sent === false) {
          invitingTargetId = '';
          renderOnlinePanel();
        }
      });
    }

    if (inviteCardEl && !inviteCardEl.dataset.socialBound) {
      inviteCardEl.dataset.socialBound = '1';
      inviteCardEl.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-invite-reply]');
        if (!btn || btn.disabled) return;
        const inviteId = btn.dataset.inviteId || String(socialState.incoming?.id ?? '');
        if (!inviteId) return;
        const accept = btn.dataset.inviteReply === 'accept';
        replyingInviteId = inviteId;
        renderInviteCard();
        const sent = onReply?.(inviteId, accept);
        if (sent === false) {
          replyingInviteId = '';
          renderInviteCard();
        }
      });
    }
  }

  bindEvents();

  return {
    applySocial,
    clear,
    resetPendingActions,
    refresh: renderAll,
    getState: () => socialState,
  };
}
