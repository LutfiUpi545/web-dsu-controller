(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const qrImg = $('qrImg');
  const joinUrlBox = $('joinUrlBox');
  const ipSelect = $('ipSelect');
  const protoSwitch = $('protoSwitch');
  const httpsHintBox = $('httpsHintBox');
  const autoModeName = $('autoModeName');
  const connectedCountBadge = $('connectedCountBadge');
  const dsuDot = $('dsuDot');
  const dsuPillText = $('dsuPillText');
  const dsuCopyBtn = $('dsuCopyBtn');
  const copyUrlBtn = $('copyUrlBtn');
  const emulatorStatusBox = $('emulatorStatusBox');
  const emulatorStatusText = $('emulatorStatusText');
  const previewControllerLink = $('previewControllerLink');
  const bundleGrid = $('bundleGrid');
  const globalProfileSelect = $('globalProfileSelect');
  const globalProfileDesc = $('globalProfileDesc');
  const customProfilesBar = $('customProfilesBar');
  const customProfilesList = $('customProfilesList');
  const sharedVaultGrid = $('sharedVaultGrid');
  const slotsGrid = $('slotsGrid');
  const recenterAllBtn = $('recenterAllBtn');
  const resetAllGlobalBtn = $('resetAllGlobalBtn');
  const openProfileModalBtn = $('openProfileModalBtn');
  const openImportBtn = $('openImportBtn');
  const openGuideModalBtn = $('openGuideModalBtn');
  const guideDsuPort = $('guideDsuPort');
  const iniSlotSelect = $('iniSlotSelect');
  const toastEl = $('toast');

  // PC Output Controls
  const pcBackendBadge = $('pcBackendBadge');
  const pcDsuChk = $('pcDsuChk');
  const pcKbChk = $('pcKbChk');
  const pcMouseChk = $('pcMouseChk');
  const pcVpadChk = $('pcVpadChk');
  const pcKeyPresetSel = $('pcKeyPresetSel');
  const pcMouseSrcSel = $('pcMouseSrcSel');
  const pcMouseSlotSel = $('pcMouseSlotSel');
  const pcMouseSens = $('pcMouseSens');
  const pcMouseSensV = $('pcMouseSensV');
  const pcStatusNote = $('pcStatusNote');

  // Profile modal fields
  const profileModal = $('profileModal');
  const profileModalTitle = $('profileModalTitle');
  const profileForm = $('profileForm');
  const pfId = $('pfId');
  const pfName = $('pfName');
  const pfLayout = $('pfLayout');
  const pfOrientation = $('pfOrientation');
  const pfMotionMode = $('pfMotionMode');
  const pfGyroSens = $('pfGyroSens');
  const pfGyroSensVal = $('pfGyroSensVal');
  const pfAccelSens = $('pfAccelSens');
  const pfAccelSensVal = $('pfAccelSensVal');
  const pfDeadzone = $('pfDeadzone');
  const pfDeadzoneVal = $('pfDeadzoneVal');
  const pfSmooth = $('pfSmooth');
  const pfSmoothVal = $('pfSmoothVal');
  const pfRumble = $('pfRumble');
  const pfSwapYR = $('pfSwapYR');
  const pfMagic = $('pfMagic');
  const pfLock = $('pfLock');
  const pfInvStickY = $('pfInvStickY');
  const pfInvPitch = $('pfInvPitch');
  const pfInvYaw = $('pfInvYaw');
  const pfInvRoll = $('pfInvRoll');
  const pfApplyTarget = $('pfApplyTarget');
  const remapSrc = $('remapSrc');
  const remapDst = $('remapDst');
  const addRemapBtn = $('addRemapBtn');
  const remapTags = $('remapTags');

  let ws = null;
  let state = { meta: null, config: null, profiles: [], slots: [], dsuStats: null };
  let draftButtonMap = {};
  let toastTimer = null;

  const KEY_PILLS = [
    ['dpadUp', '▲'], ['dpadDown', '▼'], ['dpadLeft', '◀'], ['dpadRight', '▶'],
    ['cross', 'A/×'], ['circle', '2/○'], ['square', 'B/□'], ['triangle', '1/△'],
    ['l1', 'L/C'], ['r1', 'R'], ['l2', 'ZL/Z'], ['r2', 'ZR'],
    ['share', '-'], ['options', '+'], ['home', 'H'], ['touchBtn', 'T/SHK'],
  ];

  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2400);
  }
  function sendCmd(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
  }
  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function encodeShareCode(prof) {
    const clean = {
      v: 1, n: prof.name, a: prof.authorDevice || 'PC Host', l: prof.layout || 'custom',
      o: prof.orientation || 'landscape', cl: prof.customLayout || null, mm: prof.motionMode || 'full',
      gs: prof.gyroSensitivity || 1, gp: prof.gyroSensPitch || 1, gy: prof.gyroSensYaw || 1, gr: prof.gyroSensRoll || 1,
      as: prof.accelSensitivity || 1, dz: prof.gyroDeadzone || 0, sm: prof.gyroSmoothing || 0,
      sy: Boolean(prof.swapYawRoll), ip: Boolean(prof.invertGyroPitch), iy: Boolean(prof.invertGyroYaw),
      ir: Boolean(prof.invertGyroRoll), isy: Boolean(prof.invertStickY), am: prof.gyroActivateMode || 'always',
      ab: prof.gyroActivateBtn || 'l2', ad: prof.autoDriftCal !== false, ms: prof.mouseAimSens || 1,
      rm: prof.rumbleEnabled !== false, lk: Boolean(prof.buttonLockEnabled), tp: prof.touchPointerMode || 'off',
    };
    const bytes = new TextEncoder().encode(JSON.stringify(clean));
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return 'DSU1:' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeShareCode(code) {
    const t = String(code || '').trim();
    if (!t.startsWith('DSU1:')) throw new Error('Kode harus diawali dengan DSU1:');
    let b64 = t.slice(5).replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const c = JSON.parse(new TextDecoder().decode(bytes));
    return {
      id: 'shared_' + Date.now(),
      name: c.n || 'Imported Layout',
      authorDevice: c.a || 'Shared Code',
      layout: c.l || 'custom',
      orientation: c.o || 'landscape',
      customLayout: c.cl || null,
      motionMode: c.mm || 'full',
      motionEnabled: c.mm !== 'off',
      gyroSensitivity: c.gs ?? 1, gyroSensPitch: c.gp ?? 1, gyroSensYaw: c.gy ?? 1, gyroSensRoll: c.gr ?? 1,
      accelSensitivity: c.as ?? 1, gyroDeadzone: c.dz ?? 0.6, gyroSmoothing: c.sm ?? 0.25,
      swapYawRoll: Boolean(c.sy), invertGyroPitch: Boolean(c.ip), invertGyroYaw: Boolean(c.iy),
      invertGyroRoll: Boolean(c.ir), invertStickY: Boolean(c.isy),
      gyroActivateMode: c.am || 'always', gyroActivateBtn: c.ab || 'l2', autoDriftCal: c.ad !== false,
      mouseAimSens: c.ms ?? 1, rumbleEnabled: c.rm !== false, buttonLockEnabled: Boolean(c.lk),
      touchPointerMode: c.tp || 'off',
    };
  }

  function activeJoinUrl() {
    if (!state.meta) return '';
    const ip = ipSelect.value || state.meta.primaryIp || '127.0.0.1';
    const useHttps = state.meta.httpsEnabled && state.meta.preferredProto === 'https';
    return `${useHttps ? 'https' : 'http'}://${ip}:${useHttps ? state.meta.httpsPort : state.meta.port}/`;
  }

  function refreshQR() {
    const url = activeJoinUrl();
    if (!url) return;
    joinUrlBox.textContent = url;
    qrImg.src = `/api/qr.svg?url=${encodeURIComponent(url)}&t=${Date.now()}`;
    previewControllerLink.href = `http://127.0.0.1:${state.meta.port}/`;
  }

  function renderMetaAndQR() {
    const meta = state.meta;
    if (!meta) return;
    const prevIp = ipSelect.value;
    ipSelect.innerHTML = '';
    const list = (meta.addresses && meta.addresses.length) ? meta.addresses : [{ name: 'localhost', address: '127.0.0.1' }];
    for (const item of list) {
      const opt = document.createElement('option');
      opt.value = item.address; opt.textContent = `${item.name} (${item.address})`;
      ipSelect.appendChild(opt);
    }
    ipSelect.value = list.some((x) => x.address === prevIp) ? prevIp : (meta.primaryIp || list[0].address);

    protoSwitch.querySelectorAll('.proto-btn').forEach((btn) => {
      const p = btn.dataset.proto;
      btn.disabled = p === 'https' && !meta.httpsEnabled;
      btn.classList.toggle('active', p === meta.preferredProto);
    });
    if (guideDsuPort) guideDsuPort.textContent = String(meta.dsuPort);
    refreshQR();
  }

  function renderPCOutput() {
    const pc = state.config?.pcOutput;
    const st = state.meta?.pcStatus;
    if (pc) {
      pcDsuChk.checked = pc.dsuEnabled !== false;
      pcKbChk.checked = Boolean(pc.keyboardEnabled);
      pcMouseChk.checked = Boolean(pc.mouseAimEnabled);
      pcVpadChk.checked = pc.virtualPadAuto !== false;
      pcKeyPresetSel.value = pc.activeKeyPreset || 'wasd';
      pcMouseSrcSel.value = pc.mouseAimSource || 'gyro';
      pcMouseSlotSel.value = String(pc.mouseAimSlot ?? 0);
      pcMouseSens.value = String(pc.mouseAimSens || 1.0);
      pcMouseSensV.textContent = `${Number(pc.mouseAimSens || 1.0).toFixed(1)}x`;
    }
    if (st) {
      pcBackendBadge.textContent = `${st.backendName}${st.vpadClients > 0 ? ` • ${st.vpadClients} vPad` : ''}`;
      pcBackendBadge.className = `pill ${st.vpadReady ? 'ok' : ''}`;
      if (pc && (pc.keyboardEnabled || pc.mouseAimEnabled) && pc.dsuEnabled !== false) {
        pcStatusNote.textContent = '⚠️ Keyboard/Mouse PC aktif bersamaan dengan DSU — tombol HP akan mengirim klik mouse & keyboard ke Windows. Matikan jika main di emulator (Dolphin/Yuzu/Ryujinx/Eden).';
      } else {
        pcStatusNote.textContent = st.message || '';
      }
      const vh = $('vigemHintRow');
      if (vh) {
        const needsVigem = !st.vpadReady && String(st.backendName || '').toLowerCase().includes('win');
        vh.classList.toggle('hidden', !needsVigem);
        vh.style.display = needsVigem ? 'flex' : 'none';
      }
    }
  }

  function pushPCOutput() {
    const prev = state.config?.pcOutput || {};
    sendCmd({
      type: 'set_pc_output',
      pcOutput: {
        ...prev,
        dsuEnabled: pcDsuChk.checked,
        keyboardEnabled: pcKbChk.checked,
        mouseAimEnabled: pcMouseChk.checked,
        virtualPadAuto: pcVpadChk.checked,
        activeKeyPreset: pcKeyPresetSel.value,
        mouseAimSource: pcMouseSrcSel.value,
        mouseAimSlot: Number(pcMouseSlotSel.value),
        mouseAimSens: Number(pcMouseSens.value),
      },
    });
  }

  function renderDSUStats() {
    const stats = state.dsuStats;
    const dsuPort = state.meta?.dsuPort || 26760;
    const clients = stats?.clients || [];
    if (clients.length > 0) {
      dsuDot.className = 'dot ok';
      dsuPillText.textContent = `DSU 127.0.0.1:${dsuPort} • ${clients.length} Emu Aktif`;
      emulatorStatusBox.className = 'emulator-box ok';
      emulatorStatusText.innerHTML = `<strong>Terhubung!</strong> ${clients.map((c) => `${c.addr} (Slot ${(c.slots || []).join(',')})`).join(' • ')}`;
    } else {
      dsuDot.className = 'dot';
      dsuPillText.textContent = `DSU UDP 127.0.0.1:${dsuPort}`;
      emulatorStatusBox.className = 'emulator-box';
      emulatorStatusText.innerHTML = `Siap menerima koneksi! Tambahkan <code>127.0.0.1:${dsuPort}</code> di Dolphin / Cemu / Yuzu / Ryujinx.`;
    }
  }

  function renderGlobalSection() {
    const cfg = state.config;
    if (!cfg) return;
    globalProfileSelect.innerHTML = '';

    const gBuiltin = document.createElement('optgroup'); gBuiltin.label = 'Built-in Presets';
    const gCustom = document.createElement('optgroup'); gCustom.label = 'Custom Profiles (Laptop)';
    const gShared = document.createElement('optgroup'); gShared.label = 'Shared Vault (Buatan Device)';
    let hasCustom = false, hasShared = false;

    for (const p of state.profiles) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.isShared ? `☁ ${p.name} (${p.authorDevice || 'Device'})` : (p.isBuiltin ? `${p.name} — ${p.emulatorHint || ''}` : `★ ${p.name}`);
      if (p.isShared) { gShared.appendChild(opt); hasShared = true; }
      else if (p.isBuiltin) gBuiltin.appendChild(opt);
      else { gCustom.appendChild(opt); hasCustom = true; }
    }
    globalProfileSelect.appendChild(gBuiltin);
    if (hasCustom) globalProfileSelect.appendChild(gCustom);
    if (hasShared) globalProfileSelect.appendChild(gShared);
    globalProfileSelect.value = cfg.globalProfileId || 'wii_remote';

    const activeProf = state.profiles.find((p) => p.id === cfg.globalProfileId) || state.profiles[0];
    if (activeProf) {
      autoModeName.textContent = activeProf.name;
      globalProfileDesc.innerHTML = `<strong>${escapeHtml(activeProf.name)}</strong> • Layout: <code>${activeProf.layout}</code> • Motion: <code>${activeProf.motionMode || 'full'}</code> • Gyro: <strong>${Number(activeProf.gyroSensitivity || 1).toFixed(1)}x</strong>`;
    }

    const s0 = state.slots[0], s1 = state.slots[1];
    const allGlobal = state.slots.every((s) => s.config?.mode !== 'override');
    const activeBundle = (() => {
      if (s0?.config?.mode === 'override' && s0?.config?.profileId === 'wii_nunchuk' && s1?.config?.mode === 'override' && s1?.config?.profileId === 'wii_remote') return 'dolphin_nunchuk_2p';
      if (s0?.config?.mode === 'override' && s0?.config?.profileId === 'joycon_left' && s1?.config?.mode === 'override' && s1?.config?.profileId === 'joycon_right') return 'switch_joycon_pair';
      if (!allGlobal) return '';
      if (cfg.pcOutput?.keyboardEnabled && cfg.globalProfileId === 'xbox_360') return 'pc_wlan';
      return { wii_remote: 'dolphin_wiimote', wii_sideways: 'dolphin_sideways', wii_combo: 'dolphin_combo_1p', wii_classic: 'cemu_classic', switch_pro: 'switch_pro', xbox_360: 'xbox_360', ds4: 'ds4' }[cfg.globalProfileId] || '';
    })();
    bundleGrid.querySelectorAll('.bundle-btn').forEach((btn) => btn.classList.toggle('active', btn.dataset.bundle === activeBundle));

    const customs = state.profiles.filter((p) => !p.isBuiltin && !p.isShared);
    customProfilesBar.classList.toggle('hidden', customs.length === 0);
    customProfilesList.innerHTML = '';
    for (const cp of customs) {
      const chip = document.createElement('div');
      chip.className = `custom-chip${cp.id === cfg.globalProfileId ? ' active' : ''}`;
      const nm = document.createElement('span'); nm.className = 'chip-name'; nm.textContent = cp.name;
      nm.addEventListener('click', () => { sendCmd({ type: 'set_global_profile', profileId: cp.id }); toast(`Mode Global: ${cp.name}`); });
      const ed = document.createElement('button'); ed.type = 'button'; ed.className = 'chip-act'; ed.textContent = '✎';
      ed.addEventListener('click', () => openProfileModal(cp));
      const dl = document.createElement('button'); dl.type = 'button'; dl.className = 'chip-act del'; dl.textContent = '✕';
      dl.addEventListener('click', () => { if (confirm(`Hapus "${cp.name}"?`)) sendCmd({ type: 'delete_profile', profileId: cp.id }); });
      chip.append(nm, ed, dl);
      customProfilesList.appendChild(chip);
    }
  }

  function renderSharedVault() {
    const shared = state.config?.sharedProfiles || [];
    sharedVaultGrid.innerHTML = '';
    if (!shared.length) {
      sharedVaultGrid.innerHTML = `<div class="telemetry-empty">Belum ada custom layout dari HP. Buka tombol <strong>✎ Custom</strong> di HP untuk membuat &amp; mengirim layout, atau klik <strong>Import Kode DSU1</strong>.</div>`;
      return;
    }
    for (const sp of shared) {
      const card = document.createElement('div');
      card.className = 'vault-card';
      const itemCount = sp.customLayout?.items?.length || 0;
      card.innerHTML = `
        <div class="vault-card-head">
          <div>
            <strong>${escapeHtml(sp.name)}</strong>
            <small>Buatan: ${escapeHtml(sp.authorDevice || 'Device')} • ${sp.orientation} ${itemCount ? `• ${itemCount} tombol` : ''}</small>
            <small>Motion: <code>${sp.motionMode || 'full'}</code> • Gyro ${Number(sp.gyroSensitivity || 1).toFixed(1)}x</small>
          </div>
        </div>
      `;
      const btns = document.createElement('div');
      btns.className = 'vault-btns';

      const bGlobal = document.createElement('button'); bGlobal.type = 'button'; bGlobal.className = 'btn sm primary'; bGlobal.textContent = 'Apply Global';
      bGlobal.addEventListener('click', () => { sendCmd({ type: 'set_global_profile', profileId: sp.id }); toast(`Semua HP memakai "${sp.name}"!`); });

      const sel = document.createElement('select'); sel.className = 'select sm'; sel.style.width = 'auto';
      sel.innerHTML = `<option value="">Apply ke...</option><option value="0">Slot P1</option><option value="1">Slot P2</option><option value="2">Slot P3</option><option value="3">Slot P4</option>`;
      sel.addEventListener('change', () => {
        if (sel.value === '') return;
        sendCmd({ type: 'set_slot_config', slot: Number(sel.value), slotConfig: { mode: 'override', profileId: sp.id } });
        toast(`Slot P${Number(sel.value) + 1} memakai "${sp.name}"`);
        sel.value = '';
      });

      const bCode = document.createElement('button'); bCode.type = 'button'; bCode.className = 'btn sm ghost'; bCode.textContent = 'Copy Kode';
      bCode.addEventListener('click', async () => {
        const code = encodeShareCode(sp);
        try { await navigator.clipboard.writeText(code); toast(`Kode DSU1 untuk "${sp.name}" di-copy!`); } catch { prompt('Copy kode share:', code); }
      });

      const bDel = document.createElement('button'); bDel.type = 'button'; bDel.className = 'btn sm danger'; bDel.textContent = 'Hapus';
      bDel.addEventListener('click', () => { if (confirm(`Hapus "${sp.name}" dari Laptop Vault?`)) sendCmd({ type: 'delete_profile', profileId: sp.id }); });

      btns.append(bGlobal, sel, bCode, bDel);
      card.append(btns);
      sharedVaultGrid.appendChild(card);
    }
  }

  function slotIconSvg(layout) {
    if (layout === 'wii_remote' || layout === 'wii_nunchuk') {
      return '<svg viewBox="0 0 20 30" width="16" height="22" fill="none"><rect x="4" y="2" width="12" height="26" rx="3.5" stroke="currentColor" stroke-width="2"/><circle cx="10" cy="13" r="2" fill="#00c2e0"/></svg>';
    }
    if (layout === 'joycon_left') {
      return '<svg viewBox="0 0 20 30" width="16" height="22" fill="none"><rect x="4" y="2" width="12" height="26" rx="6" stroke="#00c2e0" stroke-width="2" fill="rgba(0,194,224,0.14)"/><circle cx="10" cy="10" r="2.2" fill="#00c2e0"/></svg>';
    }
    if (layout === 'joycon_right') {
      return '<svg viewBox="0 0 20 30" width="16" height="22" fill="none"><rect x="4" y="2" width="12" height="26" rx="6" stroke="#ff4f5e" stroke-width="2" fill="rgba(255,79,94,0.14)"/><circle cx="10" cy="19" r="2.2" fill="#ff4f5e"/></svg>';
    }
    return '<svg viewBox="0 0 34 24" width="24" height="18" fill="none"><rect x="2" y="4" width="30" height="16" rx="7" stroke="currentColor" stroke-width="2"/><circle cx="10" cy="12" r="2.2" fill="#00c2e0"/><circle cx="24" cy="10" r="1.4" fill="currentColor"/><circle cx="24" cy="14" r="1.4" fill="#ff4f5e"/></svg>';
  }

  function renderSlots() {
    const connectedCount = state.slots.filter((s) => Boolean(s.player)).length;
    connectedCountBadge.textContent = `${connectedCount} / ${state.slots.length || 4} HP`;
    slotsGrid.innerHTML = '';

    for (const slotObj of state.slots) {
      const s = slotObj.slot, p = slotObj.player;
      const sc = slotObj.config || { mode: 'global', profileId: state.config?.globalProfileId || 'wii_remote' };
      const isOverride = sc.mode === 'override';
      const prof = slotObj.resolvedProfile || {};

      const card = document.createElement('div');
      card.className = `slot-card${p ? ' connected' : ''}${isOverride ? ' override' : ''}${p?.muted ? ' muted' : ''}`;
      card.dataset.slot = String(s);

      const head = document.createElement('div'); head.className = 'slot-head';
      head.innerHTML = `<div class="slot-id"><span class="slot-num">P${s + 1}</span><span class="slot-ico">${slotIconSvg(prof.layout)}</span><span class="slot-dsu">${slotObj.dsuName}</span></div>`;
      const badges = document.createElement('div'); badges.className = 'slot-badges';
      const modePill = document.createElement('span'); modePill.className = `pill ${isOverride ? 'override' : 'global'}`;
      modePill.textContent = isOverride ? `Custom: ${prof.name}` : `Global: ${prof.name}`;
      badges.appendChild(modePill);

      if (p) {
        if (p.localCustom) {
          const lc = document.createElement('span'); lc.className = 'pill warn'; lc.textContent = `Cache HP: ${p.localCustom}`;
          badges.appendChild(lc);
        }
        const dev = document.createElement('span'); dev.className = 'pill ok'; dev.textContent = `${p.deviceLabel || 'HP'} • ${(p.inputSource || 'touch').toUpperCase()}`;
        badges.appendChild(dev);
        const gb = document.createElement('span'); gb.className = `pill ${p.gyroActive ? 'ok' : (p.secureCtx ? '' : 'warn')}`; gb.dataset.gyroBadge = String(s);
        gb.textContent = p.gyroActive ? 'GYRO ON' : (p.secureCtx ? 'GYRO IDLE' : 'HTTP');
        badges.appendChild(gb);
      } else {
        const w = document.createElement('span'); w.className = 'pill'; w.textContent = 'Kosong'; badges.appendChild(w);
      }
      head.append(badges); card.append(head);

      const toggle = document.createElement('div'); toggle.className = 'mode-toggle';
      const gBtn = document.createElement('button'); gBtn.type = 'button'; gBtn.className = `mode-opt global${!isOverride ? ' active' : ''}`; gBtn.textContent = '🌐 Ikuti Global';
      gBtn.addEventListener('click', () => sendCmd({ type: 'set_slot_config', slot: s, slotConfig: { mode: 'global', profileId: state.config?.globalProfileId || 'wii_remote' } }));
      const oBtn = document.createElement('button'); oBtn.type = 'button'; oBtn.className = `mode-opt override${isOverride ? ' active' : ''}`; oBtn.textContent = '🎛️ Profil Sendiri';
      oBtn.addEventListener('click', () => sendCmd({ type: 'set_slot_config', slot: s, slotConfig: { ...sc, mode: 'override', profileId: sc.profileId || state.config?.globalProfileId || 'wii_remote' } }));
      toggle.append(gBtn, oBtn); card.append(toggle);

      if (isOverride) {
        const ob = document.createElement('div'); ob.className = 'override-box';
        const profSel = document.createElement('select'); profSel.className = 'select sm';
        for (const item of state.profiles) {
          const opt = document.createElement('option'); opt.value = item.id;
          opt.textContent = item.isShared ? `☁ ${item.name}` : (item.isBuiltin ? item.name : `★ ${item.name}`);
          if (item.id === sc.profileId) opt.selected = true;
          profSel.appendChild(opt);
        }
        profSel.addEventListener('change', () => sendCmd({ type: 'set_slot_config', slot: s, slotConfig: { ...sc, mode: 'override', profileId: profSel.value } }));

        const toggles = document.createElement('div'); toggles.className = 'override-toggles';
        const mk = (lbl, chk, fn) => {
          const l = document.createElement('label'); const c = document.createElement('input'); c.type = 'checkbox'; c.checked = Boolean(chk);
          c.addEventListener('change', () => fn(c.checked)); l.append(c, document.createTextNode(lbl)); return l;
        };
        toggles.append(
          mk('Motion', prof.motionEnabled, (v) => sendCmd({ type: 'set_slot_config', slot: s, slotConfig: { ...sc, mode: 'override', motionOverride: v } })),
          mk('Rumble', prof.rumbleEnabled, (v) => sendCmd({ type: 'set_slot_config', slot: s, slotConfig: { ...sc, mode: 'override', rumbleOverride: v } })),
          mk('Swap Y↔R', prof.swapYawRoll, (v) => sendCmd({ type: 'set_slot_config', slot: s, slotConfig: { ...sc, mode: 'override', swapYawRoll: v } })),
          mk('Inv StickY', prof.invertStickY, (v) => sendCmd({ type: 'set_slot_config', slot: s, slotConfig: { ...sc, mode: 'override', invertStickY: v } })),
          mk('Inv Pitch', prof.invertGyroPitch, (v) => sendCmd({ type: 'set_slot_config', slot: s, slotConfig: { ...sc, mode: 'override', invertGyroPitch: v } })),
          mk('Inv Yaw', prof.invertGyroYaw, (v) => sendCmd({ type: 'set_slot_config', slot: s, slotConfig: { ...sc, mode: 'override', invertGyroYaw: v } })),
          mk('Inv Roll', prof.invertGyroRoll, (v) => sendCmd({ type: 'set_slot_config', slot: s, slotConfig: { ...sc, mode: 'override', invertGyroRoll: v } })),
        );

        const sensRow = document.createElement('div'); sensRow.className = 'override-sens';
        const curSens = Number(prof.gyroSensitivity || 1);
        const sSpan = document.createElement('span'); sSpan.textContent = `Gyro ${curSens.toFixed(1)}x`;
        const sRng = document.createElement('input'); sRng.type = 'range'; sRng.min = '0.2'; sRng.max = '4.0'; sRng.step = '0.1'; sRng.value = String(curSens);
        sRng.addEventListener('input', () => { sSpan.textContent = `Gyro ${Number(sRng.value).toFixed(1)}x`; });
        sRng.addEventListener('change', () => sendCmd({ type: 'set_slot_config', slot: s, slotConfig: { ...sc, mode: 'override', gyroSensOverride: Number(sRng.value) } }));
        sensRow.append(sSpan, sRng);

        ob.append(profSel, toggles, sensRow);
        card.append(ob);
      }

      const tel = document.createElement('div'); tel.className = 'telemetry-box';
      if (p) {
        const ks = document.createElement('div'); ks.className = 'keys-strip';
        for (const [k, lbl] of KEY_PILLS) {
          const sp = document.createElement('span'); sp.className = `k-tag${p.state?.[k] ? ' on' : ''}`; sp.dataset.k = k; sp.textContent = lbl; ks.appendChild(sp);
        }
        const ir = document.createElement('div'); ir.className = 'imu-row'; ir.dataset.imu = String(s); ir.textContent = formatTel(p.state);
        tel.append(ks, ir);
      } else {
        tel.innerHTML = `<div class="telemetry-empty">Siap — HP di P${s + 1} memakai <strong>${escapeHtml(prof.name || 'Wii Remote')}</strong></div>`;
      }
      card.append(tel);

      if (p) {
        const acts = document.createElement('div'); acts.className = 'slot-actions';
        const sw = document.createElement('select'); sw.className = 'select sm';
        for (let t = 0; t < state.slots.length; t++) {
          const o = document.createElement('option'); o.value = String(t);
          o.textContent = t === s ? `Slot P${t + 1}` : (state.slots[t]?.player ? `Swap ↔ P${t + 1}` : `Move → P${t + 1}`);
          if (t === s) o.selected = true; sw.appendChild(o);
        }
        sw.addEventListener('change', () => { if (Number(sw.value) !== s) sendCmd({ type: 'reassign', from: s, to: Number(sw.value) }); });
        const rec = document.createElement('button'); rec.type = 'button'; rec.className = 'btn sm ghost'; rec.textContent = 'Recenter';
        rec.addEventListener('click', () => sendCmd({ type: 'recenter', slot: s }));
        const vib = document.createElement('button'); vib.type = 'button'; vib.className = 'btn sm ghost'; vib.textContent = 'Getar';
        vib.addEventListener('click', () => sendCmd({ type: 'vibrate_test', slot: s }));
        const mt = document.createElement('button'); mt.type = 'button'; mt.className = 'btn sm ghost'; mt.textContent = p.muted ? 'Unmute' : 'Mute';
        mt.addEventListener('click', () => sendCmd({ type: 'mute', slot: s, muted: !p.muted }));
        const kk = document.createElement('button'); kk.type = 'button'; kk.className = 'btn sm danger'; kk.textContent = 'Kick';
        kk.addEventListener('click', () => sendCmd({ type: 'kick', slot: s }));
        acts.append(sw, rec, vib, mt, kk); card.append(acts);
      }
      slotsGrid.appendChild(card);
    }
  }

  function formatTel(st) {
    if (!st) return 'LS(0,0) RS(0,0)';
    return `LS(${Number(st.lx||0).toFixed(1)},${Number(st.ly||0).toFixed(1)}) RS(${Number(st.rx||0).toFixed(1)},${Number(st.ry||0).toFixed(1)}) • Acc(${Number(st.accelX||0).toFixed(2)},${Number(st.accelY||0).toFixed(2)},${Number(st.accelZ||0).toFixed(2)}g) • Gyro(${Math.round(st.gyroPitch||0)},${Math.round(st.gyroYaw||0)},${Math.round(st.gyroRoll||0)}°/s)`;
  }
  function updateTelemetry(slot, st, gyroActive) {
    const card = slotsGrid.querySelector(`.slot-card[data-slot="${slot}"]`);
    if (!card) return;
    for (const [k] of KEY_PILLS) { const el = card.querySelector(`.k-tag[data-k="${k}"]`); if (el) el.classList.toggle('on', Boolean(st?.[k])); }
    const ir = card.querySelector(`.imu-row[data-imu="${slot}"]`); if (ir) ir.textContent = formatTel(st);
    const gb = card.querySelector(`[data-gyro-badge="${slot}"]`); if (gb && gyroActive) { gb.className = 'pill ok'; gb.textContent = 'GYRO ON'; }
  }

  // Modal helpers
  function renderRemapTags() {
    remapTags.innerHTML = '';
    for (const [src, dst] of Object.entries(draftButtonMap)) {
      const t = document.createElement('span'); t.className = 'remap-tag'; t.innerHTML = `<code>${src}</code> &rarr; <code>${dst}</code>`;
      const b = document.createElement('button'); b.type = 'button'; b.textContent = '×';
      b.addEventListener('click', () => { delete draftButtonMap[src]; renderRemapTags(); });
      t.append(b); remapTags.append(t);
    }
  }
  function openProfileModal(existing = null, defaultApply = 'none') {
    profileModalTitle.textContent = existing?.id ? `Edit: ${existing.name}` : 'Buat Custom Profile Baru';
    pfId.value = existing?.id || ''; pfName.value = existing?.name || '';
    pfLayout.value = existing?.layout && existing.layout !== 'custom' ? existing.layout : 'wii_remote';
    pfOrientation.value = existing?.orientation || 'portrait';
    pfMotionMode.value = existing?.motionMode || (existing?.motionEnabled === false ? 'off' : 'full');
    pfGyroSens.value = String(existing?.gyroSensitivity || 1); pfGyroSensVal.textContent = `${Number(pfGyroSens.value).toFixed(1)}x`;
    pfAccelSens.value = String(existing?.accelSensitivity || 1); pfAccelSensVal.textContent = `${Number(pfAccelSens.value).toFixed(1)}x`;
    pfDeadzone.value = String(existing?.gyroDeadzone ?? 0.6); pfDeadzoneVal.textContent = `${Number(pfDeadzone.value).toFixed(1)}°/s`;
    pfSmooth.value = String(existing?.gyroSmoothing ?? 0.25); pfSmoothVal.textContent = `${Math.round(Number(pfSmooth.value) * 100)}%`;
    pfRumble.checked = existing ? Boolean(existing.rumbleEnabled) : true;
    pfSwapYR.checked = Boolean(existing?.swapYawRoll);
    pfMagic.checked = Boolean(existing?.magicSwipe);
    pfLock.checked = Boolean(existing?.buttonLockEnabled);
    pfInvStickY.checked = Boolean(existing?.invertStickY);
    pfInvPitch.checked = Boolean(existing?.invertGyroPitch);
    pfInvYaw.checked = Boolean(existing?.invertGyroYaw);
    pfInvRoll.checked = Boolean(existing?.invertGyroRoll);
    pfApplyTarget.value = defaultApply;
    draftButtonMap = { ...(existing?.buttonMap || {}) };
    renderRemapTags();
    profileModal.classList.remove('hidden');
  }

  // Events
  protoSwitch.addEventListener('click', (e) => { const b = e.target.closest('.proto-btn'); if (b && !b.disabled) sendCmd({ type: 'set_preferred_proto', proto: b.dataset.proto }); });
  ipSelect.addEventListener('change', refreshQR);
  copyUrlBtn.addEventListener('click', async () => { try { await navigator.clipboard.writeText(activeJoinUrl()); toast('URL di-copy!'); } catch {} });
  dsuCopyBtn.addEventListener('click', async () => { try { await navigator.clipboard.writeText(`127.0.0.1:${state.meta?.dsuPort || 26760}`); toast('Alamat DSU di-copy!'); } catch {} });

  [pcDsuChk, pcKbChk, pcMouseChk, pcVpadChk, pcMouseSrcSel, pcMouseSlotSel].forEach((el) => el.addEventListener('change', pushPCOutput));
  pcMouseSens.addEventListener('input', () => { pcMouseSensV.textContent = `${Number(pcMouseSens.value).toFixed(1)}x`; });
  pcMouseSens.addEventListener('change', pushPCOutput);
  pcKeyPresetSel.addEventListener('change', () => { sendCmd({ type: 'set_pc_key_preset', preset: pcKeyPresetSel.value }); toast(`Keymap PC: ${pcKeyPresetSel.value.toUpperCase()}`); });

  bundleGrid.addEventListener('click', (e) => {
    const b = e.target.closest('.bundle-btn'); if (!b) return;
    sendCmd({ type: 'apply_bundle', bundleId: b.dataset.bundle });
    toast(`Preset diterapkan: ${b.querySelector('strong').textContent}`);
  });
  globalProfileSelect.addEventListener('change', () => { sendCmd({ type: 'set_global_profile', profileId: globalProfileSelect.value }); toast('Mode Global diperbarui!'); });
  recenterAllBtn.addEventListener('click', () => { sendCmd({ type: 'recenter', slot: -1 }); toast('Recenter Gyro dikirim ke semua HP'); });
  resetAllGlobalBtn.addEventListener('click', () => { sendCmd({ type: 'reset_all_global' }); toast('Semua slot kembali ke Mode Global'); });

  openProfileModalBtn.addEventListener('click', () => openProfileModal());
  openImportBtn.addEventListener('click', () => { $('importCodeInput').value = ''; $('importModal').classList.remove('hidden'); });
  openGuideModalBtn.addEventListener('click', () => $('guideModal').classList.remove('hidden'));
  document.querySelectorAll('[data-close-modal]').forEach((el) => el.addEventListener('click', () => $(el.dataset.closeModal).classList.add('hidden')));

  $('doImportBtn').addEventListener('click', () => {
    try {
      const prof = decodeShareCode($('importCodeInput').value);
      const tgt = $('importApplyTarget').value;
      const msg = { type: 'import_shared_profile', profile: prof, applyToGlobal: tgt === 'global' };
      if (tgt.startsWith('slot_')) msg.applyToSlot = Number(tgt.replace('slot_', ''));
      sendCmd(msg);
      $('importModal').classList.add('hidden');
      toast(`Imported "${prof.name}" ke Laptop Vault!`);
    } catch (err) { toast('Kode tidak valid: ' + err.message); }
  });

  pfGyroSens.addEventListener('input', () => { pfGyroSensVal.textContent = `${Number(pfGyroSens.value).toFixed(1)}x`; });
  pfAccelSens.addEventListener('input', () => { pfAccelSensVal.textContent = `${Number(pfAccelSens.value).toFixed(1)}x`; });
  pfDeadzone.addEventListener('input', () => { pfDeadzoneVal.textContent = `${Number(pfDeadzone.value).toFixed(1)}°/s`; });
  pfSmooth.addEventListener('input', () => { pfSmoothVal.textContent = `${Math.round(Number(pfSmooth.value) * 100)}%`; });
  addRemapBtn.addEventListener('click', () => { if (remapSrc.value && remapDst.value) { draftButtonMap[remapSrc.value] = remapDst.value; remapSrc.value = remapDst.value = ''; renderRemapTags(); } });

  profileForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const tgt = pfApplyTarget.value;
    const payload = {
      type: 'save_profile',
      profile: {
        id: pfId.value.trim(), name: pfName.value.trim() || 'Custom Profile', emulatorHint: 'Custom',
        layout: pfLayout.value, orientation: pfOrientation.value,
        motionMode: pfMotionMode.value, motionEnabled: pfMotionMode.value !== 'off',
        gyroSensitivity: Number(pfGyroSens.value), accelSensitivity: Number(pfAccelSens.value),
        gyroDeadzone: Number(pfDeadzone.value), gyroSmoothing: Number(pfSmooth.value),
        swapYawRoll: pfSwapYR.checked, invertGyroPitch: pfInvPitch.checked, invertGyroYaw: pfInvYaw.checked, invertGyroRoll: pfInvRoll.checked,
        invertStickY: pfInvStickY.checked, rumbleEnabled: pfRumble.checked, magicSwipe: pfMagic.checked, buttonLockEnabled: pfLock.checked,
        touchPointerMode: 'ir', buttonMap: draftButtonMap,
      },
      applyToGlobal: tgt === 'global',
    };
    if (tgt.startsWith('slot_')) payload.applyToSlot = Number(tgt.replace('slot_', ''));
    sendCmd(payload);
    profileModal.classList.add('hidden');
    toast(`Profile "${payload.profile.name}" disimpan!`);
  });

  document.querySelectorAll('[data-ini]').forEach((btn) => btn.addEventListener('click', () => {
    const slot = Number(iniSlotSelect.value || 0);
    window.location.href = `/api/dolphin-ini?type=${encodeURIComponent(btn.dataset.ini)}&slot=${slot}&nunchukSlot=${slot === 0 ? 1 : 0}&download=1`;
  }));

  function connect() {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const sock = new WebSocket(`${proto}//${window.location.host}/ws?role=host`);
    ws = sock;
    sock.addEventListener('message', (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.type === 'state') {
        state = { meta: msg.meta, config: msg.config, profiles: msg.profiles || [], slots: msg.slots || [], dsuStats: msg.dsuStats || null };
        renderMetaAndQR(); renderPCOutput(); renderDSUStats(); renderGlobalSection(); renderSharedVault(); renderSlots();
      } else if (msg.type === 'dsu_stats') {
        state.dsuStats = msg.dsuStats;
        if (msg.pcStatus && state.meta) state.meta.pcStatus = msg.pcStatus;
        renderDSUStats(); renderPCOutput();
      } else if (msg.type === 'input') {
        updateTelemetry(msg.slot, msg.state, msg.gyroActive);
      }
    });
    sock.addEventListener('close', () => { if (ws === sock) ws = null; setTimeout(connect, 1500); });
  }
  connect();
})();
