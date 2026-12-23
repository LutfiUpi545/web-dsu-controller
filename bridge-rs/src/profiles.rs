use std::fs;
use std::path::PathBuf;

use crate::dsu::{ControllerState, DSU_MAX_SLOTS};
use crate::json::{self, Json};

pub fn default_pc_keymap(preset: &str) -> Json {
    let pairs: Vec<(&str, &str)> = match preset {
        "arrows" => vec![
            ("dpadUp", "UP"), ("dpadDown", "DOWN"), ("dpadLeft", "LEFT"), ("dpadRight", "RIGHT"),
            ("lsUp", "UP"), ("lsDown", "DOWN"), ("lsLeft", "LEFT"), ("lsRight", "RIGHT"),
            ("cross", "Z"), ("circle", "X"), ("square", "C"), ("triangle", "V"),
            ("l1", "A"), ("r1", "S"), ("l2", "Q"), ("r2", "W"),
            ("options", "ENTER"), ("share", "BACKSPACE"), ("home", "ESC"),
        ],
        "platformer" => vec![
            ("dpadUp", "W"), ("dpadDown", "S"), ("dpadLeft", "A"), ("dpadRight", "D"),
            ("lsUp", "W"), ("lsDown", "S"), ("lsLeft", "A"), ("lsRight", "D"),
            ("cross", "SPACE"), ("circle", "LSHIFT"), ("square", "J"), ("triangle", "K"),
            ("l1", "Q"), ("r1", "E"), ("l2", "MOUSE_RIGHT"), ("r2", "MOUSE_LEFT"),
            ("options", "ENTER"), ("share", "TAB"), ("home", "ESC"),
        ],
        _ => vec![
            ("dpadUp", "UP"), ("dpadDown", "DOWN"), ("dpadLeft", "LEFT"), ("dpadRight", "RIGHT"),
            ("lsUp", "W"), ("lsDown", "S"), ("lsLeft", "A"), ("lsRight", "D"),
            ("cross", "SPACE"), ("circle", "E"), ("square", "R"), ("triangle", "F"),
            ("l1", "Q"), ("r1", "LSHIFT"), ("l2", "MOUSE_RIGHT"), ("r2", "MOUSE_LEFT"),
            ("l3", "LCTRL"), ("r3", "C"),
            ("options", "ENTER"), ("share", "TAB"), ("home", "ESC"),
        ],
    };
    Json::Obj(pairs.into_iter().map(|(k, v)| (k.to_string(), Json::Str(v.to_string()))).collect())
}

pub fn default_pc_output() -> Json {
    Json::obj(vec![
        ("dsuEnabled", Json::Bool(true)),
        ("keyboardEnabled", Json::Bool(false)),
        ("mouseAimEnabled", Json::Bool(false)),
        ("mouseAimSlot", Json::Num(0.0)),
        ("mouseAimSource", Json::Str("gyro".to_string())),
        ("mouseAimSens", Json::Num(1.0)),
        ("virtualPadAuto", Json::Bool(true)),
        ("activeKeyPreset", Json::Str("wasd".to_string())),
        ("keyMap", default_pc_keymap("wasd")),
    ])
}

