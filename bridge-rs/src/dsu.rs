use std::collections::HashMap;
use std::net::{SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::json::Json;

pub const DSU_DEFAULT_PORT: u16 = 26760;
pub const DSU_PROTOCOL_VERSION: u16 = 1001;
pub const DSU_MAX_SLOTS: usize = 4;

pub const MSG_TYPE_VERSION: u32 = 0x100000;
pub const MSG_TYPE_PORT_INFO: u32 = 0x100001;
pub const MSG_TYPE_PAD_DATA: u32 = 0x100002;
pub const MSG_TYPE_MOTOR_INFO: u32 = 0x110001;
pub const MSG_TYPE_RUMBLE: u32 = 0x110002;

#[derive(Clone, Debug)]
pub struct ControllerState {
    pub connected: bool,
    pub dpad_left: bool,
    pub dpad_down: bool,
    pub dpad_right: bool,
    pub dpad_up: bool,
    pub options: bool,
    pub r3: bool,
    pub l3: bool,
    pub share: bool,
    pub square: bool,
    pub cross: bool,
    pub circle: bool,
    pub triangle: bool,
    pub r1: bool,
    pub l1: bool,
    pub r2: bool,
    pub l2: bool,
    pub home: bool,
    pub touch_btn: bool,
    pub lx: f64,
    pub ly: f64,
    pub rx: f64,
    pub ry: f64,
    pub l2_analog: f64,
    pub r2_analog: f64,
    pub touch1_active: bool,
    pub touch1_id: u8,
    pub touch1_x: u16,
    pub touch1_y: u16,
    pub touch2_active: bool,
    pub touch2_id: u8,
    pub touch2_x: u16,
    pub touch2_y: u16,
    pub accel_x: f32,
    pub accel_y: f32,
    pub accel_z: f32,
    pub gyro_pitch: f32,
    pub gyro_yaw: f32,
    pub gyro_roll: f32,
    pub motion_ts: u64,
    pub battery: u8,
    pub invert_stick_y: bool,
    pub rumble_enabled: bool,
}

impl Default for ControllerState {
    fn default() -> Self {
        Self {
            connected: false,
            dpad_left: false,
            dpad_down: false,
            dpad_right: false,
            dpad_up: false,
            options: false,
            r3: false,
            l3: false,
            share: false,
            square: false,
            cross: false,
            circle: false,
            triangle: false,
            r1: false,
            l1: false,
            r2: false,
            l2: false,
            home: false,
            touch_btn: false,
            lx: 0.0,
            ly: 0.0,
            rx: 0.0,
            ry: 0.0,
            l2_analog: 0.0,
            r2_analog: 0.0,
            touch1_active: false,
            touch1_id: 0,
            touch1_x: 960,
            touch1_y: 470,
            touch2_active: false,
            touch2_id: 1,
            touch2_x: 960,
            touch2_y: 470,
            accel_x: 0.0,
            accel_y: -1.0,
            accel_z: 0.0,
            gyro_pitch: 0.0,
            gyro_yaw: 0.0,
            gyro_roll: 0.0,
            motion_ts: 0,
            battery: 0x05,
            invert_stick_y: false,
            rumble_enabled: true,
        }
    }
}

impl ControllerState {
    pub fn from_json(j: &Json) -> Self {
        let mut s = Self::default();
        s.connected = true;
        s.dpad_left = j.bool_or("dpadLeft", false);
        s.dpad_down = j.bool_or("dpadDown", false);
        s.dpad_right = j.bool_or("dpadRight", false);
        s.dpad_up = j.bool_or("dpadUp", false);
        s.options = j.bool_or("options", false);
        s.r3 = j.bool_or("r3", false);
        s.l3 = j.bool_or("l3", false);
        s.share = j.bool_or("share", false);
        s.square = j.bool_or("square", false);
        s.cross = j.bool_or("cross", false);
        s.circle = j.bool_or("circle", false);
        s.triangle = j.bool_or("triangle", false);
        s.r1 = j.bool_or("r1", false);
        s.l1 = j.bool_or("l1", false);
        s.r2 = j.bool_or("r2", false);
        s.l2 = j.bool_or("l2", false);
        s.home = j.bool_or("home", false);
        s.touch_btn = j.bool_or("touchBtn", false);
        s.lx = j.f64_or("lx", 0.0);
        s.ly = j.f64_or("ly", 0.0);
        s.rx = j.f64_or("rx", 0.0);
        s.ry = j.f64_or("ry", 0.0);
        s.l2_analog = j.f64_or("l2Analog", 0.0);
        s.r2_analog = j.f64_or("r2Analog", 0.0);
        s.touch1_active = j.bool_or("touch1Active", false);
        s.touch1_id = j.i64_or("touch1Id", 0).clamp(0, 255) as u8;
        s.touch1_x = j.i64_or("touch1X", 960).clamp(0, 65535) as u16;
        s.touch1_y = j.i64_or("touch1Y", 470).clamp(0, 65535) as u16;
        s.touch2_active = j.bool_or("touch2Active", false);
        s.touch2_id = j.i64_or("touch2Id", 1).clamp(0, 255) as u8;
        s.touch2_x = j.i64_or("touch2X", 960).clamp(0, 65535) as u16;
        s.touch2_y = j.i64_or("touch2Y", 470).clamp(0, 65535) as u16;
        s.accel_x = j.f64_or("accelX", 0.0) as f32;
        s.accel_y = j.f64_or("accelY", -1.0) as f32;
        s.accel_z = j.f64_or("accelZ", 0.0) as f32;
        s.gyro_pitch = j.f64_or("gyroPitch", 0.0) as f32;
        s.gyro_yaw = j.f64_or("gyroYaw", 0.0) as f32;
        s.gyro_roll = j.f64_or("gyroRoll", 0.0) as f32;
        s.motion_ts = now_micros();
        s
    }

    pub fn to_json(&self) -> Json {
        Json::obj(vec![
            ("connected", Json::Bool(self.connected)),
            ("dpadLeft", Json::Bool(self.dpad_left)),
            ("dpadDown", Json::Bool(self.dpad_down)),
            ("dpadRight", Json::Bool(self.dpad_right)),
            ("dpadUp", Json::Bool(self.dpad_up)),
            ("options", Json::Bool(self.options)),
            ("r3", Json::Bool(self.r3)),
            ("l3", Json::Bool(self.l3)),
            ("share", Json::Bool(self.share)),
            ("square", Json::Bool(self.square)),
            ("cross", Json::Bool(self.cross)),
            ("circle", Json::Bool(self.circle)),
            ("triangle", Json::Bool(self.triangle)),
            ("r1", Json::Bool(self.r1)),
            ("l1", Json::Bool(self.l1)),
            ("r2", Json::Bool(self.r2)),
            ("l2", Json::Bool(self.l2)),
            ("home", Json::Bool(self.home)),
            ("touchBtn", Json::Bool(self.touch_btn)),
            ("lx", Json::Num(self.lx)),
            ("ly", Json::Num(self.ly)),
            ("rx", Json::Num(self.rx)),
            ("ry", Json::Num(self.ry)),
            ("l2Analog", Json::Num(self.l2_analog)),
            ("r2Analog", Json::Num(self.r2_analog)),
            ("accelX", Json::Num(self.accel_x as f64)),
            ("accelY", Json::Num(self.accel_y as f64)),
            ("accelZ", Json::Num(self.accel_z as f64)),
            ("gyroPitch", Json::Num(self.gyro_pitch as f64)),
            ("gyroYaw", Json::Num(self.gyro_yaw as f64)),
            ("gyroRoll", Json::Num(self.gyro_roll as f64)),
        ])
    }
}

pub fn now_micros() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_micros() as u64
}

