use std::collections::{HashMap, HashSet};

use crate::dsu::{ControllerState, DSU_MAX_SLOTS};
use crate::json::Json;

pub type RumbleCallback = std::sync::Arc<dyn Fn(usize, u8, u8) + Send + Sync>;

pub struct PcInputManager {
    backend: PlatformBackend,
    active_keys: [HashSet<String>; DSU_MAX_SLOTS],
    global_keys: HashMap<String, i32>,
    global_btns: HashMap<String, i32>,
    mouse_frac_x: f64,
    mouse_frac_y: f64,
}

impl PcInputManager {
    pub fn new(rumble_cb: Option<RumbleCallback>) -> Self {
        Self {
            backend: PlatformBackend::new(rumble_cb),
            active_keys: std::array::from_fn(|_| HashSet::new()),
            global_keys: HashMap::new(),
            global_btns: HashMap::new(),
            mouse_frac_x: 0.0,
            mouse_frac_y: 0.0,
        }
    }

    pub fn status_json(&self, vpad_clients: usize) -> Json {
        let msg = if vpad_clients > 0 {
            "Virtual XInput Bridge terhubung via WebSocket".to_string()
        } else {
            self.backend.status_message()
        };
        Json::obj(vec![
            ("backendName", Json::Str(self.backend.name().to_string())),
            ("keyboardReady", Json::Bool(self.backend.keyboard_ready())),
            ("mouseReady", Json::Bool(self.backend.mouse_ready())),
            ("vpadReady", Json::Bool(self.backend.vpad_ready() || vpad_clients > 0)),
            ("vpadClients", Json::Num(vpad_clients as f64)),
            ("message", Json::Str(msg)),
        ])
    }

    pub fn apply_slot(&mut self, slot: usize, st: &ControllerState, pc_cfg: &Json, prof: &Json) {
        if slot >= DSU_MAX_SLOTS {
            return;
        }
        let vpad_auto = pc_cfg.bool_or("virtualPadAuto", true);
        if vpad_auto {
            self.backend.update_vpad(slot, st);
        } else if self.backend.vpad_ready() {
            let mut off = ControllerState::default();
            off.connected = false;
            self.backend.update_vpad(slot, &off);
        }

        let kb_enabled = pc_cfg.bool_or("keyboardEnabled", false);
        let mut desired: HashSet<String> = HashSet::new();
        if kb_enabled && st.connected {
            if let Some(km) = pc_cfg.get("keyMap") {
                let mut add = |bind: &str, pressed: bool| {
                    if !pressed {
                        return;
                    }
                    if let Some(target) = km.get(bind).and_then(|v| v.as_str()) {
                        let up = target.trim().to_uppercase();
                        if !up.is_empty() && up != "NONE" {
                            desired.insert(up);
                        }
                    }
                };
                add("dpadUp", st.dpad_up);
                add("dpadDown", st.dpad_down);
                add("dpadLeft", st.dpad_left);
                add("dpadRight", st.dpad_right);
                add("cross", st.cross);
                add("circle", st.circle);
                add("square", st.square);
                add("triangle", st.triangle);
                add("l1", st.l1);
                add("r1", st.r1);
                add("l2", st.l2);
                add("r2", st.r2);
                add("l3", st.l3);
                add("r3", st.r3);
                add("share", st.share);
                add("options", st.options);
                add("home", st.home);
                add("touchBtn", st.touch_btn);
                add("lsUp", st.ly > 0.42);
                add("lsDown", st.ly < -0.42);
                add("lsLeft", st.lx < -0.42);
                add("lsRight", st.lx > 0.42);
            }
        }

        let to_release: Vec<String> = self.active_keys[slot].difference(&desired).cloned().collect();
        let to_press: Vec<String> = desired.difference(&self.active_keys[slot]).cloned().collect();
        for k in to_release {
            self.active_keys[slot].remove(&k);
            self.dec_key(&k);
        }
        for k in to_press {
            self.active_keys[slot].insert(k.clone());
            self.inc_key(&k);
        }

        // Mouse Aim
        let mouse_enabled = pc_cfg.bool_or("mouseAimEnabled", false);
        if mouse_enabled && st.connected && self.backend.mouse_ready() {
            let aim_slot = pc_cfg.i64_or("mouseAimSlot", 0);
            if aim_slot < 0 || aim_slot as usize == slot {
                let mut sens = pc_cfg.f64_or("mouseAimSens", 1.0);
                if sens <= 0.0 { sens = 1.0; }
                let prof_sens = prof.f64_or("mouseAimSens", 1.0);
                if prof_sens > 0.0 { sens *= prof_sens; }

                let src = pc_cfg.str_or("mouseAimSource", "gyro");
                let mut dx = 0.0;
                let mut dy = 0.0;
                if src == "gyro" || src == "both" {
                    dx += -(st.gyro_yaw as f64) * 0.18 * sens;
                    dy += -(st.gyro_pitch as f64) * 0.18 * sens;
                }
                if src == "right_stick" || src == "both" {
                    if st.rx.abs() > 0.1 { dx += st.rx * 12.0 * sens; }
                    if st.ry.abs() > 0.1 { dy += -st.ry * 12.0 * sens; }
                }
                self.mouse_frac_x += dx;
                self.mouse_frac_y += dy;
                let ix = self.mouse_frac_x.trunc() as i32;
                let iy = self.mouse_frac_y.trunc() as i32;
                if ix != 0 || iy != 0 {
                    self.mouse_frac_x -= ix as f64;
                    self.mouse_frac_y -= iy as f64;
                    self.backend.move_mouse_rel(ix, iy);
                }
            }
        }
    }