pub fn normalize_profile(mut p: Json) -> Json {
    if !matches!(p, Json::Obj(_)) {
        p = Json::Obj(vec![]);
    }
    if p.f64_or("gyroSensitivity", 0.0) <= 0.0 { p.set("gyroSensitivity", Json::Num(1.0)); }
    if p.f64_or("gyroSensPitch", 0.0) <= 0.0 { p.set("gyroSensPitch", Json::Num(1.0)); }
    if p.f64_or("gyroSensYaw", 0.0) <= 0.0 { p.set("gyroSensYaw", Json::Num(1.0)); }
    if p.f64_or("gyroSensRoll", 0.0) <= 0.0 { p.set("gyroSensRoll", Json::Num(1.0)); }
    if p.f64_or("accelSensitivity", 0.0) <= 0.0 { p.set("accelSensitivity", Json::Num(1.0)); }
    let sm = p.f64_or("gyroSmoothing", 0.25).clamp(0.0, 0.9);
    p.set("gyroSmoothing", Json::Num(sm));
    let dz = p.f64_or("gyroDeadzone", 0.6).max(0.0);
    p.set("gyroDeadzone", Json::Num(dz));
    if p.f64_or("mouseAimSens", 0.0) <= 0.0 { p.set("mouseAimSens", Json::Num(1.0)); }

    let mm = p.str_or("motionMode", "");
    if mm.is_empty() {
        let me = p.bool_or("motionEnabled", true);
        p.set("motionMode", Json::Str(if me { "full" } else { "off" }.to_string()));
        p.set("motionEnabled", Json::Bool(me));
    } else {
        p.set("motionEnabled", Json::Bool(mm != "off"));
    }
    if p.str_or("gyroActivateMode", "").is_empty() {
        p.set("gyroActivateMode", Json::Str("always".to_string()));
    }
    if p.str_or("gyroActivateBtn", "").is_empty() {
        p.set("gyroActivateBtn", Json::Str("l2".to_string()));
    }
    if p.get("autoDriftCal").is_none() {
        p.set("autoDriftCal", Json::Bool(true));
    }
    if p.get("rumbleEnabled").is_none() {
        p.set("rumbleEnabled", Json::Bool(true));
    }
    if p.str_or("touchPointerMode", "").is_empty() {
        p.set("touchPointerMode", Json::Str("off".to_string()));
    }
    if p.str_or("orientation", "").is_empty() {
        p.set("orientation", Json::Str("landscape".to_string()));
    }
    p
}

fn mk_builtin(
    id: &str, name: &str, desc: &str, emu: &str, layout: &str, orient: &str,
    motion_mode: &str, gyro_sens: f64, swap_yr: bool, rumble: bool, magic: bool, lock: bool, touch: &str,
) -> Json {
    normalize_profile(Json::obj(vec![
        ("id", Json::Str(id.to_string())),
        ("name", Json::Str(name.to_string())),
        ("description", Json::Str(desc.to_string())),
        ("emulatorHint", Json::Str(emu.to_string())),
        ("layout", Json::Str(layout.to_string())),
        ("orientation", Json::Str(orient.to_string())),
        ("isBuiltin", Json::Bool(true)),
        ("motionMode", Json::Str(motion_mode.to_string())),
        ("motionEnabled", Json::Bool(motion_mode != "off")),
        ("gyroSensitivity", Json::Num(gyro_sens)),
        ("swapYawRoll", Json::Bool(swap_yr)),
        ("rumbleEnabled", Json::Bool(rumble)),
        ("magicSwipe", Json::Bool(magic)),
        ("buttonLockEnabled", Json::Bool(lock)),
        ("touchPointerMode", Json::Str(touch.to_string())),
    ]))
}

pub fn builtin_profiles() -> Vec<Json> {
    vec![
        mk_builtin("wii_remote", "Wii Remote", "Portrait Wii Remote + D-Pad, A/B/1/2, Motion & IR Pointer (Dolphin)", "Dolphin (Wii)", "wii_remote", "portrait", "full", 1.0, false, true, false, false, "ir"),
        mk_builtin("wii_sideways", "Wii Remote (Sideways)", "Landscape NES-style Wii Remote untuk Mario Kart Wii, NSMB Wii", "Dolphin (Wii)", "wii_sideways", "landscape", "tilt_only", 1.0, true, true, false, false, "off"),
        mk_builtin("wii_nunchuk", "Wii Nunchuk", "Portrait Nunchuk (C, Z, Stick + Motion) — pasangkan dengan Wii Remote", "Dolphin (Wii)", "wii_nunchuk", "portrait", "full", 1.0, false, false, false, false, "off"),
        mk_builtin("wii_combo", "Wii Remote + Nunchuk (1 HP)", "Hybrid Landscape 1 HP: Stick & C/Z kiri + A/B/1/2/D-Pad & Motion kanan", "Dolphin (Wii)", "wii_combo", "landscape", "full", 1.0, false, true, false, false, "ir"),
        mk_builtin("wii_classic", "Wii Classic / Wii U GamePad", "Dual-Stick + ZL/ZR/L/R/AL/AR + ABXY Nintendo + Gyro (Dolphin & Cemu)", "Dolphin / Cemu", "wii_classic", "landscape", "full", 1.0, false, true, false, true, "touchpad"),
        mk_builtin("switch_pro", "Switch Pro Controller", "Full Switch Pro layout + Gyro aiming (Yuzu, Ryujinx, Suyu, Cemu)", "Yuzu / Ryujinx", "switch_pro", "landscape", "gyro_only", 1.2, false, true, false, true, "off"),
        mk_builtin("joycon_left", "Joy-Con Left (+ Magic Swipe)", "Joy-Con Kiri vertical + SL/SR/L/ZL + Magic Swipe combo & Gyro", "Yuzu / Ryujinx", "joycon_left", "portrait", "full", 1.0, false, true, true, false, "off"),
        mk_builtin("joycon_right", "Joy-Con Right (+ Magic Swipe)", "Joy-Con Kanan vertical + SL/SR/R/ZR + ABXY + Magic Swipe & Gyro", "Yuzu / Ryujinx", "joycon_right", "portrait", "full", 1.0, false, true, true, false, "off"),
        mk_builtin("xbox_360", "Xbox 360 / Standard Pad", "Ergonomic 21:9 Xbox ABXY + Dual Sticks + LT/RT/LB/RB (PC & Emu)", "PC / XInput / Emu", "xbox_360", "landscape", "gyro_only", 1.0, false, true, false, false, "off"),
        mk_builtin("ds4", "DualShock 4 (Native Touch + Gyro)", "Layout PS4 lengkap dengan Touchpad interaktif & Motion 6-axis", "RPCS3 / PCSX2 / Cemu", "ds4", "landscape", "full", 1.0, false, true, false, false, "touchpad"),
    ]
}

