// ==UserScript==
// @name         Discord Focus Guard
// @namespace    http://tampermonkey.net/
// @version      1.4
// @description  Personal slowmode, stare budget with progressive blur, channel whitelist, emergency pass, and managed lists for Discord
// @match        *://*.discord.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==

(function () {
    'use strict';

    const STORAGE_KEY = 'discord_focus_guard_v1';
    const HOLD_DURATION_MS = 5000;

    const DEFAULT_STATE = {
        watchedServers: [],
        whitelistedChannels: {}, // { [serverId]: [channelId, ...] }
        serverNames: {},         // { [serverId]: "Server Name" }
        channelNames: {},        // { [channelId]: "#channel-name" }
        settings: {
            stareBudgetSec: 40,
            lockoutMin: 15,
            slowmodeSec: 60,
            passMin: 5
        },
        serverState: {} // { [serverId]: { stareUsedSec, lockoutUntil, slowmodeUntil, passUntil, lastSeenAt } }
    };

    // --- STATE HELPERS ---
    function loadState() {
        try {
            const raw = GM_getValue(STORAGE_KEY, null);
            if (!raw) return structuredClone(DEFAULT_STATE);
            const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
            return {
                ...structuredClone(DEFAULT_STATE),
                ...parsed,
                serverNames: parsed.serverNames || {},
                channelNames: parsed.channelNames || {},
                settings: { ...DEFAULT_STATE.settings, ...(parsed.settings || {}) }
            };
        } catch {
            return structuredClone(DEFAULT_STATE);
        }
    }

    function saveState(state) {
        GM_setValue(STORAGE_KEY, JSON.stringify(state));
    }

    function getServerState(state, serverId) {
        if (!state.serverState[serverId]) {
            state.serverState[serverId] = {
                stareUsedSec: 0,
                lockoutUntil: 0,
                slowmodeUntil: 0,
                passUntil: 0,
                lastSeenAt: 0
            };
        }
        return state.serverState[serverId];
    }

    function parseUrl() {
        const match = window.location.pathname.match(/^\/channels\/(\d+)\/(\d+)/);
        if (!match) return null;
        return { serverId: match[1], channelId: match[2] };
    }

    function getCurrentNames() {
        const parts = document.title.split(' | ').map((s) => s.trim());
        if (parts.length >= 3) {
            return {
                serverName: parts[parts.length - 1],
                channelName: parts[parts.length - 2]
            };
        }
        return { serverName: null, channelName: null };
    }

    function getChatContainer() {
        return (
            document.querySelector('main[class*="chatContent"]') ||
            document.querySelector('[class*="messagesWrapper"]')
        );
    }

    function formatTime(totalSec) {
        const s = Math.max(0, Math.ceil(totalSec));
        const m = Math.floor(s / 60);
        const rem = s % 60;
        return m > 0 ? `${m}m ${rem}s` : `${rem}s`;
    }

    // --- STYLES ---
    const style = document.createElement('style');
    style.textContent = `
        #dfg-pill {
            position: fixed;
            top: 4px;
            right: 84px;
            z-index: 9998;
            background: #2b2d31;
            color: #dbdee1;
            border: 1px solid #3f4147;
            border-radius: 14px;
            padding: 3px 10px;
            height: 24px;
            box-sizing: border-box;
            font-family: 'gg sans', 'Segoe UI', sans-serif;
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
            display: none;
            align-items: center;
            gap: 6px;
            user-select: none;
            transition: background 0.2s, border-color 0.2s, opacity 0.2s;
        }
        #dfg-pill:hover { background: #35373c; }
        #dfg-pill.dfg-idle { opacity: 0.7; }
        #dfg-pill.dfg-idle:hover { opacity: 1; }
        #dfg-pill.dfg-warn { background: #b87300; border-color: #f0b232; color: #fff; }
        #dfg-pill.dfg-lock { background: #da373c; border-color: #f23f42; color: #fff; }
        #dfg-pill.dfg-pass { background: #248046; border-color: #2dc770; color: #fff; }
        #dfg-pill.dfg-safe { background: #2b2d31; border-color: #2dc770; color: #2dc770; }

        #dfg-overlay {
            position: fixed;
            z-index: 9990;
            background: rgba(20, 21, 24, 0.82);
            backdrop-filter: blur(8px);
            display: none;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 14px;
            color: #f2f3f5;
            font-family: 'gg sans', 'Segoe UI', sans-serif;
            text-align: center;
            padding: 24px;
            box-sizing: border-box;
        }
        #dfg-overlay h2 { margin: 0; font-size: 22px; font-weight: 700; }
        #dfg-overlay p { margin: 0; color: #b5bac1; font-size: 14px; }
        .dfg-overlay-btns { display: flex; gap: 10px; margin-top: 6px; flex-wrap: wrap; justify-content: center; }

        #dfg-modal-backdrop {
            position: fixed;
            inset: 0;
            z-index: 9999;
            background: rgba(0, 0, 0, 0.65);
            display: none;
            align-items: center;
            justify-content: center;
            font-family: 'gg sans', 'Segoe UI', sans-serif;
        }
        #dfg-modal {
            background: #313338;
            color: #dbdee1;
            width: 400px;
            max-width: 92vw;
            max-height: 86vh;
            display: flex;
            flex-direction: column;
            border-radius: 10px;
            box-shadow: 0 8px 30px rgba(0,0,0,0.6);
            overflow: hidden;
            border: 1px solid #3f4147;
        }
        .dfg-header {
            background: #2b2d31;
            padding: 14px 18px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            border-bottom: 1px solid #1e1f22;
            flex-shrink: 0;
        }
        .dfg-header h3 { margin: 0; font-size: 16px; color: #f2f3f5; }
        .dfg-close {
            background: none; border: none; color: #b5bac1; font-size: 20px;
            cursor: pointer; line-height: 1; padding: 0 4px;
        }
        .dfg-close:hover { color: #fff; }
        .dfg-body {
            padding: 16px 18px;
            display: flex;
            flex-direction: column;
            gap: 13px;
            overflow-y: auto;
        }
        .dfg-status-box {
            background: #2b2d31;
            border-radius: 6px;
            padding: 10px 12px;
            font-size: 13px;
            display: flex;
            justify-content: space-between;
            align-items: center;
        }
        .dfg-btn {
            background: #5865f2;
            color: #fff;
            border: none;
            border-radius: 5px;
            padding: 8px 12px;
            font-size: 13px;
            font-weight: 600;
            cursor: pointer;
            transition: background 0.15s, opacity 0.15s;
        }
        .dfg-btn:hover:not(:disabled) { background: #4752c4; }
        .dfg-btn:disabled { opacity: 0.45; cursor: not-allowed; }
        .dfg-btn-secondary { background: #4e5058; }
        .dfg-btn-secondary:hover:not(:disabled) { background: #6d6f78; }
        .dfg-btn-danger { background: #da373c; }
        .dfg-btn-danger:hover:not(:disabled) { background: #a12828; }
        .dfg-btn-success { background: #248046; }
        .dfg-btn-success:hover:not(:disabled) { background: #1a6334; }

        .dfg-row { display: flex; gap: 8px; }
        .dfg-row > button { flex: 1; }

        .dfg-hold-wrap {
            position: relative;
            overflow: hidden;
            border-radius: 5px;
        }
        #dfg-hold-btn {
            width: 100%;
            position: relative;
            z-index: 2;
            background: #4e5058;
            user-select: none;
        }
        #dfg-hold-fill {
            position: absolute;
            top: 0; left: 0; bottom: 0;
            width: 0%;
            background: #248046;
            z-index: 1;
            pointer-events: none;
        }

        .dfg-grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 10px;
        }
        .dfg-field { display: flex; flex-direction: column; gap: 4px; }
        .dfg-field label { font-size: 11px; text-transform: uppercase; font-weight: 700; color: #949ba4; }
        .dfg-field input {
            background: #1e1f22;
            color: #f2f3f5;
            border: 1px solid #3f4147;
            border-radius: 4px;
            padding: 6px 8px;
            font-size: 13px;
        }

        .dfg-section-title {
            font-size: 11px;
            text-transform: uppercase;
            font-weight: 700;
            color: #949ba4;
            margin: 2px 0 4px;
        }
        .dfg-list {
            background: #2b2d31;
            border-radius: 6px;
            padding: 6px;
            display: flex;
            flex-direction: column;
            gap: 4px;
            max-height: 110px;
            overflow-y: auto;
        }
        .dfg-list-item {
            display: flex;
            justify-content: space-between;
            align-items: center;
            background: #1e1f22;
            padding: 5px 8px;
            border-radius: 4px;
            font-size: 12px;
            gap: 8px;
        }
        .dfg-list-name {
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        .dfg-list-remove {
            background: none;
            border: none;
            color: #949ba4;
            font-size: 15px;
            cursor: pointer;
            padding: 0 4px;
            line-height: 1;
            flex-shrink: 0;
        }
        .dfg-list-remove:hover { color: #f23f42; }
        .dfg-empty { font-size: 12px; color: #72767d; padding: 4px 6px; }
    `;
    document.head.appendChild(style);

    // --- UI ELEMENTS ---
    const pill = document.createElement('div');
    pill.id = 'dfg-pill';
    document.body.appendChild(pill);

    const overlay = document.createElement('div');
    overlay.id = 'dfg-overlay';
    overlay.innerHTML = `
        <h2>Time's Up</h2>
        <p id="dfg-overlay-timer"></p>
        <div class="dfg-overlay-btns">
            <button id="dfg-jump-btn" class="dfg-btn dfg-btn-success">Jump to Whitelisted Channel</button>
        </div>
    `;
    document.body.appendChild(overlay);

    const backdrop = document.createElement('div');
    backdrop.id = 'dfg-modal-backdrop';
    backdrop.innerHTML = `
        <div id="dfg-modal">
            <div class="dfg-header">
                <h3>Discord Focus Guard</h3>
                <button class="dfg-close" id="dfg-close-btn">&times;</button>
            </div>
            <div class="dfg-body">
                <div class="dfg-status-box">
                    <span id="dfg-status-label">Status</span>
                    <strong id="dfg-status-val">-</strong>
                </div>

                <div class="dfg-row">
                    <button id="dfg-watch-btn" class="dfg-btn">Blacklist Server</button>
                    <button id="dfg-wl-btn" class="dfg-btn dfg-btn-secondary">Whitelist Channel</button>
                </div>

                <div class="dfg-row">
                    <button id="dfg-reset-btn" class="dfg-btn dfg-btn-secondary">Reset Timer</button>
                </div>

                <div class="dfg-hold-wrap">
                    <div id="dfg-hold-fill"></div>
                    <button id="dfg-hold-btn" class="dfg-btn">Hold 5s for Emergency Pass</button>
                </div>

                <div class="dfg-grid">
                    <div class="dfg-field">
                        <label>Stare Budget (sec)</label>
                        <input type="number" id="dfg-in-budget" min="1" max="600">
                    </div>
                    <div class="dfg-field">
                        <label>Lockout (min)</label>
                        <input type="number" id="dfg-in-lockout" min="1" max="240">
                    </div>
                    <div class="dfg-field">
                        <label>Typing Slowmode (sec)</label>
                        <input type="number" id="dfg-in-slow" min="0" max="600">
                    </div>
                    <div class="dfg-field">
                        <label>Pass Length (min)</label>
                        <input type="number" id="dfg-in-pass" min="1" max="60">
                    </div>
                </div>

                <div>
                    <div class="dfg-section-title">Blacklisted Servers</div>
                    <div class="dfg-list" id="dfg-servers-list"></div>
                </div>

                <div>
                    <div class="dfg-section-title">Whitelisted Channels (This Server)</div>
                    <div class="dfg-list" id="dfg-channels-list"></div>
                </div>
            </div>
        </div>
    `;
    document.body.appendChild(backdrop);

    backdrop.addEventListener('keydown', (e) => e.stopPropagation());

    // --- DOM REFS ---
    const overlayTimer = overlay.querySelector('#dfg-overlay-timer');
    const jumpBtn = overlay.querySelector('#dfg-jump-btn');
    const closeBtn = backdrop.querySelector('#dfg-close-btn');
    const statusLabel = backdrop.querySelector('#dfg-status-label');
    const statusVal = backdrop.querySelector('#dfg-status-val');
    const watchBtn = backdrop.querySelector('#dfg-watch-btn');
    const wlBtn = backdrop.querySelector('#dfg-wl-btn');
    const resetBtn = backdrop.querySelector('#dfg-reset-btn');
    const holdBtn = backdrop.querySelector('#dfg-hold-btn');
    const holdFill = backdrop.querySelector('#dfg-hold-fill');
    const inBudget = backdrop.querySelector('#dfg-in-budget');
    const inLockout = backdrop.querySelector('#dfg-in-lockout');
    const inSlow = backdrop.querySelector('#dfg-in-slow');
    const inPass = backdrop.querySelector('#dfg-in-pass');
    const serversListEl = backdrop.querySelector('#dfg-servers-list');
    const channelsListEl = backdrop.querySelector('#dfg-channels-list');

    let modalOpen = false;
    let lastBlurredEl = null;

    function positionPillNextToInbox() {
        const inboxBtn = document.querySelector('[aria-label="Inbox"]');
        if (inboxBtn) {
            const rect = inboxBtn.getBoundingClientRect();
            if (rect.width > 0 && rect.top >= 0) {
                pill.style.top = `${Math.max(2, rect.top + (rect.height - 24) / 2)}px`;
                pill.style.right = `${window.innerWidth - rect.left + 10}px`;
                return;
            }
        }
        pill.style.top = '4px';
        pill.style.right = '84px';
    }

    function openModal() {
        modalOpen = true;
        backdrop.style.display = 'flex';
        syncModalUI(true);
    }

    function closeModal() {
        modalOpen = false;
        backdrop.style.display = 'none';
        cancelHold();
    }

    pill.addEventListener('click', openModal);
    closeBtn.addEventListener('click', closeModal);
    backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closeModal();
    });

    // --- JUMP TO WHITELISTED CHANNEL ---
    jumpBtn.addEventListener('click', () => {
        const loc = parseUrl();
        if (!loc) return;
        const state = loadState();
        const wl = state.whitelistedChannels[loc.serverId] || [];
        if (wl.length === 0) return;

        const targetPath = `/channels/${loc.serverId}/${wl[0]}`;
        const link = document.querySelector(`a[href="${targetPath}"]`);
        if (link) {
            link.click();
        } else {
            window.location.href = `https://discord.com${targetPath}`;
        }
    });

    // --- WATCH / WHITELIST / RESET ACTIONS ---
    watchBtn.addEventListener('click', () => {
        const loc = parseUrl();
        if (!loc) return;
        const state = loadState();

        const { serverName } = getCurrentNames();
        if (serverName) state.serverNames[loc.serverId] = serverName;

        const idx = state.watchedServers.indexOf(loc.serverId);
        if (idx >= 0) {
            state.watchedServers.splice(idx, 1);
            clearChatEffects();
        } else {
            state.watchedServers.push(loc.serverId);
        }
        saveState(state);
        syncModalUI(true);
    });

    wlBtn.addEventListener('click', () => {
        const loc = parseUrl();
        if (!loc) return;
        const state = loadState();

        const { channelName } = getCurrentNames();
        if (channelName) state.channelNames[loc.channelId] = channelName;

        if (!state.whitelistedChannels[loc.serverId]) {
            state.whitelistedChannels[loc.serverId] = [];
        }
        const list = state.whitelistedChannels[loc.serverId];
        const idx = list.indexOf(loc.channelId);
        if (idx >= 0) {
            list.splice(idx, 1);
        } else {
            list.push(loc.channelId);
            clearChatEffects();
        }
        saveState(state);
        syncModalUI(true);
    });

    resetBtn.addEventListener('click', () => {
        const loc = parseUrl();
        if (!loc) return;
        const state = loadState();

        const sState = getServerState(state, loc.serverId);
        sState.stareUsedSec = 0;
        sState.lockoutUntil = 0;
        sState.slowmodeUntil = 0;
        saveState(state);
        clearChatEffects();
        syncModalUI(false);
    });

    // --- SETTINGS INPUTS ---
    function bindSetting(input, key, minVal) {
        input.addEventListener('change', () => {
            const state = loadState();
            const val = parseInt(input.value, 10);
            if (!isNaN(val) && val >= minVal) {
                state.settings[key] = val;
                saveState(state);
            }
        });
    }
    bindSetting(inBudget, 'stareBudgetSec', 1);
    bindSetting(inLockout, 'lockoutMin', 1);
    bindSetting(inSlow, 'slowmodeSec', 0);
    bindSetting(inPass, 'passMin', 1);

    // --- HOLD FOR 5 SECONDS (EMERGENCY PASS) ---
    let holdTimer = null;
    let holdStart = 0;

    function cancelHold() {
        if (holdTimer) {
            clearInterval(holdTimer);
            holdTimer = null;
        }
        holdFill.style.width = '0%';
    }

    function startHold() {
        if (holdBtn.disabled) return;
        holdStart = Date.now();
        holdTimer = setInterval(() => {
            const elapsed = Date.now() - holdStart;
            const pct = Math.min(100, (elapsed / HOLD_DURATION_MS) * 100);
            holdFill.style.width = `${pct}%`;

            if (elapsed >= HOLD_DURATION_MS) {
                cancelHold();
                activateEmergencyPass();
            }
        }, 40);
    }

    function activateEmergencyPass() {
        const loc = parseUrl();
        if (!loc) return;
        const state = loadState();
        const sState = getServerState(state, loc.serverId);
        sState.passUntil = Date.now() + state.settings.passMin * 60 * 1000;
        saveState(state);
        clearChatEffects();
        closeModal();
    }

    holdBtn.addEventListener('mousedown', startHold);
    holdBtn.addEventListener('mouseup', cancelHold);
    holdBtn.addEventListener('mouseleave', cancelHold);
    holdBtn.addEventListener('touchstart', (e) => { e.preventDefault(); startHold(); });
    holdBtn.addEventListener('touchend', cancelHold);

    // --- VISUAL EFFECTS ---
    function clearChatEffects() {
        if (lastBlurredEl) {
            lastBlurredEl.style.filter = '';
            lastBlurredEl.style.pointerEvents = '';
            lastBlurredEl = null;
        }
        const chatEl = getChatContainer();
        if (chatEl) {
            chatEl.style.filter = '';
            chatEl.style.pointerEvents = '';
        }
        overlay.style.display = 'none';
    }

    function positionOverlay(chatEl) {
        const rect = chatEl.getBoundingClientRect();
        Object.assign(overlay.style, {
            top: `${rect.top}px`,
            left: `${rect.left}px`,
            width: `${rect.width}px`,
            height: `${rect.height}px`,
            display: 'flex'
        });
    }

    function renderLists(state, loc) {
        // Blacklisted Servers
        serversListEl.innerHTML = '';
        if (state.watchedServers.length === 0) {
            serversListEl.innerHTML = '<div class="dfg-empty">No blacklisted servers yet.</div>';
        } else {
            state.watchedServers.forEach((sid) => {
                const item = document.createElement('div');
                item.className = 'dfg-list-item';
                const label = state.serverNames[sid] || `Server ${sid}`;

                const span = document.createElement('span');
                span.className = 'dfg-list-name';
                span.textContent = sid === loc?.serverId ? `${label} (current)` : label;
                span.title = sid;

                const btn = document.createElement('button');
                btn.className = 'dfg-list-remove';
                btn.textContent = '×';
                btn.title = 'Remove server';
                btn.addEventListener('click', () => {
                    const st = loadState();
                    st.watchedServers = st.watchedServers.filter((id) => id !== sid);
                    saveState(st);
                    if (sid === loc?.serverId) clearChatEffects();
                    syncModalUI(true);
                });

                item.append(span, btn);
                serversListEl.appendChild(item);
            });
        }

        // Whitelisted Channels for current server
        channelsListEl.innerHTML = '';
        const wlList = loc ? (state.whitelistedChannels[loc.serverId] || []) : [];
        if (wlList.length === 0) {
            channelsListEl.innerHTML = '<div class="dfg-empty">No whitelisted channels in this server.</div>';
        } else {
            wlList.forEach((cid) => {
                const item = document.createElement('div');
                item.className = 'dfg-list-item';
                const label = state.channelNames[cid] || `Channel ${cid}`;

                const span = document.createElement('span');
                span.className = 'dfg-list-name';
                span.textContent = cid === loc?.channelId ? `${label} (current)` : label;
                span.title = cid;

                const btn = document.createElement('button');
                btn.className = 'dfg-list-remove';
                btn.textContent = '×';
                btn.title = 'Remove channel';
                btn.addEventListener('click', () => {
                    const st = loadState();
                    if (!loc) return;
                    st.whitelistedChannels[loc.serverId] = (st.whitelistedChannels[loc.serverId] || []).filter(
                        (id) => id !== cid
                    );
                    saveState(st);
                    syncModalUI(true);
                });

                item.append(span, btn);
                channelsListEl.appendChild(item);
            });
        }
    }

    function syncModalUI(fullRender) {
        if (!modalOpen) return;
        const loc = parseUrl();
        const state = loadState();

        if (fullRender) {
            inBudget.value = state.settings.stareBudgetSec;
            inLockout.value = state.settings.lockoutMin;
            inSlow.value = state.settings.slowmodeSec;
            inPass.value = state.settings.passMin;
            renderLists(state, loc);
        }

        if (!loc) return;
        const now = Date.now();
        const isWatched = state.watchedServers.includes(loc.serverId);
        const wlList = state.whitelistedChannels[loc.serverId] || [];
        const isWhitelisted = wlList.includes(loc.channelId);
        const sState = getServerState(state, loc.serverId);
        const hasPass = sState.passUntil > now;
        const isLocked = isWatched && sState.lockoutUntil > now && !hasPass;

        watchBtn.textContent = isWatched ? 'Unblacklist Server' : 'Blacklist Server';
        watchBtn.className = isWatched ? 'dfg-btn dfg-btn-danger' : 'dfg-btn';

        wlBtn.textContent = isWhitelisted ? 'Remove Whitelist' : 'Whitelist Channel';
        wlBtn.disabled = !isWatched;

        resetBtn.disabled = !isWatched;

        holdBtn.textContent = hasPass
            ? `Pass Active (${formatTime((sState.passUntil - now) / 1000)})`
            : `Hold 5s for ${state.settings.passMin}m Pass`;
        holdBtn.disabled = !isWatched || hasPass;

        if (!isWatched) {
            statusLabel.textContent = 'Server';
            statusVal.textContent = 'Not Blacklisted';
        } else if (hasPass) {
            statusLabel.textContent = 'Emergency Pass';
            statusVal.textContent = `${formatTime((sState.passUntil - now) / 1000)} left`;
        } else if (isWhitelisted) {
            statusLabel.textContent = 'Channel';
            statusVal.textContent = 'Whitelisted';
        } else if (isLocked) {
            statusLabel.textContent = 'Locked Out';
            statusVal.textContent = `${formatTime((sState.lockoutUntil - now) / 1000)} left`;
        } else {
            const rem = Math.max(0, state.settings.stareBudgetSec - sState.stareUsedSec);
            statusLabel.textContent = 'Stare Budget';
            statusVal.textContent = `${formatTime(rem)} left`;
        }
    }

    // --- MAIN TICK LOOP (EVERY 500ms) ---
    setInterval(() => {
        const loc = parseUrl();
        if (!loc) {
            pill.style.display = 'none';
            clearChatEffects();
            return;
        }

        const state = loadState();

        // Silently cache readable server/channel names when visiting them
        const { serverName, channelName } = getCurrentNames();
        let namesUpdated = false;
        if (serverName && state.watchedServers.includes(loc.serverId) && state.serverNames[loc.serverId] !== serverName) {
            state.serverNames[loc.serverId] = serverName;
            namesUpdated = true;
        }
        const wlList = state.whitelistedChannels[loc.serverId] || [];
        if (channelName && wlList.includes(loc.channelId) && state.channelNames[loc.channelId] !== channelName) {
            state.channelNames[loc.channelId] = channelName;
            namesUpdated = true;
        }
        if (namesUpdated) saveState(state);

        const now = Date.now();
        const isWatched = state.watchedServers.includes(loc.serverId);

        pill.style.display = 'flex';
        positionPillNextToInbox();

        if (!isWatched) {
            pill.className = 'dfg-idle';
            pill.textContent = 'Focus Guard';
            clearChatEffects();
            syncModalUI(false);
            return;
        }

        const sState = getServerState(state, loc.serverId);
        const isWhitelisted = wlList.includes(loc.channelId);

        if (sState.lockoutUntil > 0 && now >= sState.lockoutUntil) {
            sState.lockoutUntil = 0;
            sState.stareUsedSec = 0;
            saveState(state);
        }

        const awayMs = now - (sState.lastSeenAt || now);
        if (sState.lockoutUntil === 0 && sState.stareUsedSec > 0 && awayMs >= state.settings.lockoutMin * 60 * 1000) {
            sState.stareUsedSec = 0;
            saveState(state);
        }

        const hasPass = sState.passUntil > now;
        const isLocked = sState.lockoutUntil > now && !hasPass;
        const slowRem = Math.ceil((sState.slowmodeUntil - now) / 1000);

        if (hasPass) {
            clearChatEffects();
            pill.className = 'dfg-pass';
            pill.textContent = `Pass: ${formatTime((sState.passUntil - now) / 1000)}`;
            syncModalUI(false);
            return;
        }

        if (isWhitelisted) {
            clearChatEffects();
            pill.className = 'dfg-safe';
            pill.textContent = 'Whitelisted';
            syncModalUI(false);
            return;
        }

        if (isLocked) {
            const remSec = (sState.lockoutUntil - now) / 1000;
            pill.className = 'dfg-lock';
            pill.textContent = `Locked: ${formatTime(remSec)}`;

            const chatEl = getChatContainer();
            if (chatEl) {
                chatEl.style.transition = 'filter 0.3s ease';
                chatEl.style.filter = 'blur(18px)';
                chatEl.style.pointerEvents = 'none';
                lastBlurredEl = chatEl;
                positionOverlay(chatEl);
            }

            overlayTimer.textContent = `Unlocks in ${formatTime(remSec)}`;
            jumpBtn.style.display = wlList.length > 0 ? 'inline-block' : 'none';
            syncModalUI(false);
            return;
        }

        if (!document.hidden && !modalOpen) {
            sState.stareUsedSec += 0.5;
            sState.lastSeenAt = now;
            if (sState.stareUsedSec >= state.settings.stareBudgetSec) {
                sState.lockoutUntil = now + state.settings.lockoutMin * 60 * 1000;
            }
            saveState(state);
        }

        const remStare = Math.max(0, state.settings.stareBudgetSec - sState.stareUsedSec);
        const chatEl = getChatContainer();

        if (chatEl) {
            chatEl.style.transition = 'filter 0.3s ease';
            chatEl.style.pointerEvents = '';
            if (remStare <= 10 && remStare > 0) {
                const blurPx = ((10 - remStare) / 10) * 6;
                chatEl.style.filter = `blur(${blurPx.toFixed(1)}px)`;
                lastBlurredEl = chatEl;
            } else {
                chatEl.style.filter = '';
            }
        }
        overlay.style.display = 'none';

        if (slowRem > 0) {
            pill.className = 'dfg-warn';
            pill.textContent = `Stare: ${formatTime(remStare)} | Type: ${slowRem}s`;
        } else if (remStare <= 10) {
            pill.className = 'dfg-warn';
            pill.textContent = `Wrapping up: ${formatTime(remStare)}`;
        } else {
            pill.className = '';
            pill.textContent = `Stare: ${formatTime(remStare)}`;
        }

        syncModalUI(false);
    }, 500);

    // --- TYPING SLOWMODE ---
    document.addEventListener(
        'keydown',
        (e) => {
            if (modalOpen) return;
            const loc = parseUrl();
            if (!loc) return;

            const isChatBox = e.target.closest('[data-slate-editor="true"]');
            if (!isChatBox) return;

            if (e.key === 'Enter' && !e.shiftKey) {
                const state = loadState();
                if (!state.watchedServers.includes(loc.serverId)) return;

                const wlList = state.whitelistedChannels[loc.serverId] || [];
                if (wlList.includes(loc.channelId)) return;

                const sState = getServerState(state, loc.serverId);
                const now = Date.now();
                if (sState.passUntil > now) return;

                if (sState.lockoutUntil > now) {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    return;
                }

                if (state.settings.slowmodeSec <= 0) return;

                if (sState.slowmodeUntil > now) {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                } else {
                    sState.slowmodeUntil = now + state.settings.slowmodeSec * 1000;
                    saveState(state);
                }
            }
        },
        true
    );
})();