mod dolphin;
mod dsu;
mod json;
mod pcinput;
mod profiles;
mod qr;
mod tls;
mod ws;

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, TcpListener, UdpSocket};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use dsu::{format_mac, now_millis, ControllerState, DsuServer, DSU_DEFAULT_PORT, DSU_MAX_SLOTS};
use json::Json;
use pcinput::PcInputManager;
use profiles::{apply_button_map, apply_motion_profile, default_config_path, default_pc_keymap, normalize_profile, PersistedConfig};
use tls::{build_self_signed_tls, Transport};
use ws::{compute_accept_key, split_ws, WsSender};

const APP_VERSION: &str = "2.2.2";

// Embedded web assets — single portable executable with zero external files!
const ASSET_INDEX_HTML: &[u8] = include_bytes!("../../public/index.html");
const ASSET_STYLES_CSS: &[u8] = include_bytes!("../../public/styles.css");
const ASSET_STUDIO_CSS: &[u8] = include_bytes!("../../public/studio.css");
const ASSET_CONTROLLER_JS: &[u8] = include_bytes!("../../public/controller.js");
const ASSET_HOST_HTML: &[u8] = include_bytes!("../../public/host.html");
const ASSET_HOST_CSS: &[u8] = include_bytes!("../../public/host.css");
const ASSET_HOST_JS: &[u8] = include_bytes!("../../public/host.js");
const ASSET_ICON_SVG: &[u8] = include_bytes!("../../public/icon.svg");
const ASSET_MANIFEST: &[u8] = include_bytes!("../../public/manifest.webmanifest");

#[derive(Clone)]
enum PlayerSink {
    Ws(WsSender),
    Sse(Transport),
}

impl PlayerSink {
    fn send_text(&self, text: &str) -> std::io::Result<()> {
        match self {
            PlayerSink::Ws(ws) => ws.send_text(text),
            PlayerSink::Sse(tx) => {
                let frame = format!("data: {text}\n\n");
                tx.write_all_and_flush(frame.as_bytes())
            }
        }
    }

    fn close(&self) {
        match self {
            PlayerSink::Ws(ws) => ws.close(),
            PlayerSink::Sse(tx) => tx.close(),
        }
    }
}

struct PlayerSession {
    slot: usize,
    id: String,
    device_label: String,
    input_source: String,
    local_custom: String,
    secure_ctx: bool,
    has_motion: bool,
    gyro_active: bool,
    battery_pct: i64,
    muted: bool,
    connected_at: i64,
    state: ControllerState,
    ws: PlayerSink,
    ws_id: u64,
    last_host_tx: Instant,
}

impl PlayerSession {
    fn to_json(&self) -> Json {
        Json::obj(vec![
            ("slot", Json::Num(self.slot as f64)),
            ("id", Json::Str(self.id.clone())),
            ("deviceLabel", Json::Str(self.device_label.clone())),
            ("inputSource", Json::Str(self.input_source.clone())),
            ("localCustom", Json::Str(self.local_custom.clone())),
            ("secureCtx", Json::Bool(self.secure_ctx)),
            ("hasMotion", Json::Bool(self.has_motion)),
            ("gyroActive", Json::Bool(self.gyro_active)),
            ("batteryPct", Json::Num(self.battery_pct as f64)),
            ("muted", Json::Bool(self.muted)),
            ("connectedAt", Json::Num(self.connected_at as f64)),
            ("state", self.state.to_json()),
        ])
    }
}

struct AppState {
    http_port: u16,
    https_port: u16,
    https_enabled: bool,
    cert_der: Vec<u8>,
    primary_ip: String,
    config_path: String,
    cfg: PersistedConfig,
    next_ws_id: u64,
    players: HashMap<usize, PlayerSession>,
    hosts: HashMap<u64, WsSender>,
    vpads: HashMap<u64, WsSender>,
    pc: PcInputManager,
}

struct SharedApp {
    state: Mutex<AppState>,
    dsu: DsuServer,
}

impl AppState {
    fn build_meta_json(&self, dsu_port: u16) -> Json {
        let proto = if self.https_enabled && self.cfg.preferred_proto == "https" {
            "https"
        } else {
            "http"
        };
        Json::obj(vec![
            ("port", Json::Num(self.http_port as f64)),
            ("httpsPort", Json::Num(self.https_port as f64)),
            ("httpsEnabled", Json::Bool(self.https_enabled)),
            ("dsuPort", Json::Num(dsu_port as f64)),
            ("primaryIp", Json::Str(self.primary_ip.clone())),
            ("addresses", Json::Arr(vec![Json::obj(vec![
                ("name", Json::Str("LAN".to_string())),
                ("address", Json::Str(self.primary_ip.clone())),
            ])])),
            ("preferredProto", Json::Str(proto.to_string())),
            ("maxSlots", Json::Num(DSU_MAX_SLOTS as f64)),
            ("version", Json::Str(APP_VERSION.to_string())),
            ("engine", Json::Str("Rust (rustls)".to_string())),
            ("pcStatus", self.pc.status_json(self.vpads.len())),
        ])
    }

    fn build_slots_json(&self) -> Json {
        let mut out = Vec::with_capacity(DSU_MAX_SLOTS);
        for s in 0..DSU_MAX_SLOTS {
            let (prof, mode) = self.cfg.resolve_slot(s);
            let player_j = match self.players.get(&s) {
                Some(p) => p.to_json(),
                None => Json::Null,
            };
            out.push(Json::obj(vec![
                ("slot", Json::Num(s as f64)),
                ("playerNum", Json::Num((s + 1) as f64)),
                ("dsuName", Json::Str(format!("DSUClient/{s}/"))),
                ("mac", Json::Str(format_mac(s))),
                ("config", self.cfg.slot_configs[s].clone()),
                ("resolvedMode", Json::Str(mode)),
                ("resolvedProfile", prof),
                ("player", player_j),
            ]));
        }
        Json::Arr(out)
    }

    fn build_full_state_json(&self, dsu: &DsuServer) -> Json {
        Json::obj(vec![
            ("type", Json::Str("state".to_string())),
            ("meta", self.build_meta_json(dsu.port())),
            ("config", self.cfg.to_json()),
            ("profiles", Json::Arr(self.cfg.all_profiles())),
            ("slots", self.build_slots_json()),
            ("dsuStats", dsu.stats_json()),
        ])
    }

    fn broadcast_hosts(&self, msg: &Json) {
        if self.hosts.is_empty() { return; }
        let txt = msg.to_string_compact();
        for h in self.hosts.values() {
            let _ = h.send_text(&txt);
        }
    }

    fn broadcast_vpads(&self, slot: usize, st: &ControllerState) {
        if self.vpads.is_empty() { return; }
        let txt = Json::obj(vec![
            ("type", Json::Str("vpad".to_string())),
            ("slot", Json::Num(slot as f64)),
            ("state", st.to_json()),
        ]).to_string_compact();
        for vp in self.vpads.values() {
            let _ = vp.send_text(&txt);
        }
    }

    fn push_assign_to_player(&self, slot: usize) {
        let Some(p) = self.players.get(&slot) else { return; };
        let (prof, mode) = self.cfg.resolve_slot(slot);
        let global_name = self.cfg.find_profile(&self.cfg.global_profile_id).str_or("name", "Wii Remote");
        let msg = Json::obj(vec![
            ("type", Json::Str("assign".to_string())),
            ("sid", Json::Str(p.id.clone())),
            ("slot", Json::Num(slot as f64)),
            ("playerNum", Json::Num((slot + 1) as f64)),
            ("dsuName", Json::Str(format!("DSUClient/{slot}/"))),
            ("mac", Json::Str(format_mac(slot))),
            ("profileMode", Json::Str(mode)),
            ("profile", prof),
            ("muted", Json::Bool(p.muted)),
            ("globalName", Json::Str(global_name)),
            ("sharedProfiles", Json::Arr(self.cfg.shared_profiles.clone())),
            ("pcOutput", Json::obj(vec![
                ("dsuEnabled", Json::Bool(self.cfg.pc_output.bool_or("dsuEnabled", true))),
                ("keyboardEnabled", Json::Bool(self.cfg.pc_output.bool_or("keyboardEnabled", false))),
                ("mouseAimEnabled", Json::Bool(self.cfg.pc_output.bool_or("mouseAimEnabled", false))),
            ])),
        ]);
        let _ = p.ws.send_text(&msg.to_string_compact());
    }

    fn broadcast_shared_vault_to_players(&self) {
        let txt = Json::obj(vec![
            ("type", Json::Str("shared_vault".to_string())),
            ("sharedProfiles", Json::Arr(self.cfg.shared_profiles.clone())),
        ]).to_string_compact();
        for p in self.players.values() {
            let _ = p.ws.send_text(&txt);
        }
    }

    fn sync_slot_outputs(&mut self, slot: usize, dsu: &DsuServer) {
        let Some(p) = self.players.get(&slot) else {
            dsu.clear_slot(slot);
            self.pc.clear_slot(slot);
            let mut st = ControllerState::default();
            st.connected = false;
            self.broadcast_vpads(slot, &st);
            return;
        };
        let (prof, _) = self.cfg.resolve_slot(slot);
        let mut st = if p.muted {
            let mut s = ControllerState::default();
            s.connected = true;
            s.rumble_enabled = false;
            s
        } else {
            let mut s = p.state.clone();
            s.connected = true;
            s.invert_stick_y = prof.bool_or("invertStickY", false);
            s.rumble_enabled = prof.bool_or("rumbleEnabled", true);
            s = apply_motion_profile(s, &prof);
            if let Some(bmap) = prof.get("buttonMap").and_then(|v| v.as_obj()) {
                if !bmap.is_empty() {
                    s = apply_button_map(&s, bmap);
                }
            }
            s
        };
        st.connected = true;

        if self.cfg.pc_output.bool_or("dsuEnabled", true) {
            dsu.set_slot_state(slot, st.clone());
        } else {
            dsu.clear_slot(slot);
        }
        self.pc.apply_slot(slot, &st, &self.cfg.pc_output, &prof);
        self.broadcast_vpads(slot, &st);
    }

    fn find_free_slot(&self, preferred: Option<usize>) -> Option<usize> {
        if let Some(s) = preferred {
            if s < DSU_MAX_SLOTS && !self.players.contains_key(&s) {
                return Some(s);
            }
        }
        (0..DSU_MAX_SLOTS).find(|s| !self.players.contains_key(s))
    }

    fn find_slot_by_ws(&self, ws_id: u64) -> Option<usize> {
        self.players.values().find(|p| p.ws_id == ws_id).map(|p| p.slot)
    }

    fn find_slot_by_sid(&self, sid: &str) -> Option<usize> {
        self.players.values().find(|p| p.id == sid).map(|p| p.slot)
    }

    fn save_shared_profile(&mut self, mut p: Json, author_fallback: &str, dsu: &DsuServer) -> Json {
        p.set("isBuiltin", Json::Bool(false));
        p.set("isShared", Json::Bool(true));
        let cur_id = p.str_or("id", "");
        if cur_id.is_empty() || !cur_id.starts_with("shared_") {
            p.set("id", Json::Str(format!("shared_{}", now_millis())));
        }
        if p.str_or("name", "").trim().is_empty() {
            p.set("name", Json::Str("Shared Layout".to_string()));
        }
        if p.str_or("authorDevice", "").trim().is_empty() {
            p.set("authorDevice", Json::Str(if author_fallback.is_empty() { "Device" } else { author_fallback }.to_string()));
        }
        if p.i64_or("createdAt", 0) == 0 {
            p.set("createdAt", Json::Num(now_millis() as f64));
        }
        if p.str_or("layout", "").is_empty() {
            let has_items = p.get("customLayout").and_then(|c| c.get("items")).and_then(|a| a.as_arr()).map(|a| !a.is_empty()).unwrap_or(false);
            p.set("layout", Json::Str(if has_items { "custom" } else { "wii_remote" }.to_string()));
        }
        if p.str_or("emulatorHint", "").is_empty() {
            let auth = p.str_or("authorDevice", "Device");
            p.set("emulatorHint", Json::Str(format!("Shared • {auth}")));
        }
        let saved = normalize_profile(p);
        let sid = saved.str_or("id", "");
        if let Some(existing) = self.cfg.shared_profiles.iter_mut().find(|x| x.str_or("id", "") == sid) {
            *existing = saved.clone();
        } else {
            self.cfg.shared_profiles.push(saved.clone());
        }
        self.cfg.save(&self.config_path);
        self.broadcast_shared_vault_to_players();
        let full = self.build_full_state_json(dsu);
        self.broadcast_hosts(&full);
        saved
    }