#[derive(Clone)]
pub struct PersistedConfig {
    pub global_profile_id: String,
    pub preferred_proto: String,
    pub slot_configs: [Json; DSU_MAX_SLOTS],
    pub custom_profiles: Vec<Json>,
    pub shared_profiles: Vec<Json>,
    pub pc_output: Json,
}

impl Default for PersistedConfig {
    fn default() -> Self {
        Self {
            global_profile_id: "wii_remote".to_string(),
            preferred_proto: "https".to_string(),
            slot_configs: std::array::from_fn(|_| {
                Json::obj(vec![
                    ("mode", Json::Str("global".to_string())),
                    ("profileId", Json::Str("wii_remote".to_string())),
                ])
            }),
            custom_profiles: Vec::new(),
            shared_profiles: Vec::new(),
            pc_output: default_pc_output(),
        }
    }
}

impl PersistedConfig {
    pub fn to_json(&self) -> Json {
        Json::obj(vec![
            ("globalProfileId", Json::Str(self.global_profile_id.clone())),
            ("preferredProto", Json::Str(self.preferred_proto.clone())),
            ("slotConfigs", Json::Arr(self.slot_configs.to_vec())),
            ("customProfiles", Json::Arr(self.custom_profiles.clone())),
            ("sharedProfiles", Json::Arr(self.shared_profiles.clone())),
            ("pcOutput", self.pc_output.clone()),
        ])
    }

    pub fn load(path: &str) -> Self {
        let mut cfg = Self::default();
        let raw = match fs::read_to_string(path) {
            Ok(s) => s,
            Err(_) => return cfg,
        };
        let j = match json::parse(&raw) {
            Ok(v) => v,
            Err(_) => return cfg,
        };
        let g = j.str_or("globalProfileId", "wii_remote");
        if !g.is_empty() { cfg.global_profile_id = g; }
        let pp = j.str_or("preferredProto", "http");
        if pp == "http" || pp == "https" { cfg.preferred_proto = pp; }
        if let Some(arr) = j.get("slotConfigs").and_then(|v| v.as_arr()) {
            for i in 0..DSU_MAX_SLOTS.min(arr.len()) {
                cfg.slot_configs[i] = arr[i].clone();
            }
        }
        if let Some(arr) = j.get("customProfiles").and_then(|v| v.as_arr()) {
            cfg.custom_profiles = arr.iter().cloned().map(normalize_profile).collect();
        }
        if let Some(arr) = j.get("sharedProfiles").and_then(|v| v.as_arr()) {
            cfg.shared_profiles = arr.iter().cloned().map(|mut p| {
                p.set("isShared", Json::Bool(true));
                normalize_profile(p)
            }).collect();
        }
        if let Some(pc) = j.get("pcOutput") {
            if matches!(pc, Json::Obj(_)) {
                cfg.pc_output = pc.clone();
                if cfg.pc_output.get("keyMap").is_none() {
                    let preset = cfg.pc_output.str_or("activeKeyPreset", "wasd");
                    cfg.pc_output.set("keyMap", default_pc_keymap(&preset));
                }
            }
        }
        cfg
    }

