(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const padRoot = $('padRoot');
  const connDot = $('connDot');
  const hudSlot = $('hudSlot');
  const hudModeTag = $('hudModeTag');
  const gyroBtn = $('gyroBtn');
  const recenterBtn = $('recenterBtn');
  const lockModeBtn = $('lockModeBtn');
  const studioBtn = $('studioBtn');
  const fsBtn = $('fsBtn');
  const overlayBanner = $('overlayBanner');
  const studioOverlay = $('studioOverlay');
  const themeBtn = $('themeBtn');

  // 1-Tap Console Native Dark / Crisp Light Matte Theme (saved in browser cache)
  const THEME_KEY = 'dsu_web_theme_v3';
  function applyTheme(mode) {
    document.documentElement.dataset.theme = mode;
    if (themeBtn) themeBtn.textContent = mode === 'dark' ? '☀' : '☾';
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', mode === 'dark' ? '#141820' : '#eef2f7');
    try { localStorage.setItem(THEME_KEY, mode); } catch {}
  }
  try { applyTheme(localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'); } catch { applyTheme('dark'); }
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    });
  }

  const isIOS = /iPad|iPhone|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  const CACHE_KEY = 'dsu_web_custom_presets_v2';
  const ACTIVE_CACHE_KEY = 'dsu_web_active_local_v2';
  const AUTHOR_KEY = 'dsu_web_author_v2';

  // ====== MULTI-LAYER iOS SAFARI ANTI-ZOOM / MULTI-TOUCH GESTURE GUARDS ======
  function isEditableUI(target) {
    return Boolean(target && target.closest && target.closest('.studio-overlay, input, select, textarea, .hud-bar'));
  }

  ['gesturestart', 'gesturechange', 'gestureend'].forEach((evtName) => {
    document.addEventListener(evtName, (e) => {
      e.preventDefault();
    }, { passive: false });
  });

  document.addEventListener('touchstart', (e) => {
    if (e.touches && e.touches.length > 1) {
      // Never allow 2-finger pinch-zoom anywhere on the controller
      if (!e.target.closest?.('.ed-canvas')) {
        e.preventDefault();
      } else if (e.touches.length > 1) {
        e.preventDefault();
      }
      return;
    }
    if (!isEditableUI(e.target)) {
      e.preventDefault();
    }
  }, { passive: false });

  document.addEventListener('touchmove', (e) => {
    if ((e.touches && e.touches.length > 1) || (typeof e.scale === 'number' && e.scale !== 1)) {
      e.preventDefault();
      return;
    }
    if (!isEditableUI(e.target)) {
      e.preventDefault();
    }
  }, { passive: false });

  let lastTouchEndAt = 0;
  document.addEventListener('touchend', (e) => {
    if (!isEditableUI(e.target)) {
      const now = performance.now();
      if (now - lastTouchEndAt < 320) {
        e.preventDefault();
      }
      lastTouchEndAt = now;
    }
  }, { passive: false });

  document.addEventListener('dblclick', (e) => {
    if (!isEditableUI(e.target)) {
      e.preventDefault();
    }
  }, { passive: false });

  document.addEventListener('wheel', (e) => {
    if (e.ctrlKey) e.preventDefault();
  }, { passive: false });

  // ====== STATE ======
  let ws = null;
  let assignedSlot = -1;
  let hostProfile = {
    id: 'wii_remote',
    name: 'Wii Remote',
    layout: 'wii_remote',
    orientation: 'portrait',
    motionEnabled: true,
    motionMode: 'full',
    gyroSensitivity: 1.0,
    gyroSensPitch: 1.0,
    gyroSensYaw: 1.0,
    gyroSensRoll: 1.0,
    accelSensitivity: 1.0,
    gyroDeadzone: 0.6,
    gyroSmoothing: 0.25,
    swapYawRoll: false,
    invertGyroPitch: false,
    invertGyroYaw: false,
    invertGyroRoll: false,
    invertStickY: false,
    gyroActivateMode: 'always',
    gyroActivateBtn: 'l2',
    autoDriftCal: true,
    shakeThreshold: 1.8,
    mouseAimSens: 1.0,
    rumbleEnabled: true,
    magicSwipe: false,
    buttonLockEnabled: false,
    touchPointerMode: 'ir',
  };
  let hostProfileMode = 'global';
  let localOverride = null; // when phone uses its own browser-cached / imported / edited profile
  let currentProfile = { ...hostProfile };
  let sharedVault = [];
  let isMuted = false;
  let lockModeActive = false;
  const lockedButtons = new Set();

  // Active button layers
  const touchButtons = new Set();
  const keyButtons = new Set();
  const hidButtons = new Set();

  // Sticks
  let touchLX = 0, touchLY = 0, touchRX = 0, touchRY = 0;
  let hidLX = 0, hidLY = 0, hidRX = 0, hidRY = 0;
  let hidL2 = 0, hidR2 = 0;

  // Touchpad / IR
  let touch1Active = false, touch1Id = 0, touch1X = 960, touch1Y = 470;
  let touch2Active = false, touch2Id = 1, touch2X = 960, touch2Y = 470;
  let touchIdSeq = 1;

  // IMU & Motion DSP
  let gyroListening = false;
  let gyroActive = false;
  let gyroToggleOn = true;
  let prevActivateBtnDown = false;
  let rawAccelX = 0, rawAccelY = -1.0, rawAccelZ = 0;
  let rawGyroPitch = 0, rawGyroYaw = 0, rawGyroRoll = 0;
  let accelX = 0, accelY = -1.0, accelZ = 0;
  let gyroPitch = 0, gyroYaw = 0, gyroRoll = 0;
  let smoothPitch = 0, smoothYaw = 0, smoothRoll = 0;
  let gyroBiasPitch = 0, gyroBiasYaw = 0, gyroBiasRoll = 0;
  let shakeActive = false;
  let shakePhase = 0;
  let batteryPct = 100;
  let lastInputSource = 'touch';
  let dirty = false;
  let lastSendAt = 0;
  let wakeLock = null;
  let bannerTimer = null;

  // Draft editor state
  let draftLayout = { orientation: 'landscape', items: [] };
  let selectedItemId = null;

  // Battery API
  if (navigator.getBattery) {
    navigator.getBattery().then((bat) => {
      const upd = () => { batteryPct = Math.round((bat.level || 1) * 100); };
      upd();
      bat.addEventListener('levelchange', upd);
    }).catch(() => {});
  }

  function showToast(msg, ms = 2200) {
    if (!msg) {
      if (!isMuted) overlayBanner.classList.add('hidden');
      return;
    }
    overlayBanner.textContent = msg;
    overlayBanner.classList.remove('hidden');
    clearTimeout(bannerTimer);
    if (ms > 0) {
      bannerTimer = setTimeout(() => {
        if (isMuted) {
          overlayBanner.textContent = 'Input di-Mute sementara oleh PC Host';
        } else {
          overlayBanner.classList.add('hidden');
        }
      }, ms);
    }
  }

  function normalizeProfile(p) {
    const out = { ...hostProfile, ...(p || {}) };
    out.gyroSensitivity = Number(out.gyroSensitivity) || 1.0;
    out.gyroSensPitch = Number(out.gyroSensPitch) || 1.0;
    out.gyroSensYaw = Number(out.gyroSensYaw) || 1.0;
    out.gyroSensRoll = Number(out.gyroSensRoll) || 1.0;
    out.accelSensitivity = Number(out.accelSensitivity) || 1.0;
    out.gyroDeadzone = Math.max(0, Number(out.gyroDeadzone) || 0);
    out.gyroSmoothing = Math.max(0, Math.min(0.9, Number(out.gyroSmoothing) || 0));
    out.mouseAimSens = Number(out.mouseAimSens) || 1.0;
    out.motionMode = out.motionMode || (out.motionEnabled ? 'full' : 'off');
    out.motionEnabled = out.motionMode !== 'off';
    out.gyroActivateMode = out.gyroActivateMode || 'always';
    out.gyroActivateBtn = out.gyroActivateBtn || 'l2';
    out.autoDriftCal = out.autoDriftCal !== false;
    return out;
  }

  // ====== BROWSER CACHE (localStorage) HELPERS ======
  function loadCachedPresets() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch { return []; }
  }
  function saveCachedPresets(list) {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(list)); } catch {}
  }
  function setActiveLocalPreset(prof) {
    localOverride = prof ? normalizeProfile(prof) : null;
    try {
      if (localOverride) localStorage.setItem(ACTIVE_CACHE_KEY, JSON.stringify(localOverride));
      else localStorage.removeItem(ACTIVE_CACHE_KEY);
    } catch {}
    recomputeEffectiveProfile();
    notifyHostLocalMode();
  }
  function loadActiveLocalOnBoot() {
    try {
      const raw = localStorage.getItem(ACTIVE_CACHE_KEY);
      if (raw) localOverride = normalizeProfile(JSON.parse(raw));
    } catch {}
  }

  // ====== SHARE CODE ENCODING / DECODING (DSU1:<base64url JSON>) ======
  function encodeShareCode(prof) {
    const clean = {
      v: 1,
      n: prof.name || 'Custom DSU',
      a: prof.authorDevice || getDefaultAuthor(),
      l: prof.layout || (prof.customLayout ? 'custom' : 'wii_remote'),
      o: prof.orientation || 'landscape',
      cl: prof.customLayout || null,
      mm: prof.motionMode || 'full',
      gs: prof.gyroSensitivity || 1,
      gp: prof.gyroSensPitch || 1,
      gy: prof.gyroSensYaw || 1,
      gr: prof.gyroSensRoll || 1,
      as: prof.accelSensitivity || 1,
      dz: prof.gyroDeadzone || 0,
      sm: prof.gyroSmoothing || 0,
      sy: Boolean(prof.swapYawRoll),
      ip: Boolean(prof.invertGyroPitch),
      iy: Boolean(prof.invertGyroYaw),
      ir: Boolean(prof.invertGyroRoll),
      isy: Boolean(prof.invertStickY),
      am: prof.gyroActivateMode || 'always',
      ab: prof.gyroActivateBtn || 'l2',
      ad: prof.autoDriftCal !== false,
      ms: prof.mouseAimSens || 1,
      rm: prof.rumbleEnabled !== false,
      lk: Boolean(prof.buttonLockEnabled),
      tp: prof.touchPointerMode || 'off',
    };
    const json = JSON.stringify(clean);
    const bytes = new TextEncoder().encode(json);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    const b64 = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return 'DSU1:' + b64;
  }

  function decodeShareCode(code) {
    const trimmed = String(code || '').trim();
    if (!trimmed.startsWith('DSU1:')) {
      throw new Error('Kode harus diawali dengan DSU1:');
    }
    let b64 = trimmed.slice(5).replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const c = JSON.parse(new TextDecoder().decode(bytes));
    return normalizeProfile({
      id: 'local_' + Date.now(),
      name: c.n || 'Imported Layout',
      authorDevice: c.a || 'Shared Code',
      layout: c.l || 'custom',
      orientation: c.o || 'landscape',
      customLayout: c.cl || null,
      motionMode: c.mm || 'full',
      motionEnabled: c.mm !== 'off',
      gyroSensitivity: c.gs ?? 1,
      gyroSensPitch: c.gp ?? 1,
      gyroSensYaw: c.gy ?? 1,
      gyroSensRoll: c.gr ?? 1,
      accelSensitivity: c.as ?? 1,
      gyroDeadzone: c.dz ?? 0.6,
      gyroSmoothing: c.sm ?? 0.25,
      swapYawRoll: Boolean(c.sy),
      invertGyroPitch: Boolean(c.ip),
      invertGyroYaw: Boolean(c.iy),
      invertGyroRoll: Boolean(c.ir),
      invertStickY: Boolean(c.isy),
      gyroActivateMode: c.am || 'always',
      gyroActivateBtn: c.ab || 'l2',
      autoDriftCal: c.ad !== false,
      mouseAimSens: c.ms ?? 1,
      rumbleEnabled: c.rm !== false,
      buttonLockEnabled: Boolean(c.lk),
      touchPointerMode: c.tp || 'off',
    });
  }

  function getDefaultAuthor() {
    try {
      const saved = localStorage.getItem(AUTHOR_KEY);
      if (saved) return saved;
    } catch {}
    if (/iPhone/i.test(navigator.userAgent)) return 'iPhone';
    if (/iPad/i.test(navigator.userAgent)) return 'iPad';
    if (/Android/i.test(navigator.userAgent)) return 'Android';
    return 'Browser';
  }

  // Check URL hash #cfg=DSU1:... for zero-friction link sharing!
  function checkUrlHashImport() {
    const h = window.location.hash || '';
    if (h.startsWith('#cfg=')) {
      try {
        const code = decodeURIComponent(h.slice(5));
        const prof = decodeShareCode(code);
        setActiveLocalPreset(prof);
        showToast(`Preset "${prof.name}" dimuat dari link!`, 3000);
        history.replaceState(null, '', window.location.pathname + window.location.search);
      } catch (err) {
        showToast('Link preset tidak valid: ' + err.message, 3000);
      }
    }
  }

  function recomputeEffectiveProfile() {
    const next = localOverride ? normalizeProfile(localOverride) : normalizeProfile(hostProfile);
    const prevKey = `${currentProfile.layout}|${currentProfile.touchPointerMode}|${currentProfile.magicSwipe}|${JSON.stringify(currentProfile.customLayout?.items || [])}`;
    currentProfile = next;
    const nextKey = `${currentProfile.layout}|${currentProfile.touchPointerMode}|${currentProfile.magicSwipe}|${JSON.stringify(currentProfile.customLayout?.items || [])}`;
    if (!padRoot.children.length || prevKey !== nextKey) {
      renderLayout();
    }
    updateHud();
  }

  function updateHud() {
    if (assignedSlot < 0) {
      hudSlot.textContent = localOverride ? `Offline • ${localOverride.name}` : 'Connecting...';
      connDot.className = 'conn-dot';
      return;
    }
    connDot.className = 'conn-dot ok';
    hudSlot.textContent = `P${assignedSlot + 1} • ${currentProfile.name}`;
    if (localOverride) {
      hudModeTag.textContent = 'Cache HP';
      hudModeTag.classList.remove('hidden');
    } else if (hostProfileMode === 'override') {
      hudModeTag.textContent = 'Custom PC';
      hudModeTag.classList.remove('hidden');
    } else {
      hudModeTag.classList.add('hidden');
    }

    lockModeBtn.classList.toggle('hidden', !currentProfile.buttonLockEnabled);
    lockModeBtn.classList.toggle('active', lockModeActive);
    lockModeBtn.textContent = lockModeActive ? '🔒 ON' : '🔓 Lock';

    if (!currentProfile.motionEnabled || currentProfile.motionMode === 'off') {
      gyroBtn.classList.add('hidden');
      recenterBtn.classList.add('hidden');
    } else if (!window.isSecureContext) {
      gyroBtn.classList.remove('hidden', 'pulse', 'ok');
      gyroBtn.textContent = 'HTTP';
      recenterBtn.classList.add('hidden');
    } else if (gyroActive) {
      gyroBtn.classList.remove('hidden', 'pulse');
      gyroBtn.classList.add('ok');
      gyroBtn.textContent = 'GYRO ON';
      recenterBtn.classList.remove('hidden');
    } else {
      gyroBtn.classList.remove('hidden', 'ok');
      gyroBtn.classList.add('pulse');
      gyroBtn.textContent = 'Aktifkan Gyro';
      recenterBtn.classList.add('hidden');
    }

    if (isMuted) showToast('Input di-Mute sementara oleh PC Host', 0);
  }

  // Wake Lock & Fullscreen
  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } catch {}
  }

  async function enterFullscreenAndOrient() {
    requestWakeLock();
    try {
      const el = document.documentElement;
      if (!document.fullscreenElement && !document.webkitFullscreenElement) {
        if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
        else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
      }
    } catch {}
    try {
      if (screen.orientation && screen.orientation.lock) {
        if (currentProfile.orientation === 'landscape') await screen.orientation.lock('landscape');
        else if (currentProfile.orientation === 'portrait') await screen.orientation.lock('portrait');
      }
    } catch {}
  }

  fsBtn.addEventListener('click', () => {
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    else enterFullscreenAndOrient();
  });

  lockModeBtn.addEventListener('click', () => {
    lockModeActive = !lockModeActive;
    if (!lockModeActive && lockedButtons.size > 0) {
      lockedButtons.clear();
      syncButtonVisuals();
      sendStateNow('touch');
    }
    updateHud();
  });

  // ====== ADVANCED IMU MOTION DSP (devicemotion + deviceorientation + Generic Sensor fallback) ======
  let motionSource = ''; // 'devicemotion' | 'orientation' | 'generic'
  let devMotionHasData = false;
  let devMotionHasRot = false;
  let gyroDeniedByUser = false;
  let lastOrientTs = 0;
  let prevOrientAlpha = null, prevOrientBeta = null, prevOrientGamma = null;
  let genericSensorsStarted = false;
  let sensorFallbackTimer = null;

  function getScreenAngle() {
    if (screen.orientation && typeof screen.orientation.angle === 'number') return screen.orientation.angle;
    return typeof window.orientation === 'number' ? ((window.orientation % 360) + 360) % 360 : 0;
  }

  function markGyroActive(src) {
    motionSource = src;
    if (!gyroActive) {
      gyroActive = true;
      updateHud();
      sendHello();
    }
  }

  function applyGyroSample(spitch, syaw, sroll) {
    rawGyroPitch = spitch;
    rawGyroYaw = syaw;
    rawGyroRoll = sroll;

    if (currentProfile.autoDriftCal) {
      if (Math.abs(rawGyroPitch - gyroBiasPitch) < 1.2 && Math.abs(rawGyroYaw - gyroBiasYaw) < 1.2 && Math.abs(rawGyroRoll - gyroBiasRoll) < 1.2) {
        gyroBiasPitch = gyroBiasPitch * 0.98 + rawGyroPitch * 0.02;
        gyroBiasYaw = gyroBiasYaw * 0.98 + rawGyroYaw * 0.02;
        gyroBiasRoll = gyroBiasRoll * 0.98 + rawGyroRoll * 0.02;
      }
    }

    const dp = rawGyroPitch - gyroBiasPitch;
    const dy = rawGyroYaw - gyroBiasYaw;
    const dr = rawGyroRoll - gyroBiasRoll;
    const alphaSmooth = Math.max(0.08, 1.0 - (currentProfile.gyroSmoothing || 0));
    smoothPitch = smoothPitch + (dp - smoothPitch) * alphaSmooth;
    smoothYaw = smoothYaw + (dy - smoothYaw) * alphaSmooth;
    smoothRoll = smoothRoll + (dr - smoothRoll) * alphaSmooth;

    gyroPitch = smoothPitch;
    gyroYaw = smoothYaw;
    gyroRoll = smoothRoll;
    dirty = true;
  }

  function handleDeviceMotion(ev) {
    const acc = ev.accelerationIncludingGravity;
    const rot = ev.rotationRate;
    const hasAcc = !!(acc && (acc.x != null || acc.y != null || acc.z != null));
    const hasRot = !!(rot && (rot.alpha != null || rot.beta != null || rot.gamma != null));
    if (!hasAcc && !hasRot) return;

    devMotionHasData = true;
    if (hasRot) devMotionHasRot = true;
    markGyroActive('devicemotion');

    const angle = getScreenAngle();
    const sign = isIOS ? -1.0 : 1.0;

    if (hasAcc) {
      const px = (acc.x || 0) * sign;
      const py = (acc.y || 0) * sign;
      const pz = (acc.z || 0) * sign;
      let sx = px, sy = py;
      if (angle === 90) { sx = -py; sy = px; }
      else if (angle === 270) { sx = py; sy = -px; }
      else if (angle === 180) { sx = -px; sy = -py; }
      rawAccelX = -sx / 9.80665;
      rawAccelY = -pz / 9.80665;
      rawAccelZ = sy / 9.80665;
      accelX = rawAccelX;
      accelY = rawAccelY;
      accelZ = rawAccelZ;
      dirty = true;
    }

    if (hasRot) {
      const beta = rot.beta || 0;
      const gamma = rot.gamma || 0;
      const alpha = rot.alpha || 0;
      let spitch = beta, sroll = gamma;
      if (angle === 90) { spitch = -gamma; sroll = beta; }
      else if (angle === 270) { spitch = gamma; sroll = -beta; }
      else if (angle === 180) { spitch = -beta; sroll = -gamma; }
      applyGyroSample(spitch, -alpha, sroll);
    }
  }

  function wrapAngleDelta(cur, prev) {
    let d = cur - prev;
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    return d;
  }

  function handleDeviceOrientation(ev) {
    if (ev.beta == null && ev.gamma == null && ev.alpha == null) return;
    const beta = ev.beta || 0;   // pitch [-180, 180]
    const gamma = ev.gamma || 0; // roll  [-90, 90]
    const alpha = ev.alpha || 0; // yaw   [0, 360]
    const now = performance.now();

    // If devicemotion isn't giving gravity/accel, synthesize tilt gravity vector from beta/gamma
    if (!devMotionHasData) {
      markGyroActive('orientation');
      const br = (beta * Math.PI) / 180;
      const gr = (gamma * Math.PI) / 180;
      const angle = getScreenAngle();
      let gx = Math.sin(gr) * Math.cos(br);
      let gy = Math.sin(br);
      const gz = Math.cos(gr) * Math.cos(br);
      let sx = gx, sy = gy;
      if (angle === 90) { sx = -gy; sy = gx; }
      else if (angle === 270) { sx = gy; sy = -gx; }
      else if (angle === 180) { sx = -gx; sy = -gy; }
      accelX = -sx;
      accelY = -gz;
      accelZ = sy;
      dirty = true;
    }

    // If devicemotion has no hardware rotationRate, derive deg/s from orientation delta
    if (!devMotionHasRot) {
      if (prevOrientAlpha !== null && lastOrientTs > 0) {
        const dt = Math.max(0.008, (now - lastOrientTs) / 1000);
        if (dt < 0.25) {
          const dBeta = wrapAngleDelta(beta, prevOrientBeta) / dt;
          const dGamma = wrapAngleDelta(gamma, prevOrientGamma) / dt;
          const dAlpha = wrapAngleDelta(alpha, prevOrientAlpha) / dt;
          const angle = getScreenAngle();
          let spitch = dBeta, sroll = dGamma;
          if (angle === 90) { spitch = -dGamma; sroll = dBeta; }
          else if (angle === 270) { spitch = dGamma; sroll = -dBeta; }
          else if (angle === 180) { spitch = -dBeta; sroll = -dGamma; }
          markGyroActive(devMotionHasData ? 'devicemotion' : 'orientation');
          applyGyroSample(spitch, -dAlpha, sroll);
        }
      }
      prevOrientAlpha = alpha;
      prevOrientBeta = beta;
      prevOrientGamma = gamma;
      lastOrientTs = now;
    }
  }

  function tryStartGenericSensors() {
    if (genericSensorsStarted || devMotionHasData) return;
    genericSensorsStarted = true;
    try {
      if (typeof window.Accelerometer === 'function') {
        const acc = new window.Accelerometer({ frequency: 60 });
        acc.addEventListener('reading', () => {
          if (devMotionHasData) return;
          markGyroActive('generic');
          const angle = getScreenAngle();
          const px = acc.x || 0, py = acc.y || 0, pz = acc.z || 0;
          let sx = px, sy = py;
          if (angle === 90) { sx = -py; sy = px; }
          else if (angle === 270) { sx = py; sy = -px; }
          else if (angle === 180) { sx = -px; sy = -py; }
          accelX = -sx / 9.80665;
          accelY = -pz / 9.80665;
          accelZ = sy / 9.80665;
          dirty = true;
        });
        acc.addEventListener('error', () => {});
        acc.start();
      }
    } catch {}
    try {
      if (typeof window.Gyroscope === 'function') {
        const gyr = new window.Gyroscope({ frequency: 60 });
        gyr.addEventListener('reading', () => {
          if (devMotionHasRot) return;
          markGyroActive('generic');
          const rad2deg = 180 / Math.PI;
          const beta = (gyr.x || 0) * rad2deg;
          const gamma = (gyr.y || 0) * rad2deg;
          const alpha = (gyr.z || 0) * rad2deg;
          const angle = getScreenAngle();
          let spitch = beta, sroll = gamma;
          if (angle === 90) { spitch = -gamma; sroll = beta; }
          else if (angle === 270) { spitch = gamma; sroll = -beta; }
          else if (angle === 180) { spitch = -beta; sroll = -gamma; }
          applyGyroSample(spitch, -alpha, sroll);
        });
        gyr.addEventListener('error', () => {});
        gyr.start();
      }
    } catch {}
  }

  async function enableGyro(fromUserGesture = false) {
    if (!window.isSecureContext) {
      if (fromUserGesture) showToast('Buka lewat HTTPS (toggle HTTPS di PC Host) agar Gyro HP aktif!', 3400);
      return;
    }
    try {
      // iOS 13+ requires requestPermission() to run FIRST inside a direct click/touchend gesture
      if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
        if (!fromUserGesture) return;
        const perm = await DeviceMotionEvent.requestPermission();
        if (perm !== 'granted') {
          gyroDeniedByUser = true;
          showToast('Izin Motion ditolak. Buka Pengaturan Safari → Motion & Orientation Access.', 3600);
          return;
        }
      }
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        if (fromUserGesture) {
          try { await DeviceOrientationEvent.requestPermission(); } catch {}
        }
      }
      if (!gyroListening) {
        window.addEventListener('devicemotion', handleDeviceMotion, { passive: true });
        window.addEventListener('deviceorientation', handleDeviceOrientation, { passive: true });
        gyroListening = true;
        if (fromUserGesture) showToast('Sensor Gyro/Motion aktif! Gerakkan HP untuk tes.', 2000);
      }
      clearTimeout(sensorFallbackTimer);
      sensorFallbackTimer = setTimeout(() => {
        if (!devMotionHasData) tryStartGenericSensors();
        if (!gyroActive && fromUserGesture) {
          showToast('Sensor belum mengirim data — pastikan izin Sensor Motion aktif di browser HP.', 3400);
        }
      }, 1200);
    } catch (err) {
      if (fromUserGesture) {
        showToast(`Gagal aktifkan Gyro: ${err?.message || 'izin ditolak browser'}`, 3200);
      }
    }
  }

  function recenterGyro() {
    gyroBiasPitch = rawGyroPitch;
    gyroBiasYaw = rawGyroYaw;
    gyroBiasRoll = rawGyroRoll;
    smoothPitch = smoothYaw = smoothRoll = 0;
    gyroPitch = gyroYaw = gyroRoll = 0;
    touch1X = 960;
    touch1Y = 470;
    dirty = true;
    sendStateNow('gyro');
  }

  gyroBtn.addEventListener('click', () => {
    if (gyroActive) {
      recenterGyro();
      enterFullscreenAndOrient();
    } else {
      // IMPORTANT: call enableGyro(true) BEFORE fullscreen so iOS Safari keeps the user gesture token!
      enableGyro(true);
    }
  });
  recenterBtn.addEventListener('click', recenterGyro);

  // Auto-request/unlock motion on first user tap on the controller if still idle
  document.addEventListener('touchend', () => {
    if (window.isSecureContext && currentProfile.motionEnabled && !gyroActive && !gyroDeniedByUser) {
      enableGyro(true);
    }
  }, { passive: true });

  if (window.isSecureContext && typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission !== 'function') {
    enableGyro(false);
  }

  // ====== STATE PACKING & TRANSMISSION ======
  function isPressed(btn) {
    return touchButtons.has(btn) || lockedButtons.has(btn) || keyButtons.has(btn) || hidButtons.has(btn);
  }

  function shouldEmitGyro() {
    const mMode = currentProfile.motionMode || 'full';
    if (!currentProfile.motionEnabled || mMode === 'off' || mMode === 'tilt_only' || mMode === 'shake_only') {
      return false;
    }
    const actMode = currentProfile.gyroActivateMode || 'always';
    if (actMode === 'always') return true;
    const down = isPressed(currentProfile.gyroActivateBtn || 'l2');
    if (actMode === 'hold') return down;
    if (actMode === 'toggle') {
      if (down && !prevActivateBtnDown) gyroToggleOn = !gyroToggleOn;
      prevActivateBtnDown = down;
      return gyroToggleOn;
    }
    return true;
  }

  function applyLocalMotionTuning(gp, gy, gr) {
    if (!localOverride) {
      // Host server already applies profile scaling when using host profile, so apply deadzone/activation here cleanly
      const dz = Number(currentProfile.gyroDeadzone || 0);
      if (Math.abs(gp) < dz) gp = 0;
      if (Math.abs(gy) < dz) gy = 0;
      if (Math.abs(gr) < dz) gr = 0;
      return [gp, gy, gr];
    }
    // When phone uses its own local cached/custom profile, apply its custom gyro tuning directly!
    if (currentProfile.swapYawRoll) { const tmp = gy; gy = gr; gr = tmp; }
    const dz = Number(currentProfile.gyroDeadzone || 0);
    if (Math.abs(gp) < dz) gp = 0;
    if (Math.abs(gy) < dz) gy = 0;
    if (Math.abs(gr) < dz) gr = 0;
    const m = Number(currentProfile.gyroSensitivity || 1);
    gp *= m * Number(currentProfile.gyroSensPitch || 1);
    gy *= m * Number(currentProfile.gyroSensYaw || 1);
    gr *= m * Number(currentProfile.gyroSensRoll || 1);
    if (currentProfile.invertGyroPitch) gp = -gp;
    if (currentProfile.invertGyroYaw) gy = -gy;
    if (currentProfile.invertGyroRoll) gr = -gr;
    return [gp, gy, gr];
  }

  function buildStatePayload() {
    let ax = accelX, ay = accelY, az = accelZ;
    let gp = gyroPitch, gy = gyroYaw, gr = gyroRoll;

    if (!shouldEmitGyro()) {
      gp = gy = gr = 0;
    } else {
      [gp, gy, gr] = applyLocalMotionTuning(gp, gy, gr);
    }
    if (!currentProfile.motionEnabled || currentProfile.motionMode === 'off' || currentProfile.motionMode === 'gyro_only') {
      ax = 0; ay = -1.0; az = 0;
    }

    if (shakeActive) {
      shakePhase += 0.95;
      const shakeMul = Number(currentProfile.accelSensitivity || 1);
      ax += Math.sin(shakePhase) * 2.4 * shakeMul;
      ay += Math.cos(shakePhase * 1.3) * 1.9 * shakeMul;
      az += Math.sin(shakePhase * 0.8) * 1.6 * shakeMul;
      gp += Math.sin(shakePhase) * 240;
    }

    const clamp = (v) => Math.max(-1, Math.min(1, v));
    const lyRaw = clamp(touchLY + hidLY);
    const ryRaw = clamp(touchRY + hidRY);
    return {
      dpadUp: isPressed('dpadUp'),
      dpadDown: isPressed('dpadDown'),
      dpadLeft: isPressed('dpadLeft'),
      dpadRight: isPressed('dpadRight'),
      cross: isPressed('cross'),
      circle: isPressed('circle'),
      square: isPressed('square'),
      triangle: isPressed('triangle'),
      l1: isPressed('l1'),
      r1: isPressed('r1'),
      l2: isPressed('l2'),
      r2: isPressed('r2'),
      l3: isPressed('l3'),
      r3: isPressed('r3'),
      share: isPressed('share'),
      options: isPressed('options'),
      home: isPressed('home'),
      touchBtn: isPressed('touchBtn') || shakeActive,
      lx: clamp(touchLX + hidLX),
      ly: localOverride && currentProfile.invertStickY ? -lyRaw : lyRaw,
      rx: clamp(touchRX + hidRX),
      ry: localOverride && currentProfile.invertStickY ? -ryRaw : ryRaw,
      l2Analog: Math.max(hidL2, isPressed('l2') ? 1 : 0),
      r2Analog: Math.max(hidR2, isPressed('r2') ? 1 : 0),
      touch1Active, touch1Id, touch1X: Math.round(touch1X), touch1Y: Math.round(touch1Y),
      touch2Active, touch2Id, touch2X: Math.round(touch2X), touch2Y: Math.round(touch2Y),
      accelX: Number(ax.toFixed(4)),
      accelY: Number(ay.toFixed(4)),
      accelZ: Number(az.toFixed(4)),
      gyroPitch: Number(gp.toFixed(2)),
      gyroYaw: Number(gy.toFixed(2)),
      gyroRoll: Number(gr.toFixed(2)),
    };
  }

  function sendStateNow(src) {
    if (src) lastInputSource = src;
    if (!isTransportReady()) return;
    lastSendAt = performance.now();
    dirty = false;
    sendWire({
      type: 'input',
      src: lastInputSource,
      gyroActive,
      batteryPct,
      state: buildStatePayload(),
    });
  }

  function updateMotionMonitorUI() {
    if (studioOverlay.classList.contains('hidden')) return;
    const setBar = (id, vid, val, max, unit) => {
      const bar = $(id);
      const vEl = $(vid);
      if (bar) bar.style.width = `${Math.max(4, Math.min(100, ((val + max) / (2 * max)) * 100))}%`;
      if (vEl) vEl.textContent = `${val.toFixed(unit === 'g' ? 2 : 0)}${unit}`;
    };
    setBar('mlAx', 'mlAxV', accelX, 2, 'g');
    setBar('mlAy', 'mlAyV', accelY, 2, 'g');
    setBar('mlAz', 'mlAzV', accelZ, 2, 'g');
    setBar('mlGp', 'mlGpV', gyroPitch, 200, '°/s');
    setBar('mlGy', 'mlGyV', gyroYaw, 200, '°/s');
    setBar('mlGr', 'mlGrV', gyroRoll, 200, '°/s');
  }

  function tickLoop() {
    pollPhysicalGamepads();
    updateMotionMonitorUI();
    const now = performance.now();
    if (isTransportReady()) {
      const minInterval = useSseFallback ? 22 : 16;
      if (shakeActive || (dirty && now - lastSendAt >= minInterval)) {
        sendStateNow(lastInputSource);
      }
    }
    requestAnimationFrame(tickLoop);
  }
  requestAnimationFrame(tickLoop);

  // ====== INTERACTIVE ELEMENT BUILDERS ======
  function hapticTap(ms = 10) {
    if (currentProfile.rumbleEnabled && navigator.vibrate) {
      try { navigator.vibrate(ms); } catch {}
    }
  }

  function syncButtonVisuals() {
    padRoot.querySelectorAll('[data-btn]').forEach((el) => {
      const k = el.dataset.btn;
      if (k === '_shake') { el.classList.toggle('pressed', shakeActive); return; }
      el.classList.toggle('pressed', isPressed(k));
      el.classList.toggle('locked', lockedButtons.has(k));
    });
    padRoot.querySelectorAll('.dpad-wrap').forEach((dpad) => {
      dpad.querySelector('.dpad-up')?.classList.toggle('on', isPressed('dpadUp'));
      dpad.querySelector('.dpad-down')?.classList.toggle('on', isPressed('dpadDown'));
      dpad.querySelector('.dpad-left')?.classList.toggle('on', isPressed('dpadLeft'));
      dpad.querySelector('.dpad-right')?.classList.toggle('on', isPressed('dpadRight'));
    });
  }

  function makeBtn(btnKey, label, extraClass = '', magicOpts = null) {
    const el = document.createElement('div');
    el.className = `cbtn ${extraClass}`;
    el.dataset.btn = btnKey;
    el.innerHTML = label;

    let activePtr = null;
    let startX = 0;
    let magicTriggered = null;

    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      requestWakeLock();
      if (activePtr !== null) return;
      activePtr = e.pointerId;
      startX = e.clientX;
      try { el.setPointerCapture(e.pointerId); } catch {}

      if (btnKey === '_shake') {
        shakeActive = true;
        hapticTap(20);
        syncButtonVisuals();
        sendStateNow('touch');
        return;
      }
      if (lockModeActive && currentProfile.buttonLockEnabled) {
        if (lockedButtons.has(btnKey)) lockedButtons.delete(btnKey);
        else lockedButtons.add(btnKey);
        hapticTap(16);
        syncButtonVisuals();
        sendStateNow('touch');
        return;
      }
      touchButtons.add(btnKey);
      hapticTap(10);
      syncButtonVisuals();
      sendStateNow('touch');
    });

    el.addEventListener('pointermove', (e) => {
      if (activePtr !== e.pointerId || !magicOpts || (!currentProfile.magicSwipe && !magicOpts.force)) return;
      const dx = e.clientX - startX;
      const next = dx > 28 ? magicOpts.right : (dx < -28 ? magicOpts.left : null);
      if (next !== magicTriggered) {
        if (magicTriggered) touchButtons.delete(magicTriggered);
        magicTriggered = next;
        if (magicTriggered) { touchButtons.add(magicTriggered); hapticTap(12); }
        syncButtonVisuals();
        sendStateNow('touch');
      }
    });

    const release = (e) => {
      if (activePtr !== e.pointerId) return;
      activePtr = null;
      if (btnKey === '_shake') shakeActive = false;
      else touchButtons.delete(btnKey);
      if (magicTriggered) { touchButtons.delete(magicTriggered); magicTriggered = null; }
      syncButtonVisuals();
      sendStateNow('touch');
    };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    return el;
  }

  function makeDPad() {
    const wrap = document.createElement('div');
    wrap.className = 'dpad-wrap';
    wrap.innerHTML = `
      <div class="dpad-petal dpad-up">▲</div>
      <div class="dpad-petal dpad-down">▼</div>
      <div class="dpad-petal dpad-left">◀</div>
      <div class="dpad-petal dpad-right">▶</div>
    `;
    let ptrId = null;
    const clearDir = () => {
      touchButtons.delete('dpadUp');
      touchButtons.delete('dpadDown');
      touchButtons.delete('dpadLeft');
      touchButtons.delete('dpadRight');
    };
    const evalPoint = (clientX, clientY) => {
      const r = wrap.getBoundingClientRect();
      const dx = (clientX - (r.left + r.width / 2)) / (r.width / 2);
      const dy = (clientY - (r.top + r.height / 2)) / (r.height / 2);
      clearDir();
      if (Math.hypot(dx, dy) > 0.18) {
        const ang = Math.atan2(dy, dx) * (180 / Math.PI);
        if (ang >= -157.5 && ang <= -22.5) touchButtons.add('dpadUp');
        if (ang >= 22.5 && ang <= 157.5) touchButtons.add('dpadDown');
        if (ang >= 112.5 || ang <= -112.5) touchButtons.add('dpadLeft');
        if (ang >= -67.5 && ang <= 67.5) touchButtons.add('dpadRight');
      }
      syncButtonVisuals();
      sendStateNow('touch');
    };
    wrap.addEventListener('pointerdown', (e) => {
      e.preventDefault(); requestWakeLock();
      ptrId = e.pointerId;
      try { wrap.setPointerCapture(e.pointerId); } catch {}
      hapticTap(10);
      evalPoint(e.clientX, e.clientY);
    });
    wrap.addEventListener('pointermove', (e) => { if (ptrId === e.pointerId) evalPoint(e.clientX, e.clientY); });
    const end = (e) => {
      if (ptrId !== e.pointerId) return;
      ptrId = null; clearDir(); syncButtonVisuals(); sendStateNow('touch');
    };
    wrap.addEventListener('pointerup', end);
    wrap.addEventListener('pointercancel', end);
    return wrap;
  }

  function makeStick(side = 'left') {
    const zone = document.createElement('div');
    zone.className = 'stick-zone';
    const nub = document.createElement('div');
    nub.className = 'stick-nub';
    nub.textContent = side === 'left' ? 'L' : 'R';
    zone.appendChild(nub);

    const clickKey = side === 'left' ? 'l3' : 'r3';
    let ptrId = null;
    let lastTapAt = 0;
    let latchedClick = false;

    const setAxis = (x, y) => {
      if (side === 'left') { touchLX = x; touchLY = y; }
      else { touchRX = x; touchRY = y; }
      dirty = true;
    };
    const updateStick = (clientX, clientY) => {
      const r = zone.getBoundingClientRect();
      const maxR = r.width * 0.36;
      let dx = clientX - (r.left + r.width / 2);
      let dy = clientY - (r.top + r.height / 2);
      const dist = Math.hypot(dx, dy);
      if (dist > maxR) { dx = (dx / dist) * maxR; dy = (dy / dist) * maxR; }
      nub.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
      const nx = dx / maxR;
      const ny = -dy / maxR;
      setAxis(Math.abs(nx) < 0.06 ? 0 : nx, Math.abs(ny) < 0.06 ? 0 : ny);
    };

    zone.addEventListener('pointerdown', (e) => {
      e.preventDefault(); requestWakeLock();
      ptrId = e.pointerId;
      try { zone.setPointerCapture(e.pointerId); } catch {}
      const now = performance.now();
      if (now - lastTapAt < 450) {
        latchedClick = true;
        touchButtons.add(clickKey);
        zone.classList.add('l3-on');
        hapticTap(18);
      }
      lastTapAt = now;
      updateStick(e.clientX, e.clientY);
      sendStateNow('touch');
    });
    zone.addEventListener('pointermove', (e) => { if (ptrId === e.pointerId) updateStick(e.clientX, e.clientY); });
    const end = (e) => {
      if (ptrId !== e.pointerId) return;
      ptrId = null;
      nub.style.transform = 'translate(0px, 0px)';
      setAxis(0, 0);
      if (latchedClick) { latchedClick = false; touchButtons.delete(clickKey); zone.classList.remove('l3-on'); }
      sendStateNow('touch');
    };
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);
    return zone;
  }

  function makeTouchpad(label = 'Touchpad / IR') {
    const pad = document.createElement('div');
    pad.className = 'touchpad';
    pad.innerHTML = `<span>${label}</span><div class="touch-cursor"></div>`;
    const cursor = pad.querySelector('.touch-cursor');
    const pointers = new Map();

    const syncTouches = () => {
      const list = Array.from(pointers.values());
      if (list[0]) {
        touch1Active = true; touch1Id = list[0].id; touch1X = list[0].x; touch1Y = list[0].y;
        cursor.style.left = `${(list[0].x / 1919) * 100}%`;
        cursor.style.top = `${(list[0].y / 941) * 100}%`;
        pad.classList.add('active');
      } else {
        touch1Active = false; pad.classList.remove('active');
      }
      if (list[1]) {
        touch2Active = true; touch2Id = list[1].id; touch2X = list[1].x; touch2Y = list[1].y;
      } else {
        touch2Active = false;
      }
      dirty = true;
    };
    const toCoords = (e) => {
      const r = pad.getBoundingClientRect();
      return {
        x: Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))) * 1919),
        y: Math.round(Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height))) * 941),
      };
    };
    pad.addEventListener('pointerdown', (e) => {
      e.preventDefault(); try { pad.setPointerCapture(e.pointerId); } catch {}
      const c = toCoords(e);
      pointers.set(e.pointerId, { id: (touchIdSeq++) & 0x7f, x: c.x, y: c.y });
      syncTouches(); sendStateNow('touch');
    });
    pad.addEventListener('pointermove', (e) => {
      const entry = pointers.get(e.pointerId);
      if (!entry) return;
      const c = toCoords(e); entry.x = c.x; entry.y = c.y;
      syncTouches();
    });
    const end = (e) => {
      if (!pointers.delete(e.pointerId)) return;
      syncTouches(); sendStateNow('touch');
    };
    pad.addEventListener('pointerup', end);
    pad.addEventListener('pointercancel', end);
    return pad;
  }

  function makeDiamond(topDef, rightDef, bottomDef, leftDef) {
    const d = document.createElement('div');
    d.className = 'diamond';
    d.append(
      makeBtn(topDef[0], topDef[1], `d-top ${topDef[2] || ''}`, topDef[3]),
      makeBtn(rightDef[0], rightDef[1], `d-right ${rightDef[2] || ''}`, rightDef[3]),
      makeBtn(bottomDef[0], bottomDef[1], `d-bottom ${bottomDef[2] || ''}`, bottomDef[3]),
      makeBtn(leftDef[0], leftDef[1], `d-left ${leftDef[2] || ''}`, leftDef[3]),
    );
    return d;
  }

  const HOME_SVG = `<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M12 3l9 8h-3v9h-5v-6h-2v6H6v-9H3l9-8z"/></svg>`;

  // ====== LAYOUT TEMPLATES (percentage-based, for Custom Layout Editor!) ======
  function getTemplateItems(name) {
    switch (name) {
      case 'wii_remote':
        return {
          orientation: 'portrait',
          items: [
            { id: 'dp', type: 'dpad', label: 'D-Pad', x: 30, y: 24, w: 38, h: 24 },
            { id: 'a', type: 'btn', bind: 'cross', label: 'A', x: 74, y: 24, w: 24, h: 15, shape: 'circle', color: 'purple' },
            { id: 'b', type: 'btn', bind: 'square', label: 'B', x: 50, y: 44, w: 78, h: 11, shape: 'pill' },
            { id: 'p', type: 'btn', bind: 'options', label: '+', x: 24, y: 58, w: 14, h: 9, shape: 'mini' },
            { id: 'h', type: 'btn', bind: 'home', label: 'HOME', x: 50, y: 58, w: 15, h: 9, shape: 'mini', color: 'mint' },
            { id: 'm', type: 'btn', bind: 'share', label: '−', x: 76, y: 58, w: 14, h: 9, shape: 'mini' },
            { id: 'ir', type: 'touchpad', label: 'IR Pointer', x: 39, y: 71, w: 56, h: 9 },
            { id: 'sk', type: 'shake', label: 'SHAKE', x: 80, y: 71, w: 22, h: 9, shape: 'pill' },
            { id: 'b2', type: 'btn', bind: 'circle', label: '2', x: 30, y: 86, w: 22, h: 13, shape: 'circle' },
            { id: 'b1', type: 'btn', bind: 'triangle', label: '1', x: 70, y: 86, w: 22, h: 13, shape: 'circle' },
          ],
        };
      case 'wii_sideways':
        return {
          orientation: 'landscape',
          items: [
            { id: 'b', type: 'btn', bind: 'square', label: 'B', x: 14, y: 14, w: 18, h: 15, shape: 'shoulder' },
            { id: 'sk', type: 'shake', label: 'SHAKE', x: 86, y: 14, w: 18, h: 15, shape: 'shoulder', color: 'purple' },
            { id: 'dp', type: 'dpad', label: 'D-Pad', x: 18, y: 60, w: 22, h: 48 },
            { id: 'm', type: 'btn', bind: 'share', label: '−', x: 42, y: 52, w: 8, h: 15, shape: 'mini' },
            { id: 'h', type: 'btn', bind: 'home', label: 'H', x: 50, y: 52, w: 8, h: 15, shape: 'mini', color: 'mint' },
            { id: 'p', type: 'btn', bind: 'options', label: '+', x: 58, y: 52, w: 8, h: 15, shape: 'mini' },
            { id: 'a', type: 'btn', bind: 'cross', label: 'A', x: 50, y: 74, w: 15, h: 16, shape: 'pill' },
            { id: 'b1', type: 'btn', bind: 'triangle', label: '1', x: 76, y: 64, w: 12, h: 28, shape: 'circle' },
            { id: 'b2', type: 'btn', bind: 'circle', label: '2', x: 90, y: 56, w: 12, h: 28, shape: 'circle', color: 'purple' },
          ],
        };
      case 'wii_nunchuk':
        return {
          orientation: 'portrait',
          items: [
            { id: 'c', type: 'btn', bind: 'l1', label: 'C', x: 28, y: 20, w: 38, h: 14, shape: 'pill' },
            { id: 'z', type: 'btn', bind: 'l2', label: 'Z', x: 72, y: 20, w: 38, h: 14, shape: 'pill', color: 'purple' },
            { id: 'ls', type: 'stick_l', label: 'L-Stick', x: 50, y: 52, w: 48, h: 28 },
            { id: 'sk', type: 'shake', label: 'SHAKE', x: 50, y: 80, w: 58, h: 11, shape: 'pill' },
          ],
        };
      case 'joycon_left':
        return {
          orientation: 'portrait',
          items: [
            { id: 'zl', type: 'btn', bind: 'l2', label: 'ZL', x: 28, y: 12, w: 38, h: 10, shape: 'pill', color: 'purple' },
            { id: 'l', type: 'btn', bind: 'l1', label: 'L', x: 72, y: 12, w: 38, h: 10, shape: 'pill' },
            { id: 'ls', type: 'stick_l', label: 'L-Stick', x: 36, y: 36, w: 46, h: 24 },
            { id: 'up', type: 'btn', bind: 'dpadUp', label: '▲', x: 36, y: 60, w: 18, h: 10, shape: 'circle', magicL: 'l2', magicR: 'l1' },
            { id: 'rt', type: 'btn', bind: 'dpadRight', label: '▶', x: 54, y: 71, w: 18, h: 10, shape: 'circle' },
            { id: 'dn', type: 'btn', bind: 'dpadDown', label: '▼', x: 36, y: 82, w: 18, h: 10, shape: 'circle' },
            { id: 'lt', type: 'btn', bind: 'dpadLeft', label: '◀', x: 18, y: 71, w: 18, h: 10, shape: 'circle' },
            { id: 'm', type: 'btn', bind: 'share', label: '−', x: 84, y: 28, w: 16, h: 8, shape: 'mini' },
            { id: 'p', type: 'btn', bind: 'options', label: '+', x: 84, y: 40, w: 16, h: 8, shape: 'mini' },
            { id: 'sl', type: 'btn', bind: 'r1', label: 'SL', x: 84, y: 58, w: 18, h: 14, shape: 'pill', color: 'purple' },
            { id: 'sr', type: 'btn', bind: 'r2', label: 'SR', x: 84, y: 78, w: 18, h: 14, shape: 'pill', color: 'purple' },
          ],
        };
      case 'joycon_right':
        return {
          orientation: 'portrait',
          items: [
            { id: 'r', type: 'btn', bind: 'r1', label: 'R', x: 28, y: 12, w: 38, h: 10, shape: 'pill' },
            { id: 'zr', type: 'btn', bind: 'r2', label: 'ZR', x: 72, y: 12, w: 38, h: 10, shape: 'pill', color: 'purple' },
            { id: 'bx', type: 'btn', bind: 'triangle', label: 'X', x: 64, y: 28, w: 18, h: 10, shape: 'circle', magicL: 'r1', magicR: 'r2' },
            { id: 'ba', type: 'btn', bind: 'circle', label: 'A', x: 82, y: 39, w: 18, h: 10, shape: 'circle', color: 'purple' },
            { id: 'bb', type: 'btn', bind: 'cross', label: 'B', x: 64, y: 50, w: 18, h: 10, shape: 'circle' },
            { id: 'by', type: 'btn', bind: 'square', label: 'Y', x: 46, y: 39, w: 18, h: 10, shape: 'circle' },
            { id: 'rs', type: 'stick_r', label: 'R-Stick', x: 64, y: 74, w: 46, h: 24 },
            { id: 'p', type: 'btn', bind: 'options', label: '+', x: 16, y: 28, w: 16, h: 8, shape: 'mini' },
            { id: 'h', type: 'btn', bind: 'home', label: 'HOME', x: 16, y: 40, w: 16, h: 8, shape: 'mini', color: 'mint' },
            { id: 'sl', type: 'btn', bind: 'l1', label: 'SL', x: 16, y: 58, w: 18, h: 14, shape: 'pill', color: 'purple' },
            { id: 'sr', type: 'btn', bind: 'l2', label: 'SR', x: 16, y: 78, w: 18, h: 14, shape: 'pill', color: 'purple' },
          ],
        };
      case 'wii_combo':
        return {
          orientation: 'landscape',
          items: [
            { id: 'z', type: 'btn', bind: 'l2', label: 'Z', x: 10, y: 12, w: 13, h: 15, shape: 'shoulder', color: 'purple' },
            { id: 'c', type: 'btn', bind: 'l1', label: 'C', x: 24, y: 12, w: 12, h: 15, shape: 'shoulder' },
            { id: 'sk', type: 'shake', label: 'SHAKE', x: 75, y: 12, w: 14, h: 15, shape: 'shoulder' },
            { id: 'b', type: 'btn', bind: 'square', label: 'B', x: 90, y: 12, w: 13, h: 15, shape: 'shoulder', color: 'purple' },
            { id: 'ls', type: 'stick_l', label: 'L', x: 14, y: 46, w: 17, h: 36 },
            { id: 'dp', type: 'dpad', label: 'D-Pad', x: 28, y: 74, w: 18, h: 38 },
            { id: 'm', type: 'btn', bind: 'share', label: '−', x: 42, y: 36, w: 7, h: 14, shape: 'mini' },
            { id: 'h', type: 'btn', bind: 'home', label: 'H', x: 50, y: 36, w: 7, h: 14, shape: 'mini', color: 'mint' },
            { id: 'p', type: 'btn', bind: 'options', label: '+', x: 58, y: 36, w: 7, h: 14, shape: 'mini' },
            { id: 'ir', type: 'touchpad', label: 'IR', x: 50, y: 64, w: 18, h: 24 },
            { id: 'b1', type: 'btn', bind: 'triangle', label: '1', x: 84, y: 36, w: 10, h: 22, shape: 'circle' },
            { id: 'ba', type: 'btn', bind: 'cross', label: 'A', x: 92, y: 54, w: 10, h: 22, shape: 'circle', color: 'purple' },
            { id: 'b2', type: 'btn', bind: 'circle', label: '2', x: 84, y: 72, w: 10, h: 22, shape: 'circle' },
            { id: 'bb', type: 'btn', bind: 'square', label: 'B', x: 76, y: 54, w: 10, h: 22, shape: 'circle' },
          ],
        };
      case 'blank':
        return { orientation: 'landscape', items: [] };
      default: // dual-stick ergonomic landscape template (works beautifully on 21:9!)
        return {
          orientation: 'landscape',
          items: [
            { id: 'l2', type: 'btn', bind: 'l2', label: name === 'xbox_360' ? 'LT' : (name === 'ds4' ? 'L2' : 'ZL'), x: 10, y: 12, w: 13, h: 15, shape: 'shoulder', color: 'purple' },
            { id: 'l1', type: 'btn', bind: 'l1', label: name === 'xbox_360' ? 'LB' : (name === 'ds4' ? 'L1' : 'L'), x: 24, y: 12, w: 12, h: 15, shape: 'shoulder' },
            { id: 'r1', type: 'btn', bind: 'r1', label: name === 'xbox_360' ? 'RB' : (name === 'ds4' ? 'R1' : 'R'), x: 76, y: 12, w: 12, h: 15, shape: 'shoulder' },
            { id: 'r2', type: 'btn', bind: 'r2', label: name === 'xbox_360' ? 'RT' : (name === 'ds4' ? 'R2' : 'ZR'), x: 90, y: 12, w: 13, h: 15, shape: 'shoulder', color: 'purple' },
            { id: 'ls', type: 'stick_l', label: 'L', x: 14, y: 46, w: 17, h: 36 },
            { id: 'dp', type: 'dpad', label: 'D-Pad', x: 28, y: 74, w: 18, h: 38 },
            { id: 'rs', type: 'stick_r', label: 'R', x: 72, y: 74, w: 17, h: 36 },
            { id: 'by', type: 'btn', bind: 'triangle', label: name === 'ds4' ? '△' : (name === 'xbox_360' ? 'Y' : 'X'), x: 86, y: 34, w: 9, h: 20, shape: 'circle', color: name === 'xbox_360' ? 'amber' : 'default' },
            { id: 'ba', type: 'btn', bind: 'circle', label: name === 'ds4' ? '○' : (name === 'xbox_360' ? 'B' : 'A'), x: 93, y: 49, w: 9, h: 20, shape: 'circle', color: name === 'xbox_360' ? 'red' : 'purple' },
            { id: 'bb', type: 'btn', bind: 'cross', label: name === 'ds4' ? '×' : (name === 'xbox_360' ? 'A' : 'B'), x: 86, y: 64, w: 9, h: 20, shape: 'circle', color: name === 'xbox_360' ? 'green' : 'default' },
            { id: 'bx', type: 'btn', bind: 'square', label: name === 'ds4' ? '□' : (name === 'xbox_360' ? 'X' : 'Y'), x: 79, y: 49, w: 9, h: 20, shape: 'circle', color: name === 'xbox_360' ? 'blue' : 'default' },
            { id: 'm', type: 'btn', bind: 'share', label: '−', x: 42, y: 36, w: 7, h: 14, shape: 'mini' },
            { id: 'h', type: 'btn', bind: 'home', label: 'H', x: 50, y: 36, w: 7, h: 14, shape: 'mini', color: 'mint' },
            { id: 'p', type: 'btn', bind: 'options', label: '+', x: 58, y: 36, w: 7, h: 14, shape: 'mini' },
            { id: 'tp', type: 'touchpad', label: name === 'wii_combo' ? 'IR' : 'Touch', x: 50, y: 62, w: 18, h: 24 },
          ],
        };
    }
  }

  // ====== LAYOUT RENDERER ======
  function renderCustomLayout(def) {
    const canvas = document.createElement('div');
    const isPort = (def.orientation || currentProfile.orientation) === 'portrait';
    canvas.className = `custom-canvas ${isPort ? 'orient-portrait' : 'orient-landscape'}`;
    for (const item of def.items || []) {
      const box = document.createElement('div');
      box.className = 'custom-item';
      box.style.left = `${item.x}%`;
      box.style.top = `${item.y}%`;
      box.style.width = `${item.w}%`;
      box.style.height = `${item.h}%`;
      if (item.opacity && item.opacity < 1) box.style.opacity = String(item.opacity);

      let el;
      const clr = item.color && item.color !== 'default' ? (item.color === 'purple' ? 'purple' : `clr-${item.color}`) : '';
      const shp = item.shape === 'pill' ? 'pill' : (item.shape === 'shoulder' ? 'shoulder' : (item.shape === 'mini' ? 'mini' : ''));
      if (item.type === 'dpad') el = makeDPad();
      else if (item.type === 'stick_l') el = makeStick('left');
      else if (item.type === 'stick_r') el = makeStick('right');
      else if (item.type === 'touchpad') el = makeTouchpad(item.label || 'Touch');
      else if (item.type === 'shake') el = makeBtn('_shake', item.label || 'SHAKE', `pill ${clr}`);
      else {
        const magic = (item.magicL || item.magicR) ? { force: true, left: item.magicL, right: item.magicR } : null;
        el = makeBtn(item.bind || 'cross', item.label === 'HOME' ? HOME_SVG : (item.label || 'A'), `${shp} ${clr}`, magic);
      }
      box.appendChild(el);
      canvas.appendChild(box);
    }
    padRoot.appendChild(canvas);
  }

  function renderLayout() {
    padRoot.innerHTML = '';
    touchButtons.clear();
    lockedButtons.clear();
    touchLX = touchLY = touchRX = touchRY = 0;

    if (currentProfile.layout === 'custom' && currentProfile.customLayout && Array.isArray(currentProfile.customLayout.items)) {
      renderCustomLayout(currentProfile.customLayout);
      return;
    }

    const layout = currentProfile.layout || 'wii_remote';

    if (layout === 'wii_remote') {
      const box = document.createElement('div');
      box.className = 'layout-wii-remote';
      const top = document.createElement('div');
      top.className = 'wii-top';
      top.append(makeDPad(), makeBtn('cross', 'A', 'purple wii-a'));
      const mid = document.createElement('div');
      mid.className = 'wii-mid';
      mid.append(makeBtn('options', '+', 'mini'), makeBtn('home', HOME_SVG, 'mini home-btn'), makeBtn('share', '−', 'mini'));
      const irRow = document.createElement('div');
      irRow.className = 'wii-ir-row';
      if (currentProfile.touchPointerMode !== 'off') irRow.append(makeTouchpad('IR Pointer'));
      irRow.append(makeBtn('_shake', 'SHAKE', 'pill wii-shake-btn'));
      const bot = document.createElement('div');
      bot.className = 'wii-bottom';
      bot.append(makeBtn('circle', '2', 'wii-12'), makeBtn('triangle', '1', 'wii-12'));
      box.append(top, makeBtn('square', 'B', 'pill wii-b'), mid, irRow, bot);
      padRoot.appendChild(box);
      return;
    }

    if (layout === 'wii_nunchuk') {
      const box = document.createElement('div');
      box.className = 'layout-wii-nunchuk';
      const top = document.createElement('div');
      top.className = 'nunchuk-top';
      top.append(makeBtn('l1', 'C', 'pill'), makeBtn('l2', 'Z', 'purple pill'));
      const shake = makeBtn('_shake', 'SHAKE NUNCHUK', 'pill wii-shake-btn');
      shake.style.width = '72%';
      box.append(top, makeStick('left'), shake);
      padRoot.appendChild(box);
      return;
    }

    if (layout === 'joycon_left') {
      const box = document.createElement('div');
      box.className = 'layout-joycon';
      const top = document.createElement('div');
      top.className = 'jc-top';
      top.append(makeBtn('l2', 'ZL', 'purple pill'), makeBtn('l1', 'L', 'pill'));
      const mid = document.createElement('div');
      mid.className = 'jc-mid';
      const main = document.createElement('div');
      main.className = 'jc-main';
      main.append(
        makeStick('left'),
        makeDiamond(['dpadUp', '▲', '', { left: 'l2', right: 'l1' }], ['dpadRight', '▶', ''], ['dpadDown', '▼', '', { left: 'r1', right: 'r2' }], ['dpadLeft', '◀', '']),
      );
      if (currentProfile.magicSwipe) {
        const hint = document.createElement('div');
        hint.className = 'magic-hint';
        hint.textContent = 'Magic: geser ▲ kiri=ZL kanan=L';
        main.append(hint);
      }
      const rail = document.createElement('div');
      rail.className = 'jc-rail';
      rail.append(makeBtn('share', '−', 'mini'), makeBtn('options', '+', 'mini'), makeBtn('r1', 'SL', 'purple sl-btn'), makeBtn('r2', 'SR', 'purple sl-btn'));
      mid.append(main, rail);
      box.append(top, mid);
      padRoot.appendChild(box);
      return;
    }

    if (layout === 'joycon_right') {
      const box = document.createElement('div');
      box.className = 'layout-joycon';
      const top = document.createElement('div');
      top.className = 'jc-top';
      top.append(makeBtn('r1', 'R', 'pill'), makeBtn('r2', 'ZR', 'purple pill'));
      const mid = document.createElement('div');
      mid.className = 'jc-mid';
      const rail = document.createElement('div');
      rail.className = 'jc-rail';
      rail.append(makeBtn('options', '+', 'mini'), makeBtn('home', HOME_SVG, 'mini home-btn'), makeBtn('l1', 'SL', 'purple sl-btn'), makeBtn('l2', 'SR', 'purple sl-btn'));
      const main = document.createElement('div');
      main.className = 'jc-main';
      main.append(makeDiamond(['triangle', 'X', '', { left: 'r1', right: 'r2' }], ['circle', 'A', 'purple'], ['cross', 'B', ''], ['square', 'Y', '']), makeStick('right'));
      mid.append(rail, main);
      box.append(top, mid);
      padRoot.appendChild(box);
      return;
    }

    // Ergonomic Landscape Dual-Hand Shell (tuned specifically for 21:9, 20:9, 16:9!)
    const shell = document.createElement('div');
    shell.className = 'layout-land';
    const shoulders = document.createElement('div');
    shoulders.className = 'land-shoulders';
    const sLeft = document.createElement('div');
    sLeft.className = 'shoulder-group';
    const sRight = document.createElement('div');
    sRight.className = 'shoulder-group';
    const body = document.createElement('div');
    body.className = 'land-body';
    const leftSide = document.createElement('div');
    leftSide.className = 'land-side';
    const center = document.createElement('div');
    center.className = 'land-center';
    const rightSide = document.createElement('div');
    rightSide.className = 'land-side';

    const makeMenuRow = (sLbl = '−', oLbl = '+') => {
      const r = document.createElement('div');
      r.className = 'center-row';
      r.append(makeBtn('share', sLbl, 'mini'), makeBtn('home', HOME_SVG, 'mini home-btn'), makeBtn('options', oLbl, 'mini'));
      return r;
    };

    const wrapPos = (node, cls) => { node.classList.add(cls); return node; };

    if (layout === 'wii_sideways') {
      sLeft.append(makeBtn('square', 'B (Trigger)', 'shoulder'));
      sRight.append(makeBtn('_shake', 'SHAKE', 'shoulder purple'));
      leftSide.append(makeDPad());
      const aBtn = makeBtn('cross', 'A', 'pill');
      aBtn.style.width = '88px'; aBtn.style.height = '44px';
      center.append(makeMenuRow(), aBtn);
      const pair = document.createElement('div');
      pair.className = 'sideways-pair';
      pair.append(makeBtn('triangle', '1', 'sideways-12'), makeBtn('circle', '2', 'purple sideways-12'));
      rightSide.append(pair);
    } else if (layout === 'wii_combo') {
      sLeft.append(makeBtn('l2', 'Z', 'shoulder purple'), makeBtn('l1', 'C', 'shoulder'));
      sRight.append(makeBtn('_shake', 'SHAKE', 'shoulder'), makeBtn('square', 'B', 'shoulder purple'));
      const gL = document.createElement('div');
      gL.className = 'ergo-grip';
      gL.append(wrapPos(makeStick('left'), 'slot-tl'), wrapPos(makeDPad(), 'slot-mid-l'));
      leftSide.append(gL);
      center.append(makeMenuRow());
      if (currentProfile.touchPointerMode !== 'off') {
        const tp = makeTouchpad('IR');
        tp.style.width = '104px'; tp.style.height = '62px';
        center.append(tp);
      }
      rightSide.append(makeDiamond(['triangle', '1'], ['cross', 'A', 'purple'], ['circle', '2'], ['square', 'B']));
    } else if (layout === 'wii_classic') {
      sLeft.append(makeBtn('l2', 'ZL', 'shoulder purple'), makeBtn('l1', 'L', 'shoulder'), makeBtn('l3', 'AL', 'shoulder'));
      sRight.append(makeBtn('r3', 'AR', 'shoulder'), makeBtn('r1', 'R', 'shoulder'), makeBtn('r2', 'ZR', 'shoulder purple'));
      const gL = document.createElement('div'); gL.className = 'ergo-grip';
      gL.append(wrapPos(makeStick('left'), 'slot-tl'), wrapPos(makeDPad(), 'slot-mid-l'));
      leftSide.append(gL);
      center.append(makeMenuRow());
      if (currentProfile.touchPointerMode !== 'off') {
        const tp = makeTouchpad('Touch');
        tp.style.width = '106px'; tp.style.height = '56px';
        center.append(tp);
      }
      const gR = document.createElement('div'); gR.className = 'ergo-grip';
      gR.append(wrapPos(makeDiamond(['triangle', 'X'], ['circle', 'A', 'purple'], ['cross', 'B'], ['square', 'Y']), 'slot-tr'), wrapPos(makeStick('right'), 'slot-mid-r'));
      rightSide.append(gR);
    } else if (layout === 'switch_pro') {
      sLeft.append(makeBtn('l2', 'ZL', 'shoulder purple'), makeBtn('l1', 'L', 'shoulder'));
      sRight.append(makeBtn('r1', 'R', 'shoulder'), makeBtn('r2', 'ZR', 'shoulder purple'));
      const gL = document.createElement('div'); gL.className = 'ergo-grip';
      gL.append(wrapPos(makeStick('left'), 'slot-tl'), wrapPos(makeDPad(), 'slot-mid-l'));
      leftSide.append(gL);
      const cap = makeBtn('touchBtn', 'CAP', 'pill');
      cap.style.width = '64px'; cap.style.height = '32px'; cap.style.fontSize = '0.7rem';
      center.append(makeMenuRow(), cap);
      const gR = document.createElement('div'); gR.className = 'ergo-grip';
      gR.append(wrapPos(makeDiamond(['triangle', 'X'], ['circle', 'A', 'purple'], ['cross', 'B'], ['square', 'Y']), 'slot-tr'), wrapPos(makeStick('right'), 'slot-mid-r'));
      rightSide.append(gR);
    } else if (layout === 'xbox_360') {
      sLeft.append(makeBtn('l2', 'LT', 'shoulder purple'), makeBtn('l1', 'LB', 'shoulder'));
      sRight.append(makeBtn('r1', 'RB', 'shoulder'), makeBtn('r2', 'RT', 'shoulder purple'));
      const gL = document.createElement('div'); gL.className = 'ergo-grip';
      gL.append(wrapPos(makeStick('left'), 'slot-tl'), wrapPos(makeDPad(), 'slot-mid-l'));
      leftSide.append(gL);
      center.append(makeMenuRow('⧉', '☰'));
      const gR = document.createElement('div'); gR.className = 'ergo-grip';
      gR.append(wrapPos(makeDiamond(['triangle', 'Y', 'xb-y'], ['circle', 'B', 'xb-b'], ['cross', 'A', 'xb-a'], ['square', 'X', 'xb-x']), 'slot-tr'), wrapPos(makeStick('right'), 'slot-mid-r'));
      rightSide.append(gR);
    } else { // ds4
      sLeft.append(makeBtn('l2', 'L2', 'shoulder purple'), makeBtn('l1', 'L1', 'shoulder'));
      sRight.append(makeBtn('r1', 'R1', 'shoulder'), makeBtn('r2', 'R2', 'shoulder purple'));
      const gL = document.createElement('div'); gL.className = 'ergo-grip';
      gL.append(wrapPos(makeDPad(), 'slot-tl'), wrapPos(makeStick('left'), 'slot-mid-l'));
      leftSide.append(gL);
      const tp = makeTouchpad('DS4 Touch');
      tp.style.width = '120px'; tp.style.height = '68px';
      const tpClick = makeBtn('touchBtn', 'Click', 'pill');
      tpClick.style.width = '68px'; tpClick.style.height = '28px'; tpClick.style.fontSize = '0.7rem';
      center.append(tp, tpClick, makeMenuRow('SH', 'OPT'));
      const gR = document.createElement('div'); gR.className = 'ergo-grip';
      gR.append(wrapPos(makeDiamond(['triangle', '△'], ['circle', '○'], ['cross', '×', 'purple'], ['square', '□']), 'slot-tr'), wrapPos(makeStick('right'), 'slot-mid-r'));
      rightSide.append(gR);
    }

    shoulders.append(sLeft, sRight);
    body.append(leftSide, center, rightSide);
    shell.append(shoulders, body);
    padRoot.appendChild(shell);
  }

  // ====== KEYBOARD & PHYSICAL HID GAMEPAD ======
  const KEY_MAP = {
    ArrowUp: 'dpadUp', KeyW: 'dpadUp', ArrowDown: 'dpadDown', KeyS: 'dpadDown',
    ArrowLeft: 'dpadLeft', KeyA: 'dpadLeft', ArrowRight: 'dpadRight', KeyD: 'dpadRight',
    KeyZ: 'cross', KeyJ: 'cross', Space: 'cross', KeyX: 'circle', KeyK: 'circle',
    KeyC: 'square', KeyU: 'square', KeyV: 'triangle', KeyI: 'triangle',
    KeyQ: 'l1', KeyE: 'r1', Digit1: 'l2', Digit3: 'r2',
    Enter: 'options', Backspace: 'share', Escape: 'home',
  };
  window.addEventListener('keydown', (e) => {
    if (isEditableUI(e.target) && !studioOverlay.classList.contains('hidden')) return;
    const mapped = KEY_MAP[e.code];
    if (!mapped || e.repeat) return;
    e.preventDefault(); keyButtons.add(mapped); syncButtonVisuals(); sendStateNow('key');
  });
  window.addEventListener('keyup', (e) => {
    const mapped = KEY_MAP[e.code];
    if (!mapped) return;
    keyButtons.delete(mapped); syncButtonVisuals(); sendStateNow('key');
  });

  let prevHidSig = '';
  function pollPhysicalGamepads() {
    if (!navigator.getGamepads) return;
    const pads = navigator.getGamepads();
    let pad = null;
    for (const p of pads) { if (p && p.connected) { pad = p; break; } }
    if (!pad) {
      if (hidButtons.size > 0 || hidLX || hidLY || hidRX || hidRY) {
        hidButtons.clear(); hidLX = hidLY = hidRX = hidRY = hidL2 = hidR2 = 0; dirty = true;
      }
      return;
    }
    const b = pad.buttons || [];
    const ax = pad.axes || [];
    const next = new Set();
    const mapIdx = [[0,'cross'],[1,'circle'],[2,'square'],[3,'triangle'],[4,'l1'],[5,'r1'],[6,'l2'],[7,'r2'],[8,'share'],[9,'options'],[10,'l3'],[11,'r3'],[12,'dpadUp'],[13,'dpadDown'],[14,'dpadLeft'],[15,'dpadRight'],[16,'home'],[17,'touchBtn']];
    for (const [idx, key] of mapIdx) { if (b[idx]?.pressed) next.add(key); }
    const dz = (v) => (Math.abs(v || 0) < 0.08 ? 0 : v);
    const nlx = dz(ax[0]), nly = dz(-(ax[1] || 0)), nrx = dz(ax[2]), nry = dz(-(ax[3] || 0));
    const nl2 = b[6]?.value || 0, nr2 = b[7]?.value || 0;
    const sig = `${Array.from(next).join(',')}|${nlx.toFixed(2)},${nly.toFixed(2)},${nrx.toFixed(2)},${nry.toFixed(2)},${nl2.toFixed(2)},${nr2.toFixed(2)}`;
    if (sig !== prevHidSig) {
      prevHidSig = sig;
      hidButtons.clear(); next.forEach((k) => hidButtons.add(k));
      hidLX = nlx; hidLY = nly; hidRX = nrx; hidRY = nry; hidL2 = nl2; hidR2 = nr2;
      lastInputSource = 'hid'; syncButtonVisuals(); dirty = true;
    }
  }

  // ====== SIMPLE LAYOUT EDITOR (MOVE & RESIZE ONLY) + GYRO & SHARE ======
  const edCanvas = $('edCanvas');
  const edInspector = $('edInspector');
  const edLayoutName = $('edLayoutName');
  const edSnapChk = $('edSnapChk');
  const shNameInput = $('shNameInput');
  const shAuthorInput = $('shAuthorInput');
  const shCodeBox = $('shCodeBox');
  const shCacheList = $('shCacheList');
  const shVaultList = $('shVaultList');

  function ensureBaseDims(layoutObj) {
    for (const it of layoutObj.items || []) {
      if (!it._bw) it._bw = it.w;
      if (!it._bh) it._bh = it.h;
      if (!it._scale) it._scale = 1.0;
    }
    return layoutObj;
  }

  function openStudio() {
    if (currentProfile.layout === 'custom' && currentProfile.customLayout && Array.isArray(currentProfile.customLayout.items) && currentProfile.customLayout.items.length) {
      draftLayout = ensureBaseDims(JSON.parse(JSON.stringify(currentProfile.customLayout)));
    } else {
      draftLayout = ensureBaseDims(getTemplateItems(currentProfile.layout || 'wii_remote'));
    }
    selectedItemId = null;
    if (edLayoutName) edLayoutName.textContent = currentProfile.name || 'Layout Aktif';
    shNameInput.value = localOverride ? localOverride.name : `${currentProfile.name} Custom`;
    shAuthorInput.value = getDefaultAuthor();
    syncMotionFormFromProfile(currentProfile);
    renderEditorCanvas();
    renderCacheList();
    renderVaultList();
    studioOverlay.classList.remove('hidden');
  }

  studioBtn.addEventListener('click', openStudio);
  $('studioCloseBtn').addEventListener('click', () => studioOverlay.classList.add('hidden'));

  studioOverlay.querySelectorAll('.stab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.stab;
      studioOverlay.querySelectorAll('.stab').forEach((t) => t.classList.toggle('active', t === tab));
      studioOverlay.querySelectorAll('.studio-pane').forEach((p) => p.classList.toggle('active', p.dataset.spane === target));
    });
  });

  function renderEditorCanvas() {
    edCanvas.innerHTML = '';
    edCanvas.classList.toggle('show-grid', edSnapChk.checked);
    edCanvas.classList.remove('ar-21-9', 'ar-16-9', 'ar-9-21');

    for (const item of draftLayout.items) {
      const node = document.createElement('div');
      node.className = `ed-node type-${item.type} shape-${item.shape || 'circle'}${item.id === selectedItemId ? ' selected' : ''}`;
      node.style.left = `${item.x}%`;
      node.style.top = `${item.y}%`;
      node.style.width = `${item.w}%`;
      node.style.height = `${item.h}%`;
      node.textContent = item.label || item.bind || item.type;

      let dragging = false;
      let ox = 0, oy = 0;
      node.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation();
        selectedItemId = item.id;
        dragging = true;
        const rect = edCanvas.getBoundingClientRect();
        ox = e.clientX - rect.left - (item.x / 100) * rect.width;
        oy = e.clientY - rect.top - (item.y / 100) * rect.height;
        try { node.setPointerCapture(e.pointerId); } catch {}
        renderEditorInspector();
        edCanvas.querySelectorAll('.ed-node').forEach((n) => n.classList.remove('selected'));
        node.classList.add('selected');
      });
      node.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const rect = edCanvas.getBoundingClientRect();
        let nx = ((e.clientX - rect.left - ox) / rect.width) * 100;
        let ny = ((e.clientY - rect.top - oy) / rect.height) * 100;
        if (edSnapChk.checked) { nx = Math.round(nx / 2) * 2; ny = Math.round(ny / 2) * 2; }
        item.x = Math.max(4, Math.min(96, Math.round(nx * 10) / 10));
        item.y = Math.max(6, Math.min(94, Math.round(ny * 10) / 10));
        node.style.left = `${item.x}%`;
        node.style.top = `${item.y}%`;
      });
      const stop = () => { dragging = false; };
      node.addEventListener('pointerup', stop);
      node.addEventListener('pointercancel', stop);
      edCanvas.appendChild(node);
    }
    renderEditorInspector();
  }

  function applyItemScale(item, nextScale) {
    const s = Math.max(0.5, Math.min(1.8, Math.round(nextScale * 20) / 20));
    item._scale = s;
    item.w = Math.max(5, Math.min(85, Math.round((item._bw || item.w) * s * 10) / 10));
    item.h = Math.max(6, Math.min(70, Math.round((item._bh || item.h) * s * 10) / 10));
    renderEditorCanvas();
  }

  function renderEditorInspector() {
    const item = draftLayout.items.find((x) => x.id === selectedItemId);
    if (!item) {
      edInspector.innerHTML = `<span class="ed-hint">Geser tombol untuk memindah, atau ketuk tombol untuk mengubah ukurannya.</span>`;
      return;
    }
    edInspector.innerHTML = '';
    const nameEl = document.createElement('strong');
    nameEl.style.fontSize = '0.8rem';
    nameEl.style.minWidth = '42px';
    nameEl.textContent = item.label || item.bind || item.type;

    const curScale = Number(item._scale || 1.0);
    const minusBtn = document.createElement('button');
    minusBtn.type = 'button'; minusBtn.className = 'st-btn'; minusBtn.textContent = '−';
    minusBtn.addEventListener('click', () => applyItemScale(item, (item._scale || 1) - 0.1));

    const rng = document.createElement('input');
    rng.type = 'range'; rng.min = '0.5'; rng.max = '1.8'; rng.step = '0.05';
    rng.value = String(curScale);
    rng.style.flex = '1'; rng.style.minWidth = '110px';
    rng.addEventListener('input', () => applyItemScale(item, Number(rng.value)));

    const plusBtn = document.createElement('button');
    plusBtn.type = 'button'; plusBtn.className = 'st-btn'; plusBtn.textContent = '+';
    plusBtn.addEventListener('click', () => applyItemScale(item, (item._scale || 1) + 0.1));

    const pct = document.createElement('span');
    pct.className = 'ed-hint';
    pct.style.minWidth = '40px';
    pct.style.textAlign = 'right';
    pct.textContent = `${Math.round(curScale * 100)}%`;

    edInspector.append(nameEl, minusBtn, rng, plusBtn, pct);
  }

  edSnapChk.addEventListener('change', renderEditorCanvas);
  $('edResetBtn').addEventListener('click', () => {
    const baseKey = hostProfile.layout || 'wii_remote';
    draftLayout = ensureBaseDims(getTemplateItems(baseKey));
    selectedItemId = null;
    renderEditorCanvas();
    showToast('Posisi & ukuran dikembalikan ke default!', 1500);
  });

  function collectDraftProfile() {
    const name = shNameInput.value.trim() || `${currentProfile.name} Custom`;
    const author = shAuthorInput.value.trim() || getDefaultAuthor();
    try { localStorage.setItem(AUTHOR_KEY, author); } catch {}
    const cleanItems = (draftLayout.items || []).map(({ _bw, _bh, _scale, ...rest }) => rest);
    return normalizeProfile({
      id: (localOverride && localOverride.baseLayout === (hostProfile.layout || '')) ? localOverride.id : ('local_' + (hostProfile.layout || 'custom') + '_' + Date.now()),
      name,
      authorDevice: author,
      layout: 'custom',
      baseLayout: hostProfile.layout || currentProfile.baseLayout || '',
      orientation: draftLayout.orientation || currentProfile.orientation || 'landscape',
      customLayout: { orientation: draftLayout.orientation || currentProfile.orientation || 'landscape', items: cleanItems },
      motionMode: $('mfMotionMode').value,
      motionEnabled: $('mfMotionMode').value !== 'off',
      gyroActivateMode: $('mfActivateMode').value,
      gyroActivateBtn: $('mfActivateBtn').value,
      gyroSensitivity: Number($('mfGyroMaster').value),
      gyroSensPitch: Number($('mfGyroPitch').value),
      gyroSensYaw: Number($('mfGyroYaw').value),
      gyroSensRoll: Number($('mfGyroRoll').value),
      gyroDeadzone: Number($('mfDeadzone').value),
      gyroSmoothing: Number($('mfSmooth').value),
      accelSensitivity: Number($('mfAccel').value),
      mouseAimSens: Number($('mfMouse').value),
      swapYawRoll: $('mfSwapYR').checked,
      invertGyroPitch: $('mfInvP').checked,
      invertGyroYaw: $('mfInvY').checked,
      invertGyroRoll: $('mfInvR').checked,
      invertStickY: $('mfInvStickY').checked,
      autoDriftCal: $('mfAutoDrift').checked,
      rumbleEnabled: $('mfRumble').checked,
      buttonLockEnabled: $('mfLockBtn').checked,
      touchPointerMode: cleanItems.some((x) => x.type === 'touchpad') ? 'ir' : 'off',
    });
  }

  function syncMotionFormFromProfile(p) {
    $('mfMotionMode').value = p.motionMode || (p.motionEnabled ? 'full' : 'off');
    $('mfActivateMode').value = p.gyroActivateMode || 'always';
    $('mfActivateBtn').value = p.gyroActivateBtn || 'l2';
    $('mfActivateBtnRow').classList.toggle('hidden', $('mfActivateMode').value === 'always');
    const setR = (id, vid, val, fmt) => { $(id).value = String(val); $(vid).textContent = fmt(Number(val)); };
    setR('mfGyroMaster', 'mfGyroMasterV', p.gyroSensitivity || 1, (v) => `${v.toFixed(1)}x`);
    setR('mfGyroPitch', 'mfGyroPitchV', p.gyroSensPitch || 1, (v) => `${v.toFixed(1)}x`);
    setR('mfGyroYaw', 'mfGyroYawV', p.gyroSensYaw || 1, (v) => `${v.toFixed(1)}x`);
    setR('mfGyroRoll', 'mfGyroRollV', p.gyroSensRoll || 1, (v) => `${v.toFixed(1)}x`);
    setR('mfDeadzone', 'mfDeadzoneV', p.gyroDeadzone ?? 0.6, (v) => `${v.toFixed(1)}°/s`);
    setR('mfSmooth', 'mfSmoothV', p.gyroSmoothing ?? 0.25, (v) => `${Math.round(v * 100)}%`);
    setR('mfAccel', 'mfAccelV', p.accelSensitivity || 1, (v) => `${v.toFixed(1)}x`);
    setR('mfMouse', 'mfMouseV', p.mouseAimSens || 1, (v) => `${v.toFixed(1)}x`);
    $('mfSwapYR').checked = Boolean(p.swapYawRoll);
    $('mfInvP').checked = Boolean(p.invertGyroPitch);
    $('mfInvY').checked = Boolean(p.invertGyroYaw);
    $('mfInvR').checked = Boolean(p.invertGyroRoll);
    $('mfInvStickY').checked = Boolean(p.invertStickY);
    $('mfAutoDrift').checked = p.autoDriftCal !== false;
    $('mfRumble').checked = p.rumbleEnabled !== false;
    $('mfLockBtn').checked = Boolean(p.buttonLockEnabled);
  }

  ['mfGyroMaster', 'mfGyroPitch', 'mfGyroYaw', 'mfGyroRoll', 'mfDeadzone', 'mfSmooth', 'mfAccel', 'mfMouse'].forEach((id) => {
    $(id).addEventListener('input', () => {
      const v = Number($(id).value);
      const vid = id + 'V';
      if (id === 'mfDeadzone') $(vid).textContent = `${v.toFixed(1)}°/s`;
      else if (id === 'mfSmooth') $(vid).textContent = `${Math.round(v * 100)}%`;
      else $(vid).textContent = `${v.toFixed(1)}x`;
    });
  });
  $('mfActivateMode').addEventListener('change', () => {
    $('mfActivateBtnRow').classList.toggle('hidden', $('mfActivateMode').value === 'always');
  });
  $('stGyroPermBtn').addEventListener('click', () => enableGyro(true));
  $('stRecenterBtn').addEventListener('click', () => { recenterGyro(); showToast('Gyro di-kalibrasi ulang!', 1400); });

  $('edApplyNowBtn').addEventListener('click', () => {
    const prof = collectDraftProfile();
    const list = loadCachedPresets().filter((x) => x.id !== prof.id);
    list.unshift(prof);
    saveCachedPresets(list);
    setActiveLocalPreset(prof);
    studioOverlay.classList.add('hidden');
    showToast('Posisi & ukuran disimpan ke cache HP!', 1800);
  });

  function renderCacheList() {
    const list = loadCachedPresets();
    shCacheList.innerHTML = '';
    if (!list.length) {
      shCacheList.innerHTML = `<div class="sh-empty">Belum ada preset tersimpan di cache browser device ini.</div>`;
      return;
    }
    for (const p of list) {
      const row = document.createElement('div');
      row.className = 'sh-item';
      row.innerHTML = `<div class="sh-item-info"><strong>${escapeHtml(p.name)}</strong><small>${p.orientation} • ${(p.customLayout?.items || []).length} komponen • Gyro ${Number(p.gyroSensitivity || 1).toFixed(1)}x</small></div>`;
      const btns = document.createElement('div');
      btns.className = 'sh-btns';
      const useBtn = document.createElement('button'); useBtn.className = 'st-btn ok'; useBtn.textContent = 'Pakai';
      useBtn.addEventListener('click', () => { setActiveLocalPreset(p); studioOverlay.classList.add('hidden'); showToast(`Memakai "${p.name}"`, 1600); });
      const codeBtn = document.createElement('button'); codeBtn.className = 'st-btn'; codeBtn.textContent = 'Kode';
      codeBtn.addEventListener('click', () => { shCodeBox.value = encodeShareCode(p); showToast('Kode share dibuat di kotak bawah!', 1800); });
      const delBtn = document.createElement('button'); delBtn.className = 'st-btn danger'; delBtn.textContent = '✕';
      delBtn.addEventListener('click', () => {
        saveCachedPresets(loadCachedPresets().filter((x) => x.id !== p.id));
        renderCacheList();
      });
      btns.append(useBtn, codeBtn, delBtn);
      row.append(btns);
      shCacheList.appendChild(row);
    }
  }

  function renderVaultList() {
    shVaultList.innerHTML = '';
    if (!sharedVault.length) {
      shVaultList.innerHTML = `<div class="sh-empty">Belum ada layout yang dikirim ke Laptop Vault.</div>`;
      return;
    }
    for (const p of sharedVault) {
      const row = document.createElement('div');
      row.className = 'sh-item';
      row.innerHTML = `<div class="sh-item-info"><strong>${escapeHtml(p.name)}</strong><small>Buatan ${escapeHtml(p.authorDevice || 'Device')} • ${p.orientation}</small></div>`;
      const btns = document.createElement('div');
      btns.className = 'sh-btns';
      const useBtn = document.createElement('button'); useBtn.className = 'st-btn ok'; useBtn.textContent = 'Pakai';
      useBtn.addEventListener('click', () => { setActiveLocalPreset(p); studioOverlay.classList.add('hidden'); showToast(`Memakai "${p.name}" dari Laptop!`, 1600); });
      const saveBtn = document.createElement('button'); saveBtn.className = 'st-btn'; saveBtn.textContent = '+ Cache';
      saveBtn.addEventListener('click', () => {
        const list = loadCachedPresets().filter((x) => x.id !== p.id);
        list.unshift(p); saveCachedPresets(list); renderCacheList(); showToast('Disimpan ke cache browser HP ini!', 1600);
      });
      btns.append(useBtn, saveBtn);
      row.append(btns);
      shVaultList.appendChild(row);
    }
  }

  $('shSaveCacheBtn').addEventListener('click', () => {
    const prof = collectDraftProfile();
    const list = loadCachedPresets().filter((x) => x.id !== prof.id);
    list.unshift(prof);
    saveCachedPresets(list);
    setActiveLocalPreset(prof);
    renderCacheList();
    showToast(`"${prof.name}" disimpan ke cache browser HP ini!`, 2200);
  });

  $('shSendHostBtn').addEventListener('click', () => {
    const prof = collectDraftProfile();
    if (isTransportReady()) {
      sendWire({ type: 'share_to_host', profile: prof });
      showToast('Mengirim ke Laptop Vault...', 1500);
    } else {
      showToast('Belum terhubung ke laptop.', 2200);
    }
  });

  $('shUsePCBtn').addEventListener('click', () => {
    setActiveLocalPreset(null);
    studioOverlay.classList.add('hidden');
    showToast('Kembali mengikuti settingan PC Host!', 1800);
  });

  $('shGenCodeBtn').addEventListener('click', () => {
    const prof = collectDraftProfile();
    shCodeBox.value = encodeShareCode(prof);
    showToast('Kode share berhasil dibuat!', 1600);
  });
  $('shCopyCodeBtn').addEventListener('click', async () => {
    if (!shCodeBox.value) shCodeBox.value = encodeShareCode(collectDraftProfile());
    try { await navigator.clipboard.writeText(shCodeBox.value); showToast('Kode share di-copy!', 1600); } catch { showToast('Copy manual dari kotak kode', 1800); }
  });
  $('shCopyLinkBtn').addEventListener('click', async () => {
    const code = shCodeBox.value || encodeShareCode(collectDraftProfile());
    shCodeBox.value = code;
    const link = `${window.location.origin}${window.location.pathname}#cfg=${encodeURIComponent(code)}`;
    try { await navigator.clipboard.writeText(link); showToast('Link share di-copy!', 1600); } catch { shCodeBox.value = link; }
  });
  $('shImportCodeBtn').addEventListener('click', () => {
    try {
      const prof = decodeShareCode(shCodeBox.value);
      const list = loadCachedPresets().filter((x) => x.id !== prof.id);
      list.unshift(prof); saveCachedPresets(list);
      setActiveLocalPreset(prof);
      syncMotionFormFromProfile(prof);
      if (prof.customLayout) { draftLayout = JSON.parse(JSON.stringify(prof.customLayout)); renderEditorCanvas(); }
      renderCacheList();
      showToast(`Imported "${prof.name}" ke cache & aktif!`, 2400);
    } catch (err) {
      showToast('Gagal import: ' + err.message, 3000);
    }
  });

  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ====== UNIFIED TRANSPORT: WebSocket (ws/wss) + Automatic HTTPS SSE/Fetch Fallback ======
  let sse = null;
  let sseSid = '';
  let useSseFallback = false;
  let postInFlight = false;
  let pendingInputObj = null;

  function isTransportReady() {
    return Boolean((ws && ws.readyState === WebSocket.OPEN) || (sse && sseSid));
  }

  function flushPendingPost() {
    if (postInFlight || !pendingInputObj || !sseSid) return;
    const next = pendingInputObj;
    pendingInputObj = null;
    sendViaPost(next);
  }

  function sendViaPost(obj) {
    if (!sseSid) return;
    const isInput = obj && obj.type === 'input';
    if (isInput) {
      if (postInFlight) {
        pendingInputObj = obj;
        return;
      }
      postInFlight = true;
    }
    fetch(`/api/p/msg?sid=${encodeURIComponent(sseSid)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(obj),
      cache: 'no-store',
    }).then((res) => {
      if (res.status === 404 && sse) {
        try { sse.close(); } catch {}
        sse = null; sseSid = '';
        setTimeout(connect, 800);
      }
    }).catch(() => {}).finally(() => {
      if (isInput) {
        postInFlight = false;
        flushPendingPost();
      }
    });
  }

  function sendWire(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    } else if (sse && sseSid) {
      sendViaPost(obj);
    }
  }

  function sendHello() {
    if (!isTransportReady()) return;
    sendWire({
      type: 'hello',
      secure: window.isSecureContext,
      hasMotion: typeof DeviceMotionEvent !== 'undefined',
      gyroActive,
      batteryPct,
      localCustom: localOverride ? localOverride.name : '',
    });
  }

  function notifyHostLocalMode() {
    if (!isTransportReady()) return;
    sendWire({ type: 'local_mode', localCustom: localOverride ? localOverride.name : '' });
  }

  function handleServerMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'assign') {
      if (msg.sid) sseSid = msg.sid;
      assignedSlot = msg.slot;
      hostProfileMode = msg.profileMode || 'global';
      isMuted = Boolean(msg.muted);
      const nextHost = normalizeProfile(msg.profile || hostProfile);
      hostProfile = nextHost;
      // Only keep localOverride if it was edited specifically for this host layout;
      // otherwise switch immediately to the laptop's newly chosen mode (or any cached tweak for THAT layout).
      if (localOverride && localOverride.baseLayout !== nextHost.layout) {
        const match = loadCachedPresets().find((p) => p.baseLayout && p.baseLayout === nextHost.layout);
        localOverride = match ? normalizeProfile(match) : null;
        try {
          if (localOverride) localStorage.setItem(ACTIVE_CACHE_KEY, JSON.stringify(localOverride));
          else localStorage.removeItem(ACTIVE_CACHE_KEY);
        } catch {}
      } else if (!localOverride) {
        const match = loadCachedPresets().find((p) => p.baseLayout && p.baseLayout === nextHost.layout);
        if (match) localOverride = normalizeProfile(match);
      }
      if (Array.isArray(msg.sharedProfiles)) {
        sharedVault = msg.sharedProfiles;
        renderVaultList();
      }
      recomputeEffectiveProfile();
      sendHello();
      sendStateNow(lastInputSource);
    } else if (msg.type === 'shared_vault') {
      sharedVault = msg.sharedProfiles || [];
      renderVaultList();
    } else if (msg.type === 'share_ack') {
      showToast(`Tersimpan di Laptop Vault sebagai "${msg.profile?.name || 'Shared'}"!`, 2600);
    } else if (msg.type === 'recenter') {
      recenterGyro();
      showToast('Gyro di-recenter oleh PC Host', 1600);
    } else if (msg.type === 'rumble') {
      if (currentProfile.rumbleEnabled && navigator.vibrate) {
        const intensity = Number(msg.intensity || 0);
        if (intensity <= 5) navigator.vibrate(0);
        else navigator.vibrate(Number(msg.durationMs || Math.max(40, Math.round((intensity / 255) * 180))));
      }
    } else if (msg.type === 'kicked' || msg.type === 'error') {
      connDot.className = 'conn-dot err';
      showToast(msg.message || 'Koneksi terputus.', 0);
    }
  }

  function connectSSE() {
    if (sse) { try { sse.close(); } catch {} sse = null; }
    sseSid = '';
    const params = new URLSearchParams(window.location.search);
    const slotParam = params.get('slot');
    const qs = slotParam !== null ? `?slot=${encodeURIComponent(slotParam)}` : '';
    const es = new EventSource(`/api/p/events${qs}`);
    sse = es;

    es.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      handleServerMessage(msg);
    };
    es.onerror = () => {
      if (sse !== es) return;
      if (es.readyState === EventSource.CLOSED) {
        sse = null; sseSid = '';
        connDot.className = 'conn-dot';
        hudSlot.textContent = 'Reconnecting...';
        setTimeout(connectSSE, 1500);
      }
    };
  }

  function connect() {
    if (useSseFallback) {
      connectSSE();
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const slotParam = params.get('slot');
    const qs = slotParam !== null ? `&slot=${encodeURIComponent(slotParam)}` : '';
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    let sock;
    try {
      sock = new WebSocket(`${proto}//${window.location.host}/ws?role=player${qs}`);
    } catch {
      useSseFallback = true;
      connectSSE();
      return;
    }
    ws = sock;
    let opened = false;
    let switched = false;

    const fallbackToSse = () => {
      if (opened || switched) return;
      switched = true;
      useSseFallback = true;
      if (ws === sock) ws = null;
      try { sock.close(); } catch {}
      connectSSE();
    };

    // If self-signed wss:// is silently blocked/stalled by iOS Safari or Android browser,
    // switch automatically to HTTPS SSE+Fetch on the already-trusted page origin!
    const openTimer = setTimeout(fallbackToSse, 1800);

    sock.addEventListener('open', () => {
      opened = true;
      clearTimeout(openTimer);
      sendHello();
    });
    sock.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      handleServerMessage(msg);
    });
    sock.addEventListener('error', () => {
      if (!opened) {
        clearTimeout(openTimer);
        fallbackToSse();
      }
    });
    sock.addEventListener('close', () => {
      clearTimeout(openTimer);
      if (!opened) {
        fallbackToSse();
        return;
      }
      if (ws === sock) ws = null;
      connDot.className = 'conn-dot';
      hudSlot.textContent = 'Reconnecting...';
      setTimeout(connect, 1500);
    });
  }

  loadActiveLocalOnBoot();
  checkUrlHashImport();
  recomputeEffectiveProfile();
  connect();
})();