    pub fn clear_slot(&mut self, slot: usize) {
        if slot >= DSU_MAX_SLOTS {
            return;
        }
        let held: Vec<String> = self.active_keys[slot].drain().collect();
        for k in held {
            self.dec_key(&k);
        }
        if self.backend.vpad_ready() {
            let mut st = ControllerState::default();
            st.connected = false;
            self.backend.update_vpad(slot, &st);
        }
    }

    pub fn release_all(&mut self) {
        for s in 0..DSU_MAX_SLOTS {
            self.active_keys[s].clear();
        }
        self.global_keys.clear();
        self.global_btns.clear();
        self.mouse_frac_x = 0.0;
        self.mouse_frac_y = 0.0;
        self.backend.release_all();
    }

    fn inc_key(&mut self, k: &str) {
        if is_mouse_btn(k) {
            let e = self.global_btns.entry(k.to_string()).or_insert(0);
            *e += 1;
            if *e == 1 && self.backend.mouse_ready() {
                self.backend.set_mouse_btn(k, true);
            }
        } else {
            let e = self.global_keys.entry(k.to_string()).or_insert(0);
            *e += 1;
            if *e == 1 && self.backend.keyboard_ready() {
                self.backend.set_key(k, true);
            }
        }
    }

    fn dec_key(&mut self, k: &str) {
        if is_mouse_btn(k) {
            let mut remove = false;
            if let Some(e) = self.global_btns.get_mut(k) {
                *e -= 1;
                if *e <= 0 { remove = true; }
            }
            if remove {
                self.global_btns.remove(k);
                if self.backend.mouse_ready() {
                    self.backend.set_mouse_btn(k, false);
                }
            }
        } else {
            let mut remove = false;
            if let Some(e) = self.global_keys.get_mut(k) {
                *e -= 1;
                if *e <= 0 { remove = true; }
            }
            if remove {
                self.global_keys.remove(k);
                if self.backend.keyboard_ready() {
                    self.backend.set_key(k, false);
                }
            }
        }
    }
}

fn is_mouse_btn(k: &str) -> bool {
    matches!(k, "MOUSE_LEFT" | "MOUSE_RIGHT" | "MOUSE_MIDDLE")
}

