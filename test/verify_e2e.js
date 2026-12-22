#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const dgram = require('node:dgram');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const HTTP_PORT = 18765;
const DSU_PORT = 26769;
const BIN = path.resolve(__dirname, '../dist/DSUWebBridge-linux');
const CFG_FILE = path.resolve(__dirname, '../dist/.test-config-rs.json');

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function buildDSUC(msgType, bodyBuf = Buffer.alloc(0), clientId = 0x12345678) {
  const pkt = Buffer.alloc(20 + bodyBuf.length);
  pkt.write('DSUC', 0, 'ascii');
  pkt.writeUInt16LE(1001, 4);
  pkt.writeUInt16LE(4 + bodyBuf.length, 6);
  pkt.writeUInt32LE(0, 8);
  pkt.writeUInt32LE(clientId, 12);
  pkt.writeUInt32LE(msgType, 16);
  bodyBuf.copy(pkt, 20);
  pkt.writeUInt32LE(crc32(pkt), 8);
  return pkt;
}

function verifyDSUS(pkt) {
  assert.equal(pkt.subarray(0, 4).toString('ascii'), 'DSUS', 'DSUS magic');
  assert.equal(pkt.readUInt16LE(4), 1001, 'protocol version 1001');
  const len = pkt.readUInt16LE(6);
  assert.equal(pkt.length, 16 + len, 'packet length matches header');
  const gotCrc = pkt.readUInt32LE(8);
  const copy = Buffer.from(pkt);
  copy.writeUInt32LE(0, 8);
  assert.equal(gotCrc, crc32(copy), 'DSUS CRC32 valid');
  return { msgType: pkt.readUInt32LE(16), body: pkt.subarray(20) };
}

function httpGet(urlStr) {
  return new Promise((resolve, reject) => {
    const req = http.get(urlStr, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
  });
}

class MiniWS {
  constructor(port, reqPath) {
    this.queue = [];
    this.waiters = [];
    this.buf = Buffer.alloc(0);
    this.ready = new Promise((resolve, reject) => {
      const key = crypto.randomBytes(16).toString('base64');
      const sock = net.connect({ host: '127.0.0.1', port });
      this.sock = sock;
      let upgraded = false;

      sock.on('error', reject);
      sock.on('connect', () => {
        sock.write(
          `GET ${reqPath} HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${port}\r\n` +
          `Upgrade: websocket\r\n` +
          `Connection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${key}\r\n` +
          `Sec-WebSocket-Version: 13\r\n\r\n`
        );
      });

      sock.on('data', (chunk) => {
        this.buf = Buffer.concat([this.buf, chunk]);
        if (!upgraded) {
          const idx = this.buf.indexOf('\r\n\r\n');
          if (idx === -1) return;
          const hdr = this.buf.subarray(0, idx).toString('utf8');
          if (!hdr.includes('101 Switching Protocols')) {
            return reject(new Error('WS upgrade failed: ' + hdr));
          }
          this.buf = this.buf.subarray(idx + 4);
          upgraded = true;
          resolve(this);
        }
        this._drainFrames();
      });
    });
  }

  _drainFrames() {
    while (this.buf.length >= 2) {
      const b0 = this.buf[0];
      const b1 = this.buf[1];
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        len = Number(this.buf.readBigUInt64BE(2));
        off = 10;
      }
      if (this.buf.length < off + len) return;
      const payload = this.buf.subarray(off, off + len);
      this.buf = this.buf.subarray(off + len);
      if ((b0 & 0x0f) === 0x01) {
        const msg = JSON.parse(payload.toString('utf8'));
        const idx = this.waiters.findIndex((w) => w.pred(msg));
        if (idx >= 0) {
          const w = this.waiters.splice(idx, 1)[0];
          clearTimeout(w.timer);
          w.resolve(msg);
        } else {
          this.queue.push(msg);
        }
      }
    }
  }

  sendJSON(obj) {
    const payload = Buffer.from(JSON.stringify(obj), 'utf8');
    const mask = crypto.randomBytes(4);
    let hdr;
    if (payload.length < 126) {
      hdr = Buffer.from([0x81, 0x80 | payload.length]);
    } else {
      hdr = Buffer.alloc(4);
      hdr[0] = 0x81;
      hdr[1] = 0x80 | 126;
      hdr.writeUInt16BE(payload.length, 2);
    }
    const masked = Buffer.alloc(payload.length);
    for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i & 3];
    this.sock.write(Buffer.concat([hdr, mask, masked]));
  }

  waitMsg(pred, timeoutMs = 4000) {
    const idx = this.queue.findIndex(pred);
    if (idx >= 0) return Promise.resolve(this.queue.splice(idx, 1)[0]);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timeout waiting for WS message')), timeoutMs);
      this.waiters.push({ pred, resolve, timer });
    });
  }

  close() {
    try { this.sock.destroy(); } catch {}
  }
}