pub fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

pub fn slot_mac(slot: usize) -> [u8; 6] {
    [0x02, 0xD5, 0x0C, 0x57, 0x00, slot as u8]
}

pub fn format_mac(slot: usize) -> String {
    let m = slot_mac(slot);
    format!("{:02X}:{:02X}:{:02X}:{:02X}:{:02X}:{:02X}", m[0], m[1], m[2], m[3], m[4], m[5])
}

/// Standard IEEE 802.3 CRC32 (matches Cemuhook / Dolphin DualShockUDPClient).
pub fn crc32_ieee(data: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            if (crc & 1) != 0 {
                crc = (crc >> 1) ^ 0xEDB8_8320;
            } else {
                crc >>= 1;
            }
        }
    }
    !crc
}

struct Subscriber {
    addr: SocketAddr,
    all_slots: bool,
    slots: [bool; DSU_MAX_SLOTS],
    last_seen: Instant,
    last_seen_ms: i64,
    packet_nums: [u32; DSU_MAX_SLOTS],
}

struct DsuInner {
    slots: [ControllerState; DSU_MAX_SLOTS],
    subs: HashMap<String, Subscriber>,
    packets_sent: u64,
    packets_recv: u64,
    rumble_state: [[u8; 2]; DSU_MAX_SLOTS],
    rumble_at: [Instant; DSU_MAX_SLOTS],
}