// ======================= WINDOWS NATIVE WIN32 + VIGEMBUS =======================
#[cfg(target_os = "windows")]
struct PlatformBackend {
    held_vk: HashMap<u16, bool>,
    vigem: Option<std::sync::Arc<vigem_client::Client>>,
    pads: [Option<vigem_client::Xbox360Wired<std::sync::Arc<vigem_client::Client>>>; DSU_MAX_SLOTS],
    last_vigem_try: std::time::Instant,
    rumble_cb: Option<RumbleCallback>,
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct WinKeyInput {
    typ: u32,
    pad: u32,
    vk: u16,
    scan: u16,
    flags: u32,
    time: u32,
    extra: usize,
    pad2: [u8; 8],
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct WinMouseInput {
    typ: u32,
    pad: u32,
    dx: i32,
    dy: i32,
    mouse_data: u32,
    flags: u32,
    time: u32,
    extra: usize,
}

#[cfg(target_os = "windows")]
#[link(name = "user32")]
extern "system" {
    fn SendInput(c_inputs: u32, p_inputs: *const u8, cb_size: i32) -> u32;
    fn MapVirtualKeyW(u_code: u32, u_map_type: u32) -> u32;
}

#[cfg(target_os = "windows")]
impl PlatformBackend {
    fn new(rumble_cb: Option<RumbleCallback>) -> Self {
        let vigem = vigem_client::Client::connect().ok().map(std::sync::Arc::new);
        Self {
            held_vk: HashMap::new(),
            vigem,
            pads: std::array::from_fn(|_| None),
            last_vigem_try: std::time::Instant::now(),
            rumble_cb,
        }
    }
    fn name(&self) -> &'static str {
        if self.vigem.is_some() {
            "Windows ViGEmBus + Win32 (Rust)"
        } else {
            "Win32 SendInput (ViGEmBus belum terpasang)"
        }
    }
    fn keyboard_ready(&self) -> bool { true }
    fn mouse_ready(&self) -> bool { true }
    fn vpad_ready(&self) -> bool { self.vigem.is_some() }
    fn status_message(&self) -> String {
        if self.vigem.is_some() {
            "ViGEmBus Native + Rumble aktif! Setiap HP otomatis muncul sebagai Xbox 360 Controller di Eden / Yuzu / Ryujinx / Steam / Game PC (hingga 4 slot, getar diteruskan ke HP).".to_string()
        } else {
            "Driver ViGEmBus belum terpasang di Windows. Pasang driver resmi ViGEmBus sekali saja agar HP otomatis terdeteksi sebagai Xbox 360 Controller di Eden / Yuzu / Steam.".to_string()
        }
    }
    fn send_vk(&self, vk: u16, ext: bool, down: bool) {
        let scan = unsafe { MapVirtualKeyW(vk as u32, 0) } as u16;
        let mut flags = if scan != 0 { 0x0008u32 } else { 0u32 };
        if ext { flags |= 0x0001; }
        if !down { flags |= 0x0002; }
        let inp = WinKeyInput { typ: 1, pad: 0, vk, scan, flags, time: 0, extra: 0, pad2: [0; 8] };
        unsafe { SendInput(1, (&inp as *const WinKeyInput) as *const u8, std::mem::size_of::<WinKeyInput>() as i32); }
    }
    fn set_key(&mut self, key: &str, down: bool) {
        if let Some((vk, ext)) = win_key_to_vk(key) {
            if down { self.held_vk.insert(vk, ext); } else { self.held_vk.remove(&vk); }
            self.send_vk(vk, ext, down);
        }
    }
    fn set_mouse_btn(&mut self, btn: &str, down: bool) {
        let flags = match (btn, down) {
            ("MOUSE_LEFT", true) => 0x0002,
            ("MOUSE_LEFT", false) => 0x0004,
            ("MOUSE_RIGHT", true) => 0x0008,
            ("MOUSE_RIGHT", false) => 0x0010,
            ("MOUSE_MIDDLE", true) => 0x0020,
            ("MOUSE_MIDDLE", false) => 0x0040,
            _ => return,
        };
        let inp = WinMouseInput { typ: 0, pad: 0, dx: 0, dy: 0, mouse_data: 0, flags, time: 0, extra: 0 };
        unsafe { SendInput(1, (&inp as *const WinMouseInput) as *const u8, std::mem::size_of::<WinMouseInput>() as i32); }
    }
    fn move_mouse_rel(&mut self, dx: i32, dy: i32) {
        let inp = WinMouseInput { typ: 0, pad: 0, dx, dy, mouse_data: 0, flags: 0x0001, time: 0, extra: 0 };
        unsafe { SendInput(1, (&inp as *const WinMouseInput) as *const u8, std::mem::size_of::<WinMouseInput>() as i32); }
    }
    fn update_vpad(&mut self, slot: usize, st: &ControllerState) {
        if slot >= DSU_MAX_SLOTS {
            return;
        }
        if !st.connected {
            if let Some(mut pad) = self.pads[slot].take() {
                let _ = pad.unplug();
            }
            return;
        }
        if self.vigem.is_none() {
            if self.last_vigem_try.elapsed() >= std::time::Duration::from_secs(3) {
                self.last_vigem_try = std::time::Instant::now();
                self.vigem = vigem_client::Client::connect().ok().map(std::sync::Arc::new);
            }
        }
        let Some(client) = self.vigem.as_ref().cloned() else {
            return;
        };
        if self.pads[slot].is_none() {
            let mut pad = vigem_client::Xbox360Wired::new(client, vigem_client::TargetId::XBOX360_WIRED);
            if pad.plugin().is_ok() && pad.wait_ready().is_ok() {
                if let Some(cb) = self.rumble_cb.clone() {
                    if let Ok(req) = pad.request_notification() {
                        let mut prev: (u8, u8) = (0, 0);
                        let mut last_tx = std::time::Instant::now() - std::time::Duration::from_secs(1);
                        let _ = req.spawn_thread(move |_, data| {
                            let cur = (data.large_motor, data.small_motor);
                            let now = std::time::Instant::now();
                            if cur != prev || (cur != (0, 0) && now.duration_since(last_tx) >= std::time::Duration::from_millis(60)) {
                                prev = cur;
                                last_tx = now;
                                cb(slot, cur.0, cur.1);
                            }
                        });
                    }
                }
                self.pads[slot] = Some(pad);
            } else {
                return;
            }
        }
        let Some(pad) = self.pads[slot].as_mut() else {
            return;
        };

        let mut raw: u16 = 0;
        if st.dpad_up { raw |= vigem_client::XButtons::UP; }
        if st.dpad_down { raw |= vigem_client::XButtons::DOWN; }
        if st.dpad_left { raw |= vigem_client::XButtons::LEFT; }
        if st.dpad_right { raw |= vigem_client::XButtons::RIGHT; }
        if st.options { raw |= vigem_client::XButtons::START; }
        if st.share { raw |= vigem_client::XButtons::BACK; }
        if st.l3 { raw |= vigem_client::XButtons::LTHUMB; }
        if st.r3 { raw |= vigem_client::XButtons::RTHUMB; }
        if st.l1 { raw |= vigem_client::XButtons::LB; }
        if st.r1 { raw |= vigem_client::XButtons::RB; }
        if st.home { raw |= vigem_client::XButtons::GUIDE; }
        if st.cross { raw |= vigem_client::XButtons::A; }
        if st.circle { raw |= vigem_client::XButtons::B; }
        if st.square { raw |= vigem_client::XButtons::X; }
        if st.triangle { raw |= vigem_client::XButtons::Y; }

        let lt = if st.l2 { 255u8 } else { (st.l2_analog.clamp(0.0, 1.0) * 255.0).round() as u8 };
        let rt = if st.r2 { 255u8 } else { (st.r2_analog.clamp(0.0, 1.0) * 255.0).round() as u8 };
        let gp = vigem_client::XGamepad {
            buttons: vigem_client::XButtons { raw },
            left_trigger: lt,
            right_trigger: rt,
            thumb_lx: (st.lx.clamp(-1.0, 1.0) * 32767.0).round() as i16,
            thumb_ly: (st.ly.clamp(-1.0, 1.0) * 32767.0).round() as i16,
            thumb_rx: (st.rx.clamp(-1.0, 1.0) * 32767.0).round() as i16,
            thumb_ry: (st.ry.clamp(-1.0, 1.0) * 32767.0).round() as i16,
        };
        let _ = pad.update(&gp);
    }
    fn release_all(&mut self) {
        let pairs: Vec<(u16, bool)> = self.held_vk.drain().collect();
        for (vk, ext) in pairs { self.send_vk(vk, ext, false); }
    }
}

#[cfg(target_os = "windows")]
fn win_key_to_vk(name: &str) -> Option<(u16, bool)> {
    let u = name.trim().to_uppercase();
    if u.len() == 1 {
        let b = u.as_bytes()[0];
        if (b'A'..=b'Z').contains(&b) || (b'0'..=b'9').contains(&b) {
            return Some((b as u16, false));
        }
    }
    match u.as_str() {
        "UP" => Some((0x26, true)),
        "DOWN" => Some((0x28, true)),
        "LEFT" => Some((0x25, true)),
        "RIGHT" => Some((0x27, true)),
        "SPACE" => Some((0x20, false)),
        "ENTER" => Some((0x0D, false)),
        "ESC" | "ESCAPE" => Some((0x1B, false)),
        "TAB" => Some((0x09, false)),
        "BACKSPACE" => Some((0x08, false)),
        "LSHIFT" | "SHIFT" => Some((0xA0, false)),
        "RSHIFT" => Some((0xA1, true)),
        "LCTRL" | "CTRL" => Some((0xA2, false)),
        "RCTRL" => Some((0xA3, true)),
        "LALT" | "ALT" => Some((0xA4, false)),
        "RALT" => Some((0xA5, true)),
        _ => None,
    }
}

// ======================= LINUX NATIVE /dev/uinput =======================
#[cfg(target_os = "linux")]
struct PlatformBackend {
    available: bool,
    msg: String,
    pads: [Option<std::fs::File>; DSU_MAX_SLOTS],
}

#[cfg(target_os = "linux")]
extern "C" {
    fn ioctl(fd: i32, request: u64, ...) -> i32;
}

#[cfg(target_os = "linux")]
#[repr(C)]
struct UinputUserDev {
    name: [u8; 80],
    bus_type: u16,
    vendor: u16,
    product: u16,
    version: u16,
    ff_effects: u32,
    abs_max: [i32; 64],
    abs_min: [i32; 64],
    abs_fuzz: [i32; 64],
    abs_flat: [i32; 64],
}

#[cfg(target_os = "linux")]
impl PlatformBackend {
    fn new(_rumble_cb: Option<RumbleCallback>) -> Self {
        let ok = std::fs::OpenOptions::new().write(true).open("/dev/uinput").is_ok();
        let msg = if ok {
            "Linux /dev/uinput Virtual Gamepad aktif (native hingga 4 controller PC!)".to_string()
        } else {
            "Linux /dev/uinput tidak writable (butuh grup input). Bridge WebSocket /ws?role=vpad & DSU tetap aktif.".to_string()
        };
        Self { available: ok, msg, pads: std::array::from_fn(|_| None) }
    }
    fn name(&self) -> &'static str { "Linux /dev/uinput (Rust)" }
    fn keyboard_ready(&self) -> bool { false }
    fn mouse_ready(&self) -> bool { false }
    fn vpad_ready(&self) -> bool { self.available }
    fn status_message(&self) -> String { self.msg.clone() }
    fn set_key(&mut self, _k: &str, _d: bool) {}
    fn set_mouse_btn(&mut self, _b: &str, _d: bool) {}
    fn move_mouse_rel(&mut self, _dx: i32, _dy: i32) {}
    fn release_all(&mut self) {}