    fn apply_bundle(&mut self, bundle_id: &str) {
        let set_all = |this: &mut Self, prof_id: &str| {
            this.cfg.global_profile_id = prof_id.to_string();
            for s in 0..DSU_MAX_SLOTS {
                this.cfg.slot_configs[s] = Json::obj(vec![
                    ("mode", Json::Str("global".to_string())),
                    ("profileId", Json::Str(prof_id.to_string())),
                ]);
            }
        };
        let set_emu_mode = |this: &mut Self| {
            this.cfg.pc_output.set("dsuEnabled", Json::Bool(true));
            this.cfg.pc_output.set("keyboardEnabled", Json::Bool(false));
            this.cfg.pc_output.set("mouseAimEnabled", Json::Bool(false));
            this.pc.release_all();
        };
        match bundle_id {
            "dolphin_wiimote" => { set_emu_mode(self); set_all(self, "wii_remote"); }
            "dolphin_sideways" => { set_emu_mode(self); set_all(self, "wii_sideways"); }
            "dolphin_nunchuk_2p" => {
                set_emu_mode(self);
                self.cfg.global_profile_id = "wii_remote".to_string();
                self.cfg.slot_configs[0] = Json::obj(vec![("mode", Json::Str("override".into())), ("profileId", Json::Str("wii_nunchuk".into()))]);
                self.cfg.slot_configs[1] = Json::obj(vec![("mode", Json::Str("override".into())), ("profileId", Json::Str("wii_remote".into()))]);
                self.cfg.slot_configs[2] = Json::obj(vec![("mode", Json::Str("global".into())), ("profileId", Json::Str("wii_remote".into()))]);
                self.cfg.slot_configs[3] = Json::obj(vec![("mode", Json::Str("global".into())), ("profileId", Json::Str("wii_remote".into()))]);
            }
            "dolphin_combo_1p" => { set_emu_mode(self); set_all(self, "wii_combo"); }
            "cemu_classic" => { set_emu_mode(self); set_all(self, "wii_classic"); }
            "switch_pro" => { set_emu_mode(self); set_all(self, "switch_pro"); }
            "switch_joycon_pair" => {
                set_emu_mode(self);
                self.cfg.global_profile_id = "joycon_left".to_string();
                self.cfg.slot_configs[0] = Json::obj(vec![("mode", Json::Str("override".into())), ("profileId", Json::Str("joycon_left".into()))]);
                self.cfg.slot_configs[1] = Json::obj(vec![("mode", Json::Str("override".into())), ("profileId", Json::Str("joycon_right".into()))]);
                self.cfg.slot_configs[2] = Json::obj(vec![("mode", Json::Str("global".into())), ("profileId", Json::Str("joycon_left".into()))]);
                self.cfg.slot_configs[3] = Json::obj(vec![("mode", Json::Str("global".into())), ("profileId", Json::Str("joycon_left".into()))]);
            }
            "xbox_360" => { set_emu_mode(self); set_all(self, "xbox_360"); }
            "pc_wlan" => { self.cfg.pc_output.set("keyboardEnabled", Json::Bool(true)); set_all(self, "xbox_360"); }
            "ds4" => { set_emu_mode(self); set_all(self, "ds4"); }
            _ => {}
        }
    }
}

fn detect_primary_lan_ip() -> String {
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
        if sock.connect("192.0.2.1:80").is_ok() || sock.connect("8.8.8.8:80").is_ok() {
            if let Ok(local) = sock.local_addr() {
                if let IpAddr::V4(v4) = local.ip() {
                    if !v4.is_loopback() && !v4.is_unspecified() {
                        return v4.to_string();
                    }
                }
            }
        }
    }
    Ipv4Addr::LOCALHOST.to_string()
}

fn open_browser(url: &str) {
    #[cfg(target_os = "windows")]
    let _ = Command::new("rundll32").args(["url.dll,FileProtocolHandler", url]).spawn();
    #[cfg(target_os = "macos")]
    let _ = Command::new("open").arg(url).spawn();
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    let _ = Command::new("xdg-open").arg(url).spawn();
}

fn battery_pct_to_dsu(pct: i64) -> u8 {
    if pct <= 10 { 0x01 } else if pct <= 30 { 0x02 } else if pct <= 60 { 0x03 } else if pct <= 85 { 0x04 } else { 0x05 }
}

fn infer_device_label(ua: &str) -> String {
    let u = ua.to_lowercase();
    if u.contains("iphone") { "iPhone" }
    else if u.contains("ipad") { "iPad" }
    else if u.contains("android") { "Android" }
    else if u.contains("windows") { "Windows" }
    else if u.contains("macintosh") || u.contains("mac os") { "macOS" }
    else if u.contains("linux") { "Linux" }
    else { "Web Device" }.to_string()
}

fn url_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(b) = u8::from_str_radix(hex, 16) {
                    out.push(b);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_query(qs: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in qs.split('&') {
        if pair.is_empty() { continue; }
        let mut it = pair.splitn(2, '=');
        let k = url_decode(it.next().unwrap_or(""));
        let v = url_decode(it.next().unwrap_or(""));
        map.insert(k, v);
    }
    map
}

fn write_http(tx: &Transport, status: &str, content_type: &str, body: &[u8], extra_hdr: &str) {
    let hdr = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nPermissions-Policy: accelerometer=(self), gyroscope=(self), magnetometer=(self)\r\nConnection: close\r\n{extra_hdr}\r\n",
        body.len()
    );
    let mut resp = Vec::with_capacity(hdr.len() + body.len());
    resp.extend_from_slice(hdr.as_bytes());
    resp.extend_from_slice(body);
    let _ = tx.write_all_and_flush(&resp);
    tx.close();
}

fn read_http_head(tx: &Transport) -> Option<(String, Vec<u8>)> {
    let mut raw = Vec::with_capacity(1024);
    let mut tmp = [0u8; 2048];
    loop {
        if raw.len() > 32 * 1024 {
            return None;
        }
        let n = tx.read_some(&mut tmp).ok()?;
        if n == 0 {
            return None;
        }
        raw.extend_from_slice(&tmp[..n]);
        if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&raw[..pos]).into_owned();
            let leftover = raw[pos + 4..].to_vec();
            return Some((head, leftover));
        }
    }
}