    pub fn save(&self, path: &str) {
        if path.is_empty() { return; }
        let _ = fs::write(path, self.to_json().to_string_compact());
    }

    pub fn all_profiles(&self) -> Vec<Json> {
        let mut out = builtin_profiles();
        for mut cp in self.custom_profiles.clone() {
            cp.set("isBuiltin", Json::Bool(false));
            out.push(normalize_profile(cp));
        }
        for mut sp in self.shared_profiles.clone() {
            sp.set("isBuiltin", Json::Bool(false));
            sp.set("isShared", Json::Bool(true));
            out.push(normalize_profile(sp));
        }
        out
    }

    pub fn find_profile(&self, id: &str) -> Json {
        for p in builtin_profiles() {
            if p.str_or("id", "") == id { return p; }
        }
        for p in &self.custom_profiles {
            if p.str_or("id", "") == id { return normalize_profile(p.clone()); }
        }
        for p in &self.shared_profiles {
            if p.str_or("id", "") == id {
                let mut cp = p.clone();
                cp.set("isShared", Json::Bool(true));
                return normalize_profile(cp);
            }
        }
        builtin_profiles().into_iter().next().unwrap()
    }

    pub fn resolve_slot(&self, slot: usize) -> (Json, String) {
        if slot >= DSU_MAX_SLOTS {
            return (self.find_profile(&self.global_profile_id), "global".to_string());
        }
        let sc = &self.slot_configs[slot];
        let is_override = sc.str_or("mode", "global") == "override";
        let prof_id = sc.str_or("profileId", "");
        let (mut base, mode) = if is_override && !prof_id.is_empty() {
            (self.find_profile(&prof_id), "override".to_string())
        } else {
            (self.find_profile(&self.global_profile_id), "global".to_string())
        };

        if is_override {
            if let Some(b) = sc.get("motionOverride").and_then(|v| v.as_bool()) {
                base.set("motionEnabled", Json::Bool(b));
                if !b { base.set("motionMode", Json::Str("off".to_string())); }
                else if base.str_or("motionMode", "") == "off" { base.set("motionMode", Json::Str("full".to_string())); }
            }
            let mm = sc.str_or("motionMode", "");
            if !mm.is_empty() {
                base.set("motionMode", Json::Str(mm.clone()));
                base.set("motionEnabled", Json::Bool(mm != "off"));
            }
            if let Some(b) = sc.get("rumbleOverride").and_then(|v| v.as_bool()) { base.set("rumbleEnabled", Json::Bool(b)); }
            if let Some(b) = sc.get("invertStickY").and_then(|v| v.as_bool()) { base.set("invertStickY", Json::Bool(b)); }
            if let Some(b) = sc.get("invertGyroPitch").and_then(|v| v.as_bool()) { base.set("invertGyroPitch", Json::Bool(b)); }
            if let Some(b) = sc.get("invertGyroYaw").and_then(|v| v.as_bool()) { base.set("invertGyroYaw", Json::Bool(b)); }
            if let Some(b) = sc.get("invertGyroRoll").and_then(|v| v.as_bool()) { base.set("invertGyroRoll", Json::Bool(b)); }
            if let Some(b) = sc.get("swapYawRoll").and_then(|v| v.as_bool()) { base.set("swapYawRoll", Json::Bool(b)); }
            if let Some(s) = sc.get("gyroSensOverride").and_then(|v| v.as_f64()) {
                if s > 0.05 { base.set("gyroSensitivity", Json::Num(s)); }
            }
            let ol = sc.str_or("orientationLock", "");
            if ol == "portrait" || ol == "landscape" {
                base.set("orientation", Json::Str(ol));
            }
        }
        (normalize_profile(base), mode)
    }
}

pub fn default_config_path() -> String {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let p: PathBuf = dir.join("dsu-web-config.json");
            return p.to_string_lossy().into_owned();
        }
    }
    "dsu-web-config.json".to_string()
}