    fn update_vpad(&mut self, slot: usize, st: &ControllerState) {
        use std::io::Write;
        use std::os::unix::io::AsRawFd;
        if !self.available || slot >= DSU_MAX_SLOTS { return; }
        if !st.connected {
            if let Some(f) = self.pads[slot].take() {
                unsafe { ioctl(f.as_raw_fd(), 0x5502); }
            }
            return;
        }
        if self.pads[slot].is_none() {
            if let Ok(mut f) = std::fs::OpenOptions::new().write(true).open("/dev/uinput") {
                let fd = f.as_raw_fd();
                unsafe {
                    ioctl(fd, 0x4004_5564, 0x01u64); // EV_KEY
                    ioctl(fd, 0x4004_5564, 0x03u64); // EV_ABS
                    for key in [0x130u64,0x131,0x133,0x134,0x136,0x137,0x138,0x139,0x13a,0x13b,0x13c,0x13d,0x13e] {
                        ioctl(fd, 0x4004_5565, key);
                    }
                    for abs in [0x00u64,0x01,0x02,0x03,0x04,0x05,0x10,0x11] {
                        ioctl(fd, 0x4004_5567, abs);
                    }
                }
                let mut dev = UinputUserDev {
                    name: [0; 80], bus_type: 0x03, vendor: 0x045e, product: 0x028e + slot as u16,
                    version: 0x0110, ff_effects: 0, abs_max: [0; 64], abs_min: [0; 64], abs_fuzz: [0; 64], abs_flat: [0; 64],
                };
                let label = format!("DSU Web Controller P{}", slot + 1);
                let lb = label.as_bytes();
                dev.name[..lb.len().min(79)].copy_from_slice(&lb[..lb.len().min(79)]);
                for a in [0, 1, 3, 4] { dev.abs_min[a] = -32767; dev.abs_max[a] = 32767; }
                for a in [2, 5] { dev.abs_min[a] = 0; dev.abs_max[a] = 255; }
                for a in [16, 17] { dev.abs_min[a] = -1; dev.abs_max[a] = 1; }
                let raw = unsafe { std::slice::from_raw_parts((&dev as *const UinputUserDev) as *const u8, std::mem::size_of::<UinputUserDev>()) };
                if f.write_all(raw).is_ok() && unsafe { ioctl(fd, 0x5501) } == 0 {
                    self.pads[slot] = Some(f);
                }
            }
        }
        if let Some(f) = self.pads[slot].as_mut() {
            let mut emit = |typ: u16, code: u16, val: i32| {
                let mut ev = [0u8; 24];
                ev[16..18].copy_from_slice(&typ.to_le_bytes());
                ev[18..20].copy_from_slice(&code.to_le_bytes());
                ev[20..24].copy_from_slice(&val.to_le_bytes());
                let _ = f.write_all(&ev);
            };
            let b = |v: bool| if v { 1 } else { 0 };
            emit(1, 0x130, b(st.cross)); emit(1, 0x131, b(st.circle));
            emit(1, 0x134, b(st.square)); emit(1, 0x133, b(st.triangle));
            emit(1, 0x136, b(st.l1)); emit(1, 0x137, b(st.r1));
            emit(1, 0x138, b(st.l2)); emit(1, 0x139, b(st.r2));
            emit(1, 0x13a, b(st.share)); emit(1, 0x13b, b(st.options));
            emit(1, 0x13c, b(st.home)); emit(1, 0x13d, b(st.l3)); emit(1, 0x13e, b(st.r3));
            emit(3, 0, (st.lx * 32767.0) as i32); emit(3, 1, (-st.ly * 32767.0) as i32);
            emit(3, 3, (st.rx * 32767.0) as i32); emit(3, 4, (-st.ry * 32767.0) as i32);
            emit(3, 2, crate::dsu::trigger_to_byte(st.l2, st.l2_analog) as i32);
            emit(3, 5, crate::dsu::trigger_to_byte(st.r2, st.r2_analog) as i32);
            emit(3, 16, if st.dpad_left { -1 } else if st.dpad_right { 1 } else { 0 });
            emit(3, 17, if st.dpad_up { -1 } else if st.dpad_down { 1 } else { 0 });
            emit(0, 0, 0);
        }
    }
}

// ======================= FALLBACK (macOS / OTHER) =======================
#[cfg(not(any(target_os = "windows", target_os = "linux")))]
struct PlatformBackend;

#[cfg(not(any(target_os = "windows", target_os = "linux")))]
impl PlatformBackend {
    fn new(_rumble_cb: Option<RumbleCallback>) -> Self { Self }
    fn name(&self) -> &'static str { "WebSocket vPad Only (Rust)" }
    fn keyboard_ready(&self) -> bool { false }
    fn mouse_ready(&self) -> bool { false }
    fn vpad_ready(&self) -> bool { false }
    fn status_message(&self) -> String { "Gunakan Companion Bridge (/ws?role=vpad) atau DSU UDP.".to_string() }
    fn set_key(&mut self, _k: &str, _d: bool) {}
    fn set_mouse_btn(&mut self, _b: &str, _d: bool) {}
    fn move_mouse_rel(&mut self, _dx: i32, _dy: i32) {}
    fn update_vpad(&mut self, _slot: usize, _st: &ControllerState) {}
    fn release_all(&mut self) {}
}
