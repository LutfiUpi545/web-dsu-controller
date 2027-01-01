#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const dgram = require('node:dgram');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const tls = require('node:tls');
const path = require('node:path');

const HTTP_PORT = 18765;
const HTTPS_PORT = 18766;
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

function httpGet(urlStr, isHttps = false) {
  return new Promise((resolve, reject) => {
    const mod = isHttps ? https : http;
    const req = mod.get(urlStr, isHttps ? { rejectUnauthorized: false } : {}, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
  });
}

class MiniWS {
  constructor(port, reqPath, useTLS = false) {
    this.queue = [];
    this.waiters = [];
    this.buf = Buffer.alloc(0);
    this.ready = new Promise((resolve, reject) => {
      const key = crypto.randomBytes(16).toString('base64');
      const sock = useTLS
        ? tls.connect({ host: '127.0.0.1', port, rejectUnauthorized: false })
        : net.connect({ host: '127.0.0.1', port });
      this.sock = sock;
      let upgraded = false;

      sock.on('error', reject);
      sock.on(useTLS ? 'secureConnect' : 'connect', () => {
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
    '--https-port', String(HTTPS_PORT),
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

    // 1. Verify Rust HTTP + Built-in Self-Signed HTTPS (rustls), Cert, QR SVG & Dolphin .ini
    const metaRes = await httpGet(`http://127.0.0.1:${HTTP_PORT}/api/meta`);
    assert.equal(metaRes.status, 200);
    const metaJson = JSON.parse(metaRes.body.toString('utf8'));
    assert.equal(metaJson.meta.version, '2.2.2');
    assert.equal(metaJson.meta.httpsEnabled, true, 'Built-in Rust HTTPS must be enabled');
    assert.equal(metaJson.meta.httpsPort, HTTPS_PORT);
    assert.equal(metaJson.meta.preferredProto, 'https');

    const httpsHome = await httpGet(`https://127.0.0.1:${HTTPS_PORT}/`, true);
    assert.equal(httpsHome.status, 200);
    assert.ok(httpsHome.body.toString('utf8').includes('DSU Web Controller'));

    // Regression test: controller.js is >64KB (rustls internal buffer limit), verify full download over HTTPS!
    const expectedCtrlSize = fs.statSync(path.resolve(__dirname, '../public/controller.js')).size;
    const httpsCtrl = await httpGet(`https://127.0.0.1:${HTTPS_PORT}/controller.js`, true);
    assert.equal(httpsCtrl.status, 200);
    assert.equal(httpsCtrl.body.length, expectedCtrlSize, 'Full 75KB controller.js must stream over HTTPS without truncation');

    const httpsCss = await httpGet(`https://127.0.0.1:${HTTPS_PORT}/styles.css`, true);
    assert.equal(httpsCss.status, 200);
    assert.ok(httpsCss.body.length > 5000);

    const certRes = await httpGet(`http://127.0.0.1:${HTTP_PORT}/api/cert.crt`);
    assert.equal(certRes.status, 200);
    assert.ok(certRes.body.length > 200, 'DER certificate served on /api/cert.crt');

    const qrRes = await httpGet(`http://127.0.0.1:${HTTP_PORT}/api/qr.svg`);
    assert.equal(qrRes.status, 200);
    assert.ok(qrRes.body.toString('utf8').includes('<svg'));

    const iniRes = await httpGet(`http://127.0.0.1:${HTTP_PORT}/api/dolphin-ini?type=wiimote&slot=0`);
    assert.equal(iniRes.status, 200);
    assert.ok(iniRes.body.toString('utf8').includes('Device = DSUClient/0/'));
    console.log('✓ 1. Rust HTTP + Built-in HTTPS (rustls), /api/cert.crt, QR SVG & Dolphin .ini verified');

    // 2. Connect Host WS, vPad WS, P1 over ws:// and P2 over wss:// (TLS!)
    const host = await new MiniWS(HTTP_PORT, '/ws?role=host', false).ready;
    const initHost = await host.waitMsg((m) => m.type === 'state');
    assert.equal(initHost.meta.preferredProto, 'https');

    // Verify toggling HTTP <-> HTTPS from Host Dashboard
    host.sendJSON({ type: 'set_preferred_proto', proto: 'http' });
    const httpProtoState = await host.waitMsg((m) => m.type === 'state' && m.meta.preferredProto === 'http');
    assert.equal(httpProtoState.meta.preferredProto, 'http');
    host.sendJSON({ type: 'set_preferred_proto', proto: 'https' });
    const httpsProtoState = await host.waitMsg((m) => m.type === 'state' && m.meta.preferredProto === 'https');
    assert.equal(httpsProtoState.meta.preferredProto, 'https');

    const vpad = await new MiniWS(HTTP_PORT, '/ws?role=vpad', false).ready;
    const p1 = await new MiniWS(HTTP_PORT, '/ws?role=player', false).ready;
    const p1Assign = await p1.waitMsg((m) => m.type === 'assign');
    assert.equal(p1Assign.slot, 0);

    const p2 = await new MiniWS(HTTPS_PORT, '/ws?role=player', true).ready;
    const p2Assign = await p2.waitMsg((m) => m.type === 'assign');
    assert.equal(p2Assign.slot, 1);
    console.log('✓ 2. Host HTTP↔HTTPS toggle, vPad WS, P1 (ws://) & P2 (wss:// TLS) verified');

    // 3. Shared Device Vault (P1 -> Laptop -> P2 over wss:// + REST API)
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
    console.log('✓ 3. Shared Device Vault (P1 -> Laptop -> P2 over wss://) verified');

    // 4. Simultaneous Cemuhook DSU UDP + PC WLAN vPad WS + Rumble over wss://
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

    udp.send(buildDSUC(0x110002, Buffer.from([1, 1, 0, 0, 0, 0, 0, 0, 0, 200])), DSU_PORT, '127.0.0.1');
    const rumbleWs = await p2.waitMsg((m) => m.type === 'rumble');
    assert.equal(rumbleWs.intensity, 200);
    console.log('✓ 4. Full Cemuhook DSU UDP + vPad WS + Rumble over wss:// verified');

    // 5. Test HTTPS SSE (/api/p/events) + HTTPS POST (/api/p/msg) fallback (iOS Safari / mobile self-signed fix!)
    const sseAssign = await new Promise((resolve, reject) => {
      const req = https.get(`https://127.0.0.1:${HTTPS_PORT}/api/p/events?slot=2`, { rejectUnauthorized: false }, (res) => {
        let buf = '';
        res.on('data', (chunk) => {
          buf += chunk.toString('utf8');
          const idx = buf.indexOf('\n\n');
          if (idx !== -1) {
            const line = buf.slice(0, idx).split('\n').find((l) => l.startsWith('data: '));
            if (line) resolve({ msg: JSON.parse(line.slice(6)), req });
          }
        });
      });
      req.on('error', reject);
    });
    assert.equal(sseAssign.msg.type, 'assign');
    assert.equal(sseAssign.msg.slot, 2);
    assert.ok(sseAssign.msg.sid, 'SSE assign includes sid');

    const postBody = JSON.stringify({
      type: 'input',
      src: 'gyro',
      gyroActive: true,
      state: { triangle: true, gyroPitch: 15.0, accelY: -1.0 },
    });
    const postStatus = await new Promise((resolve, reject) => {
      const req = https.request({
        host: '127.0.0.1',
        port: HTTPS_PORT,
        path: `/api/p/msg?sid=${encodeURIComponent(sseAssign.msg.sid)}`,
        method: 'POST',
        rejectUnauthorized: false,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(postBody) },
      }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.on('error', reject);
      req.write(postBody);
      req.end();
    });
    assert.equal(postStatus, 200);
    const padSse = await waitUdp((p) => p.msgType === 0x100002 && p.body[0] === 2 && (p.body[17] & 0x10) === 0x10);
    assert.equal(padSse.raw.length, 100);
    sseAssign.req.destroy();
    console.log('✓ 5. HTTPS SSE (/api/p/events) + POST (/api/p/msg) fallback -> Cemuhook DSU UDP verified!');

    udp.close(); vpad.close(); p1.close(); p2.close(); host.close();
    console.log('\nALL RUST v2.2.2 (HTTPS + WSS + SSE Fallback + DSU + WLAN) E2E TESTS PASSED!');
  } catch (err) {
    console.error('E2E FAILED:', err);
    console.error('Server logs:\n', logs);
    process.exitCode = 1;
  } finally {
    cleanup();
  }
}

run();