pub fn apply_motion_profile(mut st: ControllerState, prof: &Json) -> ControllerState {
    let mode = prof.str_or("motionMode", "full");
    let enabled = prof.bool_or("motionEnabled", true);
    if !enabled || mode == "off" {
        st.accel_x = 0.0; st.accel_y = -1.0; st.accel_z = 0.0;
        st.gyro_pitch = 0.0; st.gyro_yaw = 0.0; st.gyro_roll = 0.0;
        return st;
    }

    let as_ = prof.f64_or("accelSensitivity", 1.0).max(0.05) as f32;
    let gs = prof.f64_or("gyroSensitivity", 1.0).max(0.05) as f32;
    let gp_s = prof.f64_or("gyroSensPitch", 1.0).max(0.05) as f32;
    let gy_s = prof.f64_or("gyroSensYaw", 1.0).max(0.05) as f32;
    let gr_s = prof.f64_or("gyroSensRoll", 1.0).max(0.05) as f32;

    if mode == "tilt_only" || mode == "shake_only" {
        st.gyro_pitch = 0.0; st.gyro_yaw = 0.0; st.gyro_roll = 0.0;
    } else {
        let mut p = st.gyro_pitch;
        let mut y = st.gyro_yaw;
        let mut r = st.gyro_roll;
        if prof.bool_or("swapYawRoll", false) {
            std::mem::swap(&mut y, &mut r);
        }
        let dz = prof.f64_or("gyroDeadzone", 0.0) as f32;
        if dz > 0.0 {
            if p.abs() < dz { p = 0.0; }
            if y.abs() < dz { y = 0.0; }
            if r.abs() < dz { r = 0.0; }
        }
        p *= gs * gp_s;
        y *= gs * gy_s;
        r *= gs * gr_s;
        if prof.bool_or("invertGyroPitch", false) { p = -p; }
        if prof.bool_or("invertGyroYaw", false) { y = -y; }
        if prof.bool_or("invertGyroRoll", false) { r = -r; }
        st.gyro_pitch = p;
        st.gyro_yaw = y;
        st.gyro_roll = r;
    }

    if mode == "gyro_only" {
        st.accel_x = 0.0; st.accel_y = -1.0; st.accel_z = 0.0;
    } else {
        st.accel_x *= as_;
        st.accel_y *= as_;
        st.accel_z *= as_;
    }
    st
}

fn get_btn(st: &ControllerState, k: &str) -> bool {
    match k {
        "cross" => st.cross, "circle" => st.circle, "square" => st.square, "triangle" => st.triangle,
        "l1" => st.l1, "r1" => st.r1, "l2" => st.l2, "r2" => st.r2, "l3" => st.l3, "r3" => st.r3,
        "share" => st.share, "options" => st.options, "home" => st.home, "touchBtn" => st.touch_btn,
        "dpadUp" => st.dpad_up, "dpadDown" => st.dpad_down, "dpadLeft" => st.dpad_left, "dpadRight" => st.dpad_right,
        _ => false,
    }
}

fn set_btn(st: &mut ControllerState, k: &str, v: bool) {
    match k {
        "cross" => st.cross = v, "circle" => st.circle = v, "square" => st.square = v, "triangle" => st.triangle = v,
        "l1" => st.l1 = v, "r1" => st.r1 = v, "l2" => st.l2 = v, "r2" => st.r2 = v, "l3" => st.l3 = v, "r3" => st.r3 = v,
        "share" => st.share = v, "options" => st.options = v, "home" => st.home = v, "touchBtn" => st.touch_btn = v,
        "dpadUp" => st.dpad_up = v, "dpadDown" => st.dpad_down = v, "dpadLeft" => st.dpad_left = v, "dpadRight" => st.dpad_right = v,
        _ => {}
    }
}

pub fn apply_button_map(in_st: &ControllerState, bmap: &[(String, Json)]) -> ControllerState {
    let mut out = in_st.clone();
    for (src, _) in bmap {
        set_btn(&mut out, src, false);
    }
    for (src, dst_j) in bmap {
        if let Some(dst) = dst_j.as_str() {
            if !dst.is_empty() && dst != "none" && get_btn(in_st, src) {
                set_btn(&mut out, dst, true);
            }
        }
    }
    out
}