async function run() {
  try { fs.unlinkSync(CFG_FILE); } catch {}

  const proc = spawn(BIN, [
    '--port', String(HTTP_PORT),
    '--dsu-port', String(DSU_PORT),
    '--no-open',
    '--config', CFG_FILE,
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  let logs = '';
  proc.stdout.on('data', (d) => { logs += d.toString(); });
  proc.stderr.on('data', (d) => { logs += d.toString(); });

  const cleanup = () => {
    try { proc.kill('SIGTERM'); } catch {}
    try { fs.unlinkSync(CFG_FILE); } catch {}
  };

  try {
    for (let i = 0; i < 40; i++) {
      try {
        const r = await httpGet(`http://127.0.0.1:${HTTP_PORT}/api/meta`);
        if (r.status === 200) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }

    // 1. Verify Pure Rust HTTP endpoints
    const metaRes = await httpGet(`http://127.0.0.1:${HTTP_PORT}/api/meta`);
    assert.equal(metaRes.status, 200);
    const metaJson = JSON.parse(metaRes.body.toString('utf8'));
    assert.equal(metaJson.meta.version, '2.1.0');
    assert.equal(metaJson.meta.engine, 'Rust (Zero-Dep)');
    assert.ok(metaJson.meta.pcStatus.backendName.includes('Rust'));

    const qrRes = await httpGet(`http://127.0.0.1:${HTTP_PORT}/api/qr.svg`);
    assert.equal(qrRes.status, 200);
    assert.ok(qrRes.body.toString('utf8').includes('<svg'));

    const iniRes = await httpGet(`http://127.0.0.1:${HTTP_PORT}/api/dolphin-ini?type=wiimote&slot=0`);
    assert.equal(iniRes.status, 200);
    assert.ok(iniRes.body.toString('utf8').includes('Device = DSUClient/0/'));
    console.log('✓ 1. Pure Rust HTTP, embedded UI, QR SVG, Dolphin .ini & PCStatus verified');

    // 2. Connect Host WS, vPad PC WLAN WS, and 2 Phones
    const host = await new MiniWS(HTTP_PORT, '/ws?role=host').ready;
    const initHost = await host.waitMsg((m) => m.type === 'state');
    assert.equal(initHost.config.globalProfileId, 'wii_remote');

    const vpad = await new MiniWS(HTTP_PORT, '/ws?role=vpad').ready;
    const p1 = await new MiniWS(HTTP_PORT, '/ws?role=player').ready;
    const p1Assign = await p1.waitMsg((m) => m.type === 'assign');
    assert.equal(p1Assign.slot, 0);

    const p2 = await new MiniWS(HTTP_PORT, '/ws?role=player').ready;
    const p2Assign = await p2.waitMsg((m) => m.type === 'assign');
    assert.equal(p2Assign.slot, 1);
    console.log('✓ 2. Host WS, vPad PC WLAN WS & 2 Phones auto-assigned Global Wii Remote');

    // 3. Shared Device Vault (P1 -> Laptop -> P2 + REST API)
    const customFromP1 = {
      name: '21:9 FPS Gyro Pro',
      authorDevice: 'iPhone 15',
      layout: 'custom',
      orientation: 'landscape',
      motionMode: 'gyro_only',
      gyroSensitivity: 1.8,
      gyroDeadzone: 1.5,
      swapYawRoll: true,
      customLayout: {
        orientation: 'landscape',
        items: [
          { id: 'ls', type: 'stick_l', label: 'L', x: 14, y: 50, w: 18, h: 36 },
          { id: 'a', type: 'btn', bind: 'cross', label: 'FIRE', x: 86, y: 50, w: 14, h: 28, shape: 'circle', color: 'purple' },
        ],
      },
    };
    p1.sendJSON({ type: 'share_to_host', profile: customFromP1 });
    const [ackP1, vaultP2] = await Promise.all([
      p1.waitMsg((m) => m.type === 'share_ack'),
      p2.waitMsg((m) => m.type === 'shared_vault' && m.sharedProfiles.some((x) => x.name === '21:9 FPS Gyro Pro')),
    ]);
    const sharedId = ackP1.profile.id;
    assert.ok(sharedId.startsWith('shared_'));
    assert.equal(vaultP2.sharedProfiles[0].customLayout.items.length, 2);

    host.sendJSON({ type: 'set_slot_config', slot: 1, slotConfig: { mode: 'override', profileId: sharedId } });
    const p2Applied = await p2.waitMsg((m) => m.type === 'assign' && m.profile.id === sharedId);
    assert.equal(p2Applied.profile.swapYawRoll, true);

    const sharedApi = await httpGet(`http://127.0.0.1:${HTTP_PORT}/api/shared-profiles`);
    assert.equal(sharedApi.status, 200);
    assert.ok(JSON.parse(sharedApi.body.toString('utf8')).sharedProfiles.some((x) => x.id === sharedId));
    console.log('✓ 3. Shared Device Vault (P1 -> Laptop -> P2 + REST API + Config Persistence) verified');

    // 4. Simultaneous Cemuhook DSU UDP + PC WLAN vPad WS + Rumble
    const udp = dgram.createSocket('udp4');
    const udpPackets = [];
    const udpWaiters = [];
    udp.on('message', (msg) => {
      const parsed = verifyDSUS(msg);
      const item = { raw: msg, ...parsed };
      const idx = udpWaiters.findIndex((w) => w.pred(item));
      if (idx >= 0) {
        const w = udpWaiters.splice(idx, 1)[0];
        clearTimeout(w.timer);
        w.resolve(item);
      } else udpPackets.push(item);
    });
    await new Promise((r) => udp.bind(0, '127.0.0.1', r));
    const waitUdp = (pred, ms = 3000) => {
      const idx = udpPackets.findIndex(pred);
      if (idx >= 0) return Promise.resolve(udpPackets.splice(idx, 1)[0]);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timeout waiting for DSU UDP packet')), ms);
        udpWaiters.push({ pred, resolve, timer });
      });
    };

    udp.send(buildDSUC(0x100000), DSU_PORT, '127.0.0.1');
    const verResp = await waitUdp((p) => p.msgType === 0x100000);
    assert.equal(verResp.body.readUInt16LE(0), 1001);

    udp.send(buildDSUC(0x100002, Buffer.alloc(8)), DSU_PORT, '127.0.0.1');

    p2.sendJSON({
      type: 'input',
      src: 'touch',
      gyroActive: true,
      state: {
        cross: true, lx: 0.5, ly: -0.5,
        gyroPitch: 10.0, gyroYaw: 1.0, gyroRoll: 20.0,
        accelX: 0.5, accelY: -0.9, accelZ: 0.2,
      },
    });
    const [pad2, vpad2] = await Promise.all([
      waitUdp((p) => p.msgType === 0x100002 && p.body[0] === 1 && (p.body[17] & 0x40) === 0x40),
      vpad.waitMsg((m) => m.type === 'vpad' && m.slot === 1 && m.state.cross === true),
    ]);
    assert.equal(pad2.raw.length, 100);
    assert.ok(Math.abs(pad2.body.readFloatLE(72) - 36.0) < 0.05, 'SwapYawRoll + 1.8x -> Yaw 36 deg/s');
    assert.ok(Math.abs(pad2.body.readFloatLE(76)) < 0.01, 'Deadzone zeroed small Roll');
    assert.equal(vpad2.state.lx, 0.5);

    // Rumble test (0x110002 -> Phone WS)
    udp.send(buildDSUC(0x110002, Buffer.from([1, 1, 0, 0, 0, 0, 0, 0, 0, 200])), DSU_PORT, '127.0.0.1');
    const rumbleWs = await p2.waitMsg((m) => m.type === 'rumble');
    assert.equal(rumbleWs.intensity, 200);
    console.log('✓ 4. Full Cemuhook DSU UDP (Version, 100B PadData, SwapYawRoll/Deadzone, Rumble) & vPad WS verified');

    // 5. PC WLAN 1-click bundle
    host.sendJSON({ type: 'apply_bundle', bundleId: 'pc_wlan' });
    const pcState = await host.waitMsg((m) => m.type === 'state' && m.config.pcOutput.keyboardEnabled === true && m.config.globalProfileId === 'xbox_360');
    assert.equal(pcState.config.pcOutput.keyboardEnabled, true);
    console.log('✓ 5. PC WLAN 1-Click Preset verified');

    udp.close(); vpad.close(); p1.close(); p2.close(); host.close();
    console.log('\nALL PURE RUST v2.1 E2E TESTS PASSED!');
  } catch (err) {
    console.error('E2E FAILED:', err);
    console.error('Server logs:\n', logs);
    process.exitCode = 1;
  } finally {
    cleanup();
  }
}

run();