pub struct DsuServer {
    port: u16,
    server_uid: u32,
    sock: Arc<UdpSocket>,
    inner: Arc<Mutex<DsuInner>>,
    stopped: Arc<AtomicBool>,
}

impl DsuServer {
    pub fn start<F>(port: u16, on_rumble: F) -> std::io::Result<Self>
    where
        F: Fn(usize, u8, u8) + Send + Sync + 'static,
    {
        let sock = UdpSocket::bind(("0.0.0.0", port))?;
        let bound_port = sock.local_addr()?.port();
        let _ = sock.set_read_timeout(Some(Duration::from_millis(200)));
        let sock = Arc::new(sock);

        let uid = ((now_micros() ^ 0x5744_5355) as u32).max(1);
        let now = Instant::now();
        let inner = Arc::new(Mutex::new(DsuInner {
            slots: std::array::from_fn(|_| ControllerState::default()),
            subs: HashMap::new(),
            packets_sent: 0,
            packets_recv: 0,
            rumble_state: [[0; 2]; DSU_MAX_SLOTS],
            rumble_at: [now; DSU_MAX_SLOTS],
        }));
        let stopped = Arc::new(AtomicBool::new(false));
        let cb: Arc<dyn Fn(usize, u8, u8) + Send + Sync> = Arc::new(on_rumble);

        // Read thread
        {
            let sock_r = Arc::clone(&sock);
            let inner_r = Arc::clone(&inner);
            let stopped_r = Arc::clone(&stopped);
            let cb_r = Arc::clone(&cb);
            thread::spawn(move || {
                let mut buf = [0u8; 512];
                while !stopped_r.load(Ordering::Relaxed) {
                    match sock_r.recv_from(&mut buf) {
                        Ok((n, addr)) if n >= 20 => {
                            handle_packet(&sock_r, &inner_r, uid, &buf[..n], addr, &cb_r);
                        }
                        _ => {}
                    }
                }
            });
        }

        // 62.5 Hz steady heartbeat & rumble timeout thread
        {
            let sock_s = Arc::clone(&sock);
            let inner_s = Arc::clone(&inner);
            let stopped_s = Arc::clone(&stopped);
            let cb_s = Arc::clone(&cb);
            thread::spawn(move || {
                while !stopped_s.load(Ordering::Relaxed) {
                    thread::sleep(Duration::from_millis(16));
                    let now = Instant::now();
                    let mut jobs: Vec<(SocketAddr, [u8; 100])> = Vec::new();
                    let mut stop_rumbles: Vec<usize> = Vec::new();
                    {
                        let mut g = inner_s.lock().unwrap();
                        for slot in 0..DSU_MAX_SLOTS {
                            if (g.rumble_state[slot][0] > 0 || g.rumble_state[slot][1] > 0)
                                && now.duration_since(g.rumble_at[slot]) > Duration::from_millis(2500)
                            {
                                g.rumble_state[slot] = [0, 0];
                                stop_rumbles.push(slot);
                            }
                        }
                        g.subs.retain(|_, sub| now.duration_since(sub.last_seen) <= Duration::from_secs(6));
                        let slots_copy = g.slots.clone();
                        for sub in g.subs.values_mut() {
                            for slot in 0..DSU_MAX_SLOTS {
                                if !slots_copy[slot].connected {
                                    continue;
                                }
                                if sub.all_slots || sub.slots[slot] {
                                    sub.packet_nums[slot] = sub.packet_nums[slot].wrapping_add(1);
                                    let pkt = encode_pad_data(uid, slot, &slots_copy[slot], sub.packet_nums[slot]);
                                    jobs.push((sub.addr, pkt));
                                }
                            }
                        }
                    }
                    for sl in stop_rumbles {
                        cb_s(sl, 0, 0);
                    }
                    if !jobs.is_empty() {
                        for (addr, pkt) in &jobs {
                            let _ = sock_s.send_to(pkt, addr);
                        }
                        let mut g = inner_s.lock().unwrap();
                        g.packets_sent += jobs.len() as u64;
                    }
                }
            });
        }

        Ok(Self {
            port: bound_port,
            server_uid: uid,
            sock,
            inner,
            stopped,
        })
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub fn set_slot_state(&self, slot: usize, mut st: ControllerState) {
        if slot >= DSU_MAX_SLOTS {
            return;
        }
        if st.battery == 0 {
            st.battery = 0x05;
        }
        if st.motion_ts == 0 {
            st.motion_ts = now_micros();
        }
        let mut pushes: Vec<(SocketAddr, [u8; 100])> = Vec::new();
        {
            let mut g = self.inner.lock().unwrap();
            let prev_conn = g.slots[slot].connected;
            g.slots[slot] = st.clone();
            let now = Instant::now();
            g.subs.retain(|_, sub| now.duration_since(sub.last_seen) <= Duration::from_secs(6));
            if st.connected || prev_conn {
                for sub in g.subs.values_mut() {
                    if sub.all_slots || sub.slots[slot] {
                        sub.packet_nums[slot] = sub.packet_nums[slot].wrapping_add(1);
                        let pkt = encode_pad_data(self.server_uid, slot, &st, sub.packet_nums[slot]);
                        pushes.push((sub.addr, pkt));
                    }
                }
            }
        }
        if !pushes.is_empty() {
            for (addr, pkt) in &pushes {
                let _ = self.sock.send_to(pkt, addr);
            }
            let mut g = self.inner.lock().unwrap();
            g.packets_sent += pushes.len() as u64;
        }
    }

    pub fn clear_slot(&self, slot: usize) {
        let mut st = ControllerState::default();
        st.connected = false;
        self.set_slot_state(slot, st);
    }

    pub fn stats_json(&self) -> Json {
        let g = self.inner.lock().unwrap();
        let now = Instant::now();
        let mut clients = Vec::new();
        for sub in g.subs.values() {
            if now.duration_since(sub.last_seen) > Duration::from_secs(6) {
                continue;
            }
            let mut sl = Vec::new();
            for i in 0..DSU_MAX_SLOTS {
                if sub.all_slots || sub.slots[i] {
                    sl.push(Json::Num(i as f64));
                }
            }
            clients.push(Json::obj(vec![
                ("addr", Json::Str(sub.addr.to_string())),
                ("lastSeen", Json::Num(sub.last_seen_ms as f64)),
                ("slots", Json::Arr(sl)),
            ]));
        }
        Json::obj(vec![
            ("listening", Json::Bool(!self.stopped.load(Ordering::Relaxed))),
            ("port", Json::Num(self.port as f64)),
            ("packetsSent", Json::Num(g.packets_sent as f64)),
            ("packetsRecv", Json::Num(g.packets_recv as f64)),
            ("clients", Json::Arr(clients)),
        ])
    }
}

fn handle_packet(
    sock: &UdpSocket,
    inner: &Mutex<DsuInner>,
    uid: u32,
    raw: &[u8],
    addr: SocketAddr,
    on_rumble: &Arc<dyn Fn(usize, u8, u8) + Send + Sync>,
) {
    if &raw[0..4] != b"DSUC" {
        return;
    }
    let proto_ver = u16::from_le_bytes([raw[4], raw[5]]);
    if proto_ver > DSU_PROTOCOL_VERSION {
        return;
    }
    let payload_len = u16::from_le_bytes([raw[6], raw[7]]) as usize;
    let total_len = 16 + payload_len;
    if payload_len < 4 || raw.len() < total_len {
        return;
    }
    let mut pkt = raw[..total_len].to_vec();
    let got_crc = u32::from_le_bytes([pkt[8], pkt[9], pkt[10], pkt[11]]);
    pkt[8..12].fill(0);
    if got_crc != crc32_ieee(&pkt) {
        return;
    }

    {
        let mut g = inner.lock().unwrap();
        g.packets_recv += 1;
    }

    let msg_type = u32::from_le_bytes([pkt[16], pkt[17], pkt[18], pkt[19]]);
    let body = &pkt[20..];

    match msg_type {
        MSG_TYPE_VERSION => {
            let mut resp = [0u8; 22];
            resp[20..22].copy_from_slice(&DSU_PROTOCOL_VERSION.to_le_bytes());
            finish_header(&mut resp, uid, MSG_TYPE_VERSION);
            let _ = sock.send_to(&resp, addr);
            inner.lock().unwrap().packets_sent += 1;
        }
        MSG_TYPE_PORT_INFO => {
            if body.len() < 4 {
                return;
            }
            let count = i32::from_le_bytes([body[0], body[1], body[2], body[3]]);
            if count < 0 || count as usize > DSU_MAX_SLOTS || body.len() < 4 + count as usize {
                return;
            }
            let slots_copy = inner.lock().unwrap().slots.clone();
            let mut sent = 0u64;
            for i in 0..(count as usize) {
                let slot = body[4 + i] as usize;
                if slot >= DSU_MAX_SLOTS {
                    continue;
                }
                let resp = encode_port_info(uid, slot, &slots_copy[slot]);
                let _ = sock.send_to(&resp, addr);
                sent += 1;
            }
            inner.lock().unwrap().packets_sent += sent;
        }
        MSG_TYPE_PAD_DATA => {
            if body.len() < 8 {
                return;
            }
            let flags = body[0];
            let req_slot = body[1] as usize;
            let mut req_mac = [0u8; 6];
            req_mac.copy_from_slice(&body[2..8]);

            let mut pushes: Vec<[u8; 100]> = Vec::new();
            {
                let mut g = inner.lock().unwrap();
                let slots_copy = g.slots.clone();
                let key = addr.to_string();
                let sub = g.subs.entry(key).or_insert_with(|| Subscriber {
                    addr,
                    all_slots: false,
                    slots: [false; DSU_MAX_SLOTS],
                    last_seen: Instant::now(),
                    last_seen_ms: now_millis(),
                    packet_nums: [0; DSU_MAX_SLOTS],
                });
                sub.last_seen = Instant::now();
                sub.last_seen_ms = now_millis();
                if flags == 0 {
                    sub.all_slots = true;
                }
                if (flags & 1) != 0 && req_slot < DSU_MAX_SLOTS {
                    sub.slots[req_slot] = true;
                }
                if (flags & 2) != 0 {
                    for sl in 0..DSU_MAX_SLOTS {
                        if slot_mac(sl) == req_mac {
                            sub.slots[sl] = true;
                        }
                    }
                }
                for sl in 0..DSU_MAX_SLOTS {
                    if slots_copy[sl].connected && (sub.all_slots || sub.slots[sl]) {
                        sub.packet_nums[sl] = sub.packet_nums[sl].wrapping_add(1);
                        pushes.push(encode_pad_data(uid, sl, &slots_copy[sl], sub.packet_nums[sl]));
                    }
                }
            }
            if !pushes.is_empty() {
                for p in &pushes {
                    let _ = sock.send_to(p, addr);
                }
                inner.lock().unwrap().packets_sent += pushes.len() as u64;
            }
        }
        MSG_TYPE_MOTOR_INFO => {
            if body.len() < 8 {
                return;
            }
            let matched = match_slots(body[0], body[1] as usize, &body[2..8]);
            let slots_copy = inner.lock().unwrap().slots.clone();
            let mut sent = 0u64;
            for slot in matched {
                let mut resp = [0u8; 32];
                write_shared_header(&mut resp[20..31], slot, &slots_copy[slot]);
                resp[31] = if slots_copy[slot].connected && slots_copy[slot].rumble_enabled { 2 } else { 0 };
                finish_header(&mut resp, uid, MSG_TYPE_MOTOR_INFO);
                let _ = sock.send_to(&resp, addr);
                sent += 1;
            }
            inner.lock().unwrap().packets_sent += sent;
        }
        MSG_TYPE_RUMBLE => {
            if body.len() < 10 {
                return;
            }
            let matched = match_slots(body[0], body[1] as usize, &body[2..8]);
            let motor_id = if body[8] > 1 { 0 } else { body[8] };
            let intensity = body[9];
            let now = Instant::now();
            let mut triggers = Vec::new();
            {
                let mut g = inner.lock().unwrap();
                for slot in matched {
                    let ok = g.slots[slot].connected && g.slots[slot].rumble_enabled;
                    g.rumble_state[slot][motor_id as usize] = intensity;
                    g.rumble_at[slot] = now;
                    if ok {
                        triggers.push(slot);
                    }
                }
            }
            for slot in triggers {
                on_rumble(slot, motor_id, intensity);
            }
        }
        _ => {}
    }
}

fn match_slots(flags: u8, req_slot: usize, req_mac_bytes: &[u8]) -> Vec<usize> {
    if flags == 0 {
        return vec![0, 1, 2, 3];
    }
    let mut out = Vec::new();
    let mut seen = [false; DSU_MAX_SLOTS];
    if (flags & 1) != 0 && req_slot < DSU_MAX_SLOTS {
        seen[req_slot] = true;
        out.push(req_slot);
    }
    if (flags & 2) != 0 && req_mac_bytes.len() >= 6 {
        let mut mac = [0u8; 6];
        mac.copy_from_slice(&req_mac_bytes[..6]);
        for sl in 0..DSU_MAX_SLOTS {
            if slot_mac(sl) == mac && !seen[sl] {
                seen[sl] = true;
                out.push(sl);
            }
        }
    }
    out
}

fn finish_header(pkt: &mut [u8], uid: u32, msg_type: u32) {
    pkt[0..4].copy_from_slice(b"DSUS");
    pkt[4..6].copy_from_slice(&DSU_PROTOCOL_VERSION.to_le_bytes());
    let len = (pkt.len() - 16) as u16;
    pkt[6..8].copy_from_slice(&len.to_le_bytes());
    pkt[8..12].fill(0);
    pkt[12..16].copy_from_slice(&uid.to_le_bytes());
    pkt[16..20].copy_from_slice(&msg_type.to_le_bytes());
    let crc = crc32_ieee(pkt);
    pkt[8..12].copy_from_slice(&crc.to_le_bytes());
}

fn write_shared_header(dst: &mut [u8], slot: usize, st: &ControllerState) {
    dst[0] = slot as u8;
    if st.connected {
        dst[1] = 2; // Connected
        dst[2] = 2; // Full gyro
        dst[3] = 2; // Bluetooth
        dst[4..10].copy_from_slice(&slot_mac(slot));
        dst[10] = if st.battery == 0 { 0x05 } else { st.battery };
    } else {
        dst[1..11].fill(0);
    }
}

fn encode_port_info(uid: u32, slot: usize, st: &ControllerState) -> [u8; 32] {
    let mut pkt = [0u8; 32];
    write_shared_header(&mut pkt[20..31], slot, st);
    pkt[31] = 0;
    finish_header(&mut pkt, uid, MSG_TYPE_PORT_INFO);
    pkt
}

fn stick_to_byte(mut v: f64, invert: bool) -> u8 {
    if invert {
        v = -v;
    }
    v = v.clamp(-1.0, 1.0);
    (128.0 + v * 127.0).round().clamp(0.0, 255.0) as u8
}

fn bool_byte(b: bool) -> u8 {
    if b { 255 } else { 0 }
}

pub fn trigger_to_byte(digital: bool, analog: f64) -> u8 {
    if analog > 0.001 {
        (analog.clamp(0.0, 1.0) * 255.0).round() as u8
    } else if digital {
        255
    } else {
        0
    }
}

fn encode_pad_data(uid: u32, slot: usize, st: &ControllerState, pkt_num: u32) -> [u8; 100] {
    let mut pkt = [0u8; 100];
    write_shared_header(&mut pkt[20..31], slot, st);
    pkt[31] = if st.connected { 1 } else { 0 };
    pkt[32..36].copy_from_slice(&pkt_num.to_le_bytes());

    let mut b1 = 0u8;
    if st.dpad_left { b1 |= 0x80; }
    if st.dpad_down { b1 |= 0x40; }
    if st.dpad_right { b1 |= 0x20; }
    if st.dpad_up { b1 |= 0x10; }
    if st.options { b1 |= 0x08; }
    if st.r3 { b1 |= 0x04; }
    if st.l3 { b1 |= 0x02; }
    if st.share { b1 |= 0x01; }
    pkt[36] = b1;

    let mut b2 = 0u8;
    if st.square { b2 |= 0x80; }
    if st.cross { b2 |= 0x40; }
    if st.circle { b2 |= 0x20; }
    if st.triangle { b2 |= 0x10; }
    if st.r1 { b2 |= 0x08; }
    if st.l1 { b2 |= 0x04; }
    if st.r2 || st.r2_analog > 0.25 { b2 |= 0x02; }
    if st.l2 || st.l2_analog > 0.25 { b2 |= 0x01; }
    pkt[37] = b2;

    pkt[38] = if st.home { 1 } else { 0 };
    pkt[39] = if st.touch_btn { 1 } else { 0 };

    pkt[40] = stick_to_byte(st.lx, false);
    pkt[41] = stick_to_byte(st.ly, st.invert_stick_y);
    pkt[42] = stick_to_byte(st.rx, false);
    pkt[43] = stick_to_byte(st.ry, st.invert_stick_y);

    pkt[44] = bool_byte(st.dpad_left);
    pkt[45] = bool_byte(st.dpad_down);
    pkt[46] = bool_byte(st.dpad_right);
    pkt[47] = bool_byte(st.dpad_up);
    pkt[48] = bool_byte(st.square);
    pkt[49] = bool_byte(st.cross);
    pkt[50] = bool_byte(st.circle);
    pkt[51] = bool_byte(st.triangle);
    pkt[52] = bool_byte(st.r1);
    pkt[53] = bool_byte(st.l1);
    pkt[54] = trigger_to_byte(st.r2, st.r2_analog);
    pkt[55] = trigger_to_byte(st.l2, st.l2_analog);

    pkt[56] = if st.touch1_active { 1 } else { 0 };
    pkt[57] = st.touch1_id;
    pkt[58..60].copy_from_slice(&st.touch1_x.to_le_bytes());
    pkt[60..62].copy_from_slice(&st.touch1_y.to_le_bytes());

    pkt[62] = if st.touch2_active { 1 } else { 0 };
    pkt[63] = st.touch2_id;
    pkt[64..66].copy_from_slice(&st.touch2_x.to_le_bytes());
    pkt[66..68].copy_from_slice(&st.touch2_y.to_le_bytes());

    let ts = if st.motion_ts == 0 { now_micros() } else { st.motion_ts };
    pkt[68..76].copy_from_slice(&ts.to_le_bytes());
    pkt[76..80].copy_from_slice(&st.accel_x.to_le_bytes());
    pkt[80..84].copy_from_slice(&st.accel_y.to_le_bytes());
    pkt[84..88].copy_from_slice(&st.accel_z.to_le_bytes());
    pkt[88..92].copy_from_slice(&st.gyro_pitch.to_le_bytes());
    pkt[92..96].copy_from_slice(&st.gyro_yaw.to_le_bytes());
    pkt[96..100].copy_from_slice(&st.gyro_roll.to_le_bytes());

    finish_header(&mut pkt, uid, MSG_TYPE_PAD_DATA);
    pkt
}