fn handle_client(tx: Transport, app: Arc<SharedApp>) {
    let Some((head_str, mut leftover)) = read_http_head(&tx) else {
        tx.close();
        return;
    };
    let mut lines = head_str.split("\r\n");
    let req_line = lines.next().unwrap_or("");
    let parts: Vec<&str> = req_line.split_whitespace().collect();
    if parts.len() < 2 {
        tx.close();
        return;
    }
    let method = parts[0];
    let full_target = parts[1];
    let (path, qs) = match full_target.split_once('?') {
        Some((p, q)) => (p, q),
        None => (full_target, ""),
    };
    let query = parse_query(qs);

    let mut headers: HashMap<String, String> = HashMap::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    // WebSocket Upgrade (works identically over both ws:// and wss://!)
    if path == "/ws" {
        let Some(ws_key) = headers.get("sec-websocket-key") else {
            write_http(&tx, "400 Bad Request", "text/plain", b"Missing Sec-WebSocket-Key", "");
            return;
        };
        let accept = compute_accept_key(ws_key);
        let resp = format!(
            "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n"
        );
        if tx.write_all_and_flush(resp.as_bytes()).is_err() {
            tx.close();
            return;
        }
        let is_tls = tx.is_tls();
        let Ok((ws_reader, ws_sender)) = split_ws(tx, leftover) else { return; };
        let role = query.get("role").map(|s| s.as_str()).unwrap_or("player");
        let ua = headers.get("user-agent").cloned().unwrap_or_default();
        match role {
            "host" => handle_host_ws(ws_reader, ws_sender, app),
            "vpad" => handle_vpad_ws(ws_reader, ws_sender, app),
            _ => {
                let pref = query.get("slot").and_then(|v| v.parse::<usize>().ok());
                handle_player_ws(ws_reader, ws_sender, pref, &ua, is_tls, app);
            }
        }
        return;
    }

    // Read optional HTTP request body
    let content_len = headers.get("content-length").and_then(|v| v.parse::<usize>().ok()).unwrap_or(0).min(1024 * 1024);
    if content_len > leftover.len() {
        let missing = content_len - leftover.len();
        let start = leftover.len();
        leftover.resize(content_len, 0);
        let _ = tx.read_exact_blocking(&mut leftover[start..start + missing]);
    }
    let body = &leftover[..content_len.min(leftover.len())];

    match path {
        "/api/meta" => {
            let payload = {
                let g = app.state.lock().unwrap();
                Json::obj(vec![
                    ("meta", g.build_meta_json(app.dsu.port())),
                    ("config", g.cfg.to_json()),
                    ("profiles", Json::Arr(g.cfg.all_profiles())),
                    ("slots", g.build_slots_json()),
                    ("dsuStats", app.dsu.stats_json()),
                ]).to_string_compact()
            };
            write_http(&tx, "200 OK", "application/json; charset=utf-8", payload.as_bytes(), "");
        }
        "/api/cert.crt" => {
            let cert = app.state.lock().unwrap().cert_der.clone();
            if cert.is_empty() {
                write_http(&tx, "404 Not Found", "text/plain", b"HTTPS disabled", "");
            } else {
                write_http(
                    &tx,
                    "200 OK",
                    "application/x-x509-ca-cert",
                    &cert,
                    "Content-Disposition: attachment; filename=\"DSUWebController-LAN.crt\"\r\n",
                );
            }
        }
        "/api/shared-profiles" => {
            match method {
                "GET" => {
                    let payload = {
                        let g = app.state.lock().unwrap();
                        Json::obj(vec![("sharedProfiles", Json::Arr(g.cfg.shared_profiles.clone()))]).to_string_compact()
                    };
                    write_http(&tx, "200 OK", "application/json; charset=utf-8", payload.as_bytes(), "");
                }
                "POST" => {
                    let raw = String::from_utf8_lossy(body);
                    match json::parse(&raw) {
                        Ok(prof) => {
                            let ua = headers.get("user-agent").cloned().unwrap_or_default();
                            let saved = {
                                let mut g = app.state.lock().unwrap();
                                g.save_shared_profile(prof, &infer_device_label(&ua), &app.dsu)
                            };
                            let resp = Json::obj(vec![("ok", Json::Bool(true)), ("profile", saved)]).to_string_compact();
                            write_http(&tx, "200 OK", "application/json; charset=utf-8", resp.as_bytes(), "");
                        }
                        Err(_) => write_http(&tx, "400 Bad Request", "text/plain", b"Invalid JSON", ""),
                    }
                }
                "DELETE" => {
                    if let Some(id) = query.get("id") {
                        let mut g = app.state.lock().unwrap();
                        g.cfg.shared_profiles.retain(|p| p.str_or("id", "") != *id);
                        g.cfg.save(&g.config_path);
                        g.broadcast_shared_vault_to_players();
                        let full = g.build_full_state_json(&app.dsu);
                        g.broadcast_hosts(&full);
                        write_http(&tx, "200 OK", "application/json; charset=utf-8", br#"{"ok":true}"#, "");
                    } else {
                        write_http(&tx, "400 Bad Request", "text/plain", b"Missing id", "");
                    }
                }
                _ => write_http(&tx, "405 Method Not Allowed", "text/plain", b"Method not allowed", ""),
            }
        }
        "/api/qr.svg" => {
            let target = match query.get("url") {
                Some(u) if !u.is_empty() => u.clone(),
                _ => {
                    let g = app.state.lock().unwrap();
                    if g.https_enabled && g.cfg.preferred_proto == "https" {
                        format!("https://{}:{}/", g.primary_ip, g.https_port)
                    } else {
                        format!("http://{}:{}/", g.primary_ip, g.http_port)
                    }
                }
            };
            match qr::generate_qr_svg(&target) {
                Ok(svg) => write_http(&tx, "200 OK", "image/svg+xml; charset=utf-8", svg.as_bytes(), ""),
                Err(e) => write_http(&tx, "400 Bad Request", "text/plain", e.as_bytes(), ""),
            }
        }
        "/api/dolphin-ini" => {
            let kind = query.get("type").map(|s| s.as_str()).unwrap_or("wiimote");
            let slot = query.get("slot").and_then(|v| v.parse::<usize>().ok()).unwrap_or(0);
            let ns = query.get("nunchukSlot").and_then(|v| v.parse::<usize>().ok()).unwrap_or(if slot == 0 { 1 } else { 0 });
            let (fname, content) = dolphin::generate_dolphin_ini(kind, slot, ns);
            let extra = if query.get("download").map(|v| v == "1").unwrap_or(false) {
                format!("Content-Disposition: attachment; filename=\"{fname}\"\r\n")
            } else {
                String::new()
            };
            write_http(&tx, "200 OK", "text/plain; charset=utf-8", content.as_bytes(), &extra);
        }
        "/api/p/events" => {
            let pref = query.get("slot").and_then(|v| v.parse::<usize>().ok());
            let ua = headers.get("user-agent").cloned().unwrap_or_default();
            handle_player_sse(tx, pref, &ua, app);
        }
        "/api/p/msg" => {
            let sid = query.get("sid").map(|s| s.as_str()).unwrap_or("");
            let raw = String::from_utf8_lossy(body);
            if sid.is_empty() {
                write_http(&tx, "400 Bad Request", "application/json", br#"{"ok":false,"error":"missing sid"}"#, "");
            } else if let Ok(msg) = json::parse(&raw) {
                let found = {
                    let mut g = app.state.lock().unwrap();
                    if let Some(cur_slot) = g.find_slot_by_sid(sid) {
                        process_player_msg(&mut g, cur_slot, &msg, &app.dsu);
                        true
                    } else {
                        false
                    }
                };
                if found {
                    write_http(&tx, "200 OK", "application/json", br#"{"ok":true}"#, "");
                } else {
                    write_http(&tx, "404 Not Found", "application/json", br#"{"ok":false,"error":"session expired"}"#, "");
                }
            } else {
                write_http(&tx, "400 Bad Request", "application/json", br#"{"ok":false,"error":"invalid json"}"#, "");
            }
        }
        "/" | "/index.html" => write_http(&tx, "200 OK", "text/html; charset=utf-8", ASSET_INDEX_HTML, ""),
        "/host" | "/host.html" => write_http(&tx, "200 OK", "text/html; charset=utf-8", ASSET_HOST_HTML, ""),
        "/styles.css" => write_http(&tx, "200 OK", "text/css; charset=utf-8", ASSET_STYLES_CSS, ""),
        "/studio.css" => write_http(&tx, "200 OK", "text/css; charset=utf-8", ASSET_STUDIO_CSS, ""),
        "/controller.js" => write_http(&tx, "200 OK", "application/javascript; charset=utf-8", ASSET_CONTROLLER_JS, ""),
        "/host.css" => write_http(&tx, "200 OK", "text/css; charset=utf-8", ASSET_HOST_CSS, ""),
        "/host.js" => write_http(&tx, "200 OK", "application/javascript; charset=utf-8", ASSET_HOST_JS, ""),
        "/icon.svg" => write_http(&tx, "200 OK", "image/svg+xml; charset=utf-8", ASSET_ICON_SVG, ""),
        "/manifest.webmanifest" => write_http(&tx, "200 OK", "application/manifest+json; charset=utf-8", ASSET_MANIFEST, ""),
        _ => write_http(&tx, "404 Not Found", "text/plain", b"Not Found", ""),
    }
}

fn handle_vpad_ws(mut reader: ws::WsReader, sender: WsSender, app: Arc<SharedApp>) {
    let ws_id = {
        let mut g = app.state.lock().unwrap();
        g.next_ws_id += 1;
        let id = g.next_ws_id;
        g.vpads.insert(id, sender.clone());
        for s in 0..DSU_MAX_SLOTS {
            if let Some(p) = g.players.get(&s) {
                let mut st = p.state.clone();
                st.connected = true;
                let txt = Json::obj(vec![
                    ("type", Json::Str("vpad".into())),
                    ("slot", Json::Num(s as f64)),
                    ("state", st.to_json()),
                ]).to_string_compact();
                let _ = sender.send_text(&txt);
            }
        }
        let full = g.build_full_state_json(&app.dsu);
        g.broadcast_hosts(&full);
        id
    };
    while let Ok(Some(_)) = reader.read_text() {}
    let mut g = app.state.lock().unwrap();
    g.vpads.remove(&ws_id);
    let full = g.build_full_state_json(&app.dsu);
    g.broadcast_hosts(&full);
}

fn process_player_msg(g: &mut AppState, cur_slot: usize, msg: &Json, dsu: &DsuServer) {
    let typ = msg.str_or("type", "");
    match typ.as_str() {
        "hello" => {
            if let Some(pl) = g.players.get_mut(&cur_slot) {
                let dev = msg.str_or("device", "");
                if !dev.is_empty() { pl.device_label = dev; }
                pl.local_custom = msg.str_or("localCustom", "");
                if let Some(b) = msg.get("secure").and_then(|v| v.as_bool()) { pl.secure_ctx = b; }
                if let Some(b) = msg.get("hasMotion").and_then(|v| v.as_bool()) { pl.has_motion = b; }
                if let Some(b) = msg.get("gyroActive").and_then(|v| v.as_bool()) { pl.gyro_active = b; }
                if let Some(bp) = msg.get("batteryPct").and_then(|v| v.as_i64()) {
                    pl.battery_pct = bp;
                    pl.state.battery = battery_pct_to_dsu(bp);
                }
            }
            let full = g.build_full_state_json(dsu);
            g.broadcast_hosts(&full);
        }
        "local_mode" => {
            if let Some(pl) = g.players.get_mut(&cur_slot) {
                pl.local_custom = msg.str_or("localCustom", "");
            }
            let full = g.build_full_state_json(dsu);
            g.broadcast_hosts(&full);
        }
        "share_to_host" => {
            if let Some(prof) = msg.get("profile").cloned() {
                let author = g.players.get(&cur_slot)
                    .map(|p| format!("{} (P{})", p.device_label, cur_slot + 1))
                    .unwrap_or_else(|| "Device".to_string());
                let saved = g.save_shared_profile(prof, &author, dsu);
                let ack = Json::obj(vec![
                    ("type", Json::Str("share_ack".into())),
                    ("profile", saved),
                ]).to_string_compact();
                if let Some(pl) = g.players.get(&cur_slot) {
                    let _ = pl.ws.send_text(&ack);
                }
            }
        }
        "input" => {
            let mut host_tel: Option<Json> = None;
            if let Some(pl) = g.players.get_mut(&cur_slot) {
                let src = msg.str_or("src", "");
                if !src.is_empty() { pl.input_source = src; }
                if let Some(b) = msg.get("gyroActive").and_then(|v| v.as_bool()) { pl.gyro_active = b; }
                if let Some(bp) = msg.get("batteryPct").and_then(|v| v.as_i64()) { pl.battery_pct = bp; }
                if let Some(st_j) = msg.get("state") {
                    let mut st = ControllerState::from_json(st_j);
                    st.battery = battery_pct_to_dsu(pl.battery_pct);
                    pl.state = st;
                }
                let now = Instant::now();
                if now.duration_since(pl.last_host_tx) >= Duration::from_millis(40) {
                    pl.last_host_tx = now;
                    host_tel = Some(Json::obj(vec![
                        ("type", Json::Str("input".into())),
                        ("slot", Json::Num(cur_slot as f64)),
                        ("src", Json::Str(pl.input_source.clone())),
                        ("gyroActive", Json::Bool(pl.gyro_active)),
                        ("state", pl.state.to_json()),
                    ]));
                }
            }
            g.sync_slot_outputs(cur_slot, dsu);
            if let Some(tel) = host_tel {
                g.broadcast_hosts(&tel);
            }
        }
        "ping" => {
            if let Some(pl) = g.players.get(&cur_slot) {
                let _ = pl.ws.send_text(r#"{"type":"pong"}"#);
            }
        }
        _ => {}
    }
}

fn handle_player_sse(tx: Transport, pref: Option<usize>, ua: &str, app: Arc<SharedApp>) {
    let hdr = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nCache-Control: no-cache, no-store\r\nConnection: keep-alive\r\nX-Accel-Buffering: no\r\n\r\n";
    if tx.write_all_and_flush(hdr.as_bytes()).is_err() {
        tx.close();
        return;
    }

    let is_tls = tx.is_tls();
    let sink = PlayerSink::Sse(tx.clone());
    let ws_id = {
        let mut g = app.state.lock().unwrap();
        let Some(slot) = g.find_free_slot(pref) else {
            let err = Json::obj(vec![
                ("type", Json::Str("error".into())),
                ("message", Json::Str("Semua 4 slot penuh (maksimal 4 controller simultan).".into())),
            ]).to_string_compact();
            let _ = sink.send_text(&err);
            sink.close();
            return;
        };
        g.next_ws_id += 1;
        let id = g.next_ws_id;
        let mut st = ControllerState::default();
        st.connected = true;
        g.players.insert(slot, PlayerSession {
            slot,
            id: format!("p-{id}-{}", now_millis() % 10000),
            device_label: infer_device_label(ua),
            input_source: "touch".to_string(),
            local_custom: String::new(),
            secure_ctx: is_tls,
            has_motion: false,
            gyro_active: false,
            battery_pct: 100,
            muted: false,
            connected_at: now_millis(),
            state: st,
            ws: sink.clone(),
            ws_id: id,
            last_host_tx: Instant::now() - Duration::from_secs(1),
        });
        g.push_assign_to_player(slot);
        g.sync_slot_outputs(slot, &app.dsu);
        let full = g.build_full_state_json(&app.dsu);
        g.broadcast_hosts(&full);
        id
    };

    // Keep SSE stream alive with lightweight heartbeat comments until client disconnects or kicked
    loop {
        thread::sleep(Duration::from_secs(2));
        let still_present = app.state.lock().unwrap().find_slot_by_ws(ws_id).is_some();
        if !still_present {
            break;
        }
        if tx.write_all_and_flush(b": hb\n\n").is_err() {
            break;
        }
    }

    tx.close();
    let mut g = app.state.lock().unwrap();
    if let Some(cur_slot) = g.find_slot_by_ws(ws_id) {
        g.players.remove(&cur_slot);
        g.sync_slot_outputs(cur_slot, &app.dsu);
        let full = g.build_full_state_json(&app.dsu);
        g.broadcast_hosts(&full);
    }
}

fn handle_player_ws(mut reader: ws::WsReader, sender: WsSender, pref: Option<usize>, ua: &str, is_tls: bool, app: Arc<SharedApp>) {
    let sink = PlayerSink::Ws(sender.clone());
    let ws_id = {
        let mut g = app.state.lock().unwrap();
        let Some(slot) = g.find_free_slot(pref) else {
            let err = Json::obj(vec![
                ("type", Json::Str("error".into())),
                ("message", Json::Str("Semua 4 slot penuh (maksimal 4 controller simultan).".into())),
            ]).to_string_compact();
            let _ = sink.send_text(&err);
            sink.close();
            return;
        };
        g.next_ws_id += 1;
        let id = g.next_ws_id;
        let mut st = ControllerState::default();
        st.connected = true;
        g.players.insert(slot, PlayerSession {
            slot,
            id: format!("p-{id}-{}", now_millis() % 10000),
            device_label: infer_device_label(ua),
            input_source: "touch".to_string(),
            local_custom: String::new(),
            secure_ctx: is_tls,
            has_motion: false,
            gyro_active: false,
            battery_pct: 100,
            muted: false,
            connected_at: now_millis(),
            state: st,
            ws: sink,
            ws_id: id,
            last_host_tx: Instant::now() - Duration::from_secs(1),
        });
        g.push_assign_to_player(slot);
        g.sync_slot_outputs(slot, &app.dsu);
        let full = g.build_full_state_json(&app.dsu);
        g.broadcast_hosts(&full);
        id
    };

    while let Ok(Some(text)) = reader.read_text() {
        let Ok(msg) = json::parse(&text) else { continue; };
        let mut g = app.state.lock().unwrap();
        let Some(cur_slot) = g.find_slot_by_ws(ws_id) else { break; };
        process_player_msg(&mut g, cur_slot, &msg, &app.dsu);
    }

    sender.close();
    let mut g = app.state.lock().unwrap();
    if let Some(cur_slot) = g.find_slot_by_ws(ws_id) {
        g.players.remove(&cur_slot);
        g.sync_slot_outputs(cur_slot, &app.dsu);
        let full = g.build_full_state_json(&app.dsu);
        g.broadcast_hosts(&full);
    }
}

fn handle_host_ws(mut reader: ws::WsReader, sender: WsSender, app: Arc<SharedApp>) {
    let ws_id = {
        let mut g = app.state.lock().unwrap();
        g.next_ws_id += 1;
        let id = g.next_ws_id;
        g.hosts.insert(id, sender.clone());
        let init = g.build_full_state_json(&app.dsu).to_string_compact();
        let _ = sender.send_text(&init);
        id
    };

    while let Ok(Some(text)) = reader.read_text() {
        let Ok(cmd) = json::parse(&text) else { continue; };
        let typ = cmd.str_or("type", "");
        let mut g = app.state.lock().unwrap();

        match typ.as_str() {
            "set_preferred_proto" => {
                let p = cmd.str_or("proto", "");
                if p == "http" || p == "https" {
                    g.cfg.preferred_proto = p;
                    g.cfg.save(&g.config_path);
                    let full = g.build_full_state_json(&app.dsu);
                    g.broadcast_hosts(&full);
                }
            }
            "set_global_profile" => {
                let pid = cmd.str_or("profileId", "");
                if !pid.is_empty() {
                    g.cfg.global_profile_id = pid.clone();
                    for s in 0..DSU_MAX_SLOTS {
                        let sc = &g.cfg.slot_configs[s];
                        let is_ovr = sc.str_or("mode", "global") == "override";
                        let is_auto_bundle = sc.bool_or("autoBundle", false) || (is_ovr
                            && matches!(sc.str_or("profileId", "").as_str(), "joycon_left" | "joycon_right" | "wii_nunchuk" | "wii_remote")
                            && sc.get("motionOverride").is_none()
                            && sc.get("gyroSensOverride").is_none()
                            && sc.get("invertStickY").is_none());
                        if is_auto_bundle {
                            g.cfg.slot_configs[s] = Json::obj(vec![
                                ("mode", Json::Str("global".into())),
                                ("profileId", Json::Str(pid.clone())),
                            ]);
                        }
                        if g.cfg.slot_configs[s].str_or("mode", "global") != "override" {
                            g.push_assign_to_player(s);
                            g.sync_slot_outputs(s, &app.dsu);
                        }
                    }
                    g.cfg.save(&g.config_path);
                    let full = g.build_full_state_json(&app.dsu);
                    g.broadcast_hosts(&full);
                }
            }
            "apply_bundle" => {
                let bid = cmd.str_or("bundleId", "");
                g.apply_bundle(&bid);
                g.cfg.save(&g.config_path);
                for s in 0..DSU_MAX_SLOTS {
                    g.push_assign_to_player(s);
                    g.sync_slot_outputs(s, &app.dsu);
                }
                let full = g.build_full_state_json(&app.dsu);
                g.broadcast_hosts(&full);
            }
            "set_pc_output" => {
                if let Some(mut pc) = cmd.get("pcOutput").cloned() {
                    if pc.get("keyMap").is_none() {
                        let preset = pc.str_or("activeKeyPreset", "wasd");
                        pc.set("keyMap", default_pc_keymap(&preset));
                    }
                    if !pc.bool_or("keyboardEnabled", false) && !pc.bool_or("mouseAimEnabled", false) {
                        g.pc.release_all();
                    }
                    g.cfg.pc_output = pc;
                    g.cfg.save(&g.config_path);
                    for s in 0..DSU_MAX_SLOTS {
                        g.push_assign_to_player(s);
                        g.sync_slot_outputs(s, &app.dsu);
                    }
                    let full = g.build_full_state_json(&app.dsu);
                    g.broadcast_hosts(&full);
                }
            }
            "set_pc_key_preset" => {
                let preset = cmd.str_or("preset", "wasd");
                g.cfg.pc_output.set("activeKeyPreset", Json::Str(preset.clone()));
                g.cfg.pc_output.set("keyMap", default_pc_keymap(&preset));
                g.pc.release_all();
                g.cfg.save(&g.config_path);
                let full = g.build_full_state_json(&app.dsu);
                g.broadcast_hosts(&full);
            }
            "set_slot_config" => {
                if let (Some(slot), Some(mut sc)) = (cmd.get("slot").and_then(|v| v.as_usize()), cmd.get("slotConfig").cloned()) {
                    if slot < DSU_MAX_SLOTS {
                        if sc.str_or("mode", "global") != "override" {
                            sc.set("mode", Json::Str("global".into()));
                        }
                        if sc.str_or("profileId", "").is_empty() {
                            sc.set("profileId", Json::Str(g.cfg.global_profile_id.clone()));
                        }
                        g.cfg.slot_configs[slot] = sc;
                        g.cfg.save(&g.config_path);
                        g.push_assign_to_player(slot);
                        g.sync_slot_outputs(slot, &app.dsu);
                        let full = g.build_full_state_json(&app.dsu);
                        g.broadcast_hosts(&full);
                    }
                }
            }
            "reset_all_global" => {
                let gid = g.cfg.global_profile_id.clone();
                for s in 0..DSU_MAX_SLOTS {
                    g.cfg.slot_configs[s] = Json::obj(vec![
                        ("mode", Json::Str("global".into())),
                        ("profileId", Json::Str(gid.clone())),
                    ]);
                    g.push_assign_to_player(s);
                    g.sync_slot_outputs(s, &app.dsu);
                }
                g.cfg.save(&g.config_path);
                let full = g.build_full_state_json(&app.dsu);
                g.broadcast_hosts(&full);
            }
            "save_profile" => {
                if let Some(mut p) = cmd.get("profile").cloned() {
                    p.set("isBuiltin", Json::Bool(false));
                    if p.str_or("id", "").is_empty() {
                        p.set("id", Json::Str(format!("custom_{}", now_millis())));
                    }
                    if p.str_or("name", "").trim().is_empty() {
                        p.set("name", Json::Str("Custom Profile".into()));
                    }
                    let p = normalize_profile(p);
                    let pid = p.str_or("id", "");
                    if p.bool_or("isShared", false) || pid.starts_with("shared_") {
                        let mut sp = p;
                        sp.set("isShared", Json::Bool(true));
                        if let Some(ex) = g.cfg.shared_profiles.iter_mut().find(|x| x.str_or("id", "") == pid) {
                            *ex = sp;
                        } else {
                            g.cfg.shared_profiles.push(sp);
                        }
                        g.broadcast_shared_vault_to_players();
                    } else if let Some(ex) = g.cfg.custom_profiles.iter_mut().find(|x| x.str_or("id", "") == pid) {
                        *ex = p;
                    } else {
                        g.cfg.custom_profiles.push(p);
                    }
                    if cmd.bool_or("applyToGlobal", false) {
                        g.cfg.global_profile_id = pid.clone();
                    }
                    if let Some(sl) = cmd.get("applyToSlot").and_then(|v| v.as_usize()) {
                        if sl < DSU_MAX_SLOTS {
                            g.cfg.slot_configs[sl] = Json::obj(vec![
                                ("mode", Json::Str("override".into())),
                                ("profileId", Json::Str(pid.clone())),
                            ]);
                        }
                    }
                    g.cfg.save(&g.config_path);
                    for s in 0..DSU_MAX_SLOTS {
                        g.push_assign_to_player(s);
                        g.sync_slot_outputs(s, &app.dsu);
                    }
                    let full = g.build_full_state_json(&app.dsu);
                    g.broadcast_hosts(&full);
                }
            }
            "import_shared_profile" => {
                if let Some(prof) = cmd.get("profile").cloned() {
                    let author = prof.str_or("authorDevice", "Shared Code");
                    let saved = g.save_shared_profile(prof, &author, &app.dsu);
                    let sid = saved.str_or("id", "");
                    if cmd.bool_or("applyToGlobal", false) {
                        g.cfg.global_profile_id = sid.clone();
                        g.cfg.save(&g.config_path);
                    }
                    if let Some(sl) = cmd.get("applyToSlot").and_then(|v| v.as_usize()) {
                        if sl < DSU_MAX_SLOTS {
                            g.cfg.slot_configs[sl] = Json::obj(vec![
                                ("mode", Json::Str("override".into())),
                                ("profileId", Json::Str(sid.clone())),
                            ]);
                            g.cfg.save(&g.config_path);
                        }
                    }
                    for s in 0..DSU_MAX_SLOTS {
                        g.push_assign_to_player(s);
                        g.sync_slot_outputs(s, &app.dsu);
                    }
                    let full = g.build_full_state_json(&app.dsu);
                    g.broadcast_hosts(&full);
                }
            }
            "delete_profile" => {
                let pid = cmd.str_or("profileId", "");
                if !pid.is_empty() {
                    g.cfg.custom_profiles.retain(|p| p.str_or("id", "") != pid);
                    g.cfg.shared_profiles.retain(|p| p.str_or("id", "") != pid);
                    if g.cfg.global_profile_id == pid {
                        g.cfg.global_profile_id = "wii_remote".to_string();
                    }
                    let gid = g.cfg.global_profile_id.clone();
                    for s in 0..DSU_MAX_SLOTS {
                        if g.cfg.slot_configs[s].str_or("profileId", "") == pid {
                            g.cfg.slot_configs[s] = Json::obj(vec![
                                ("mode", Json::Str("global".into())),
                                ("profileId", Json::Str(gid.clone())),
                            ]);
                        }
                        g.push_assign_to_player(s);
                        g.sync_slot_outputs(s, &app.dsu);
                    }
                    g.cfg.save(&g.config_path);
                    g.broadcast_shared_vault_to_players();
                    let full = g.build_full_state_json(&app.dsu);
                    g.broadcast_hosts(&full);
                }
            }
            "reassign" => {
                if let (Some(from), Some(to)) = (cmd.get("from").and_then(|v| v.as_usize()), cmd.get("to").and_then(|v| v.as_usize())) {
                    if from < DSU_MAX_SLOTS && to < DSU_MAX_SLOTS && from != to {
                        if let Some(mut p_from) = g.players.remove(&from) {
                            if let Some(mut p_to) = g.players.remove(&to) {
                                p_to.slot = from;
                                g.players.insert(from, p_to);
                            }
                            p_from.slot = to;
                            g.players.insert(to, p_from);
                            g.push_assign_to_player(from);
                            g.push_assign_to_player(to);
                            g.sync_slot_outputs(from, &app.dsu);
                            g.sync_slot_outputs(to, &app.dsu);
                            let full = g.build_full_state_json(&app.dsu);
                            g.broadcast_hosts(&full);
                        }
                    }
                }
            }
            "mute" => {
                if let Some(slot) = cmd.get("slot").and_then(|v| v.as_usize()) {
                    if let Some(p) = g.players.get_mut(&slot) {
                        p.muted = cmd.bool_or("muted", false);
                        g.push_assign_to_player(slot);
                        g.sync_slot_outputs(slot, &app.dsu);
                        let full = g.build_full_state_json(&app.dsu);
                        g.broadcast_hosts(&full);
                    }
                }
            }
            "recenter" => {
                let sl = cmd.i64_or("slot", -1);
                for s in 0..DSU_MAX_SLOTS {
                    if sl < 0 || sl as usize == s {
                        if let Some(p) = g.players.get(&s) {
                            let _ = p.ws.send_text(r#"{"type":"recenter"}"#);
                        }
                    }
                }
            }
            "vibrate_test" => {
                if let Some(slot) = cmd.get("slot").and_then(|v| v.as_usize()) {
                    if let Some(p) = g.players.get(&slot) {
                        let _ = p.ws.send_text(r#"{"type":"rumble","motor":0,"intensity":220,"durationMs":220}"#);
                    }
                }
            }
            "kick" => {
                if let Some(slot) = cmd.get("slot").and_then(|v| v.as_usize()) {
                    if let Some(p) = g.players.remove(&slot) {
                        let _ = p.ws.send_text(r#"{"type":"kicked","message":"Koneksi diputus dari PC Host."}"#);
                        p.ws.close();
                        g.sync_slot_outputs(slot, &app.dsu);
                        let full = g.build_full_state_json(&app.dsu);
                        g.broadcast_hosts(&full);
                    }
                }
            }
            _ => {}
        }
    }

    sender.close();
    app.state.lock().unwrap().hosts.remove(&ws_id);
}

fn main() {
    let mut http_port: u16 = 8765;
    let mut https_port: u16 = 8766;
    let mut dsu_port: u16 = DSU_DEFAULT_PORT;
    let mut no_open = false;
    let mut no_https = false;
    let mut cfg_path = String::new();

    let args: Vec<String> = std::env::args().collect();
    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--port" if i + 1 < args.len() => { http_port = args[i + 1].parse().unwrap_or(8765); i += 1; }
            "--https-port" if i + 1 < args.len() => { https_port = args[i + 1].parse().unwrap_or(8766); i += 1; }
            "--dsu-port" if i + 1 < args.len() => { dsu_port = args[i + 1].parse().unwrap_or(DSU_DEFAULT_PORT); i += 1; }
            "--config" if i + 1 < args.len() => { cfg_path = args[i + 1].clone(); i += 1; }
            "--no-open" => no_open = true,
            "--no-https" => no_https = true,
            _ => {}
        }
        i += 1;
    }
    if cfg_path.is_empty() {
        cfg_path = default_config_path();
    }

    let listener = TcpListener::bind(("0.0.0.0", http_port)).expect("Failed to bind HTTP port");
    let bound_http = listener.local_addr().unwrap().port();
    let primary_ip = detect_primary_lan_ip();
    let cfg = PersistedConfig::load(&cfg_path);

    let mut tls_cfg_opt = None;
    let mut cert_der = Vec::new();
    let mut bound_https = 0u16;
    let mut https_listener_opt = None;

    if !no_https {
        match build_self_signed_tls(&primary_ip) {
            Ok(bundle) => match TcpListener::bind(("0.0.0.0", https_port)) {
                Ok(ln) => {
                    bound_https = ln.local_addr().unwrap().port();
                    cert_der = bundle.cert_der;
                    tls_cfg_opt = Some(bundle.config);
                    https_listener_opt = Some(ln);
                }
                Err(e) => eprintln!("[WARN] Failed to bind HTTPS port {https_port}: {e} (running HTTP only)"),
            },
            Err(e) => eprintln!("[WARN] Failed to initialize self-signed TLS: {e} (running HTTP only)"),
        }
    }
    let https_enabled = https_listener_opt.is_some();

    let rumble_holder: Arc<Mutex<Option<Arc<SharedApp>>>> = Arc::new(Mutex::new(None));
    let send_rumble = {
        let holder = Arc::clone(&rumble_holder);
        Arc::new(move |slot: usize, motor: u8, intensity: u8| {
            let Some(app) = holder.lock().unwrap().as_ref().cloned() else { return; };
            let g = app.state.lock().unwrap();
            let Some(p) = g.players.get(&slot) else { return; };
            if p.muted { return; }
            let (prof, _) = g.cfg.resolve_slot(slot);
            if !prof.bool_or("rumbleEnabled", true) { return; }
            let msg = Json::obj(vec![
                ("type", Json::Str("rumble".into())),
                ("motor", Json::Num(motor as f64)),
                ("intensity", Json::Num(intensity as f64)),
            ]).to_string_compact();
            let _ = p.ws.send_text(&msg);
        })
    };
    let dsu_rumble = Arc::clone(&send_rumble);
    let dsu = DsuServer::start(dsu_port, move |slot, motor, intensity| {
        dsu_rumble(slot, motor, intensity);
    }).expect("Failed to bind Cemuhook DSU UDP port");

    let pc_rumble = Arc::clone(&send_rumble);
    let pc = PcInputManager::new(Some(Arc::new(move |slot, large_motor, small_motor| {
        let intensity = large_motor.max(small_motor);
        pc_rumble(slot, 0, intensity);
    })));
    let pc_name = pc.status_json(0).str_or("backendName", "Rust");

    let app = Arc::new(SharedApp {
        state: Mutex::new(AppState {
            http_port: bound_http,
            https_port: bound_https,
            https_enabled,
            cert_der,
            primary_ip: primary_ip.clone(),
            config_path: cfg_path.clone(),
            cfg,
            next_ws_id: 0,
            players: HashMap::new(),
            hosts: HashMap::new(),
            vpads: HashMap::new(),
            pc,
        }),
        dsu,
    });
    *rumble_holder.lock().unwrap() = Some(Arc::clone(&app));

    // HTTPS / WSS Accept Thread (rustls self-signed TLS for Mobile Gyro & Motion!)
    if let (Some(https_ln), Some(tls_cfg)) = (https_listener_opt, tls_cfg_opt) {
        let app_tls = Arc::clone(&app);
        thread::spawn(move || {
            for stream in https_ln.incoming().flatten() {
                let cfg_c = Arc::clone(&tls_cfg);
                let app_c = Arc::clone(&app_tls);
                thread::spawn(move || {
                    if let Ok(tx) = Transport::from_tls(stream, cfg_c) {
                        handle_client(tx, app_c);
                    }
                });
            }
        });
    }

    // Periodic DSU & PC status heartbeat to PC Host Dashboard
    {
        let app_hb = Arc::clone(&app);
        thread::spawn(move || loop {
            thread::sleep(Duration::from_millis(1500));
            let g = app_hb.state.lock().unwrap();
            if !g.hosts.is_empty() {
                let msg = Json::obj(vec![
                    ("type", Json::Str("dsu_stats".into())),
                    ("dsuStats", app_hb.dsu.stats_json()),
                    ("pcStatus", g.pc.status_json(g.vpads.len())),
                ]);
                g.broadcast_hosts(&msg);
            }
        });
    }

    let host_url = format!("http://127.0.0.1:{bound_http}/host");
    println!("============================================================");
    println!("  DSU & WLAN Web Controller v{APP_VERSION} (Rust + Built-in HTTPS)");
    println!("============================================================");
    println!("  PC Host Dashboard : {host_url}");
    println!("  DSU UDP Server    : 127.0.0.1:{} (Dolphin / Cemu / Yuzu / Ryujinx)", app.dsu.port());
    println!("  PC Input Backend  : {pc_name}");
    println!("  vPad WS Bridge    : ws://127.0.0.1:{bound_http}/ws?role=vpad");
    println!("  Phone HTTP URL    : http://{primary_ip}:{bound_http}/");
    if https_enabled {
        println!("  Phone HTTPS URL   : https://{primary_ip}:{bound_https}/  (Full Gyro + Motion!)");
    }
    println!("  Config File       : {cfg_path}");
    println!("============================================================");

    if !no_open {
        let u = host_url.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(300));
            open_browser(&u);
        });
    }

    for stream in listener.incoming().flatten() {
        let app_c = Arc::clone(&app);
        thread::spawn(move || handle_client(Transport::from_plain(stream), app_c));
    }
}
