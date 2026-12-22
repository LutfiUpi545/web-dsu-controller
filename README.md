# DSU & WLAN Web Controller (Pure Rust, Zero Dependencies)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Engine: Pure Rust](https://img.shields.io/badge/Engine-Pure%20Rust%20(Zero%20Crates)-orange.svg)](bridge-rs/Cargo.toml)

Versi **web-based (zero-install di HP)** untuk **DSUController** ([breeze2/dsu-controller-guides](https://github.com/breeze2/dsu-controller-guides)) **sekaligus Controller Laptop/PC via WLAN (Non-DSU)** — ditulis ulang 100% dalam **Pure Rust tanpa satu pun dependency eksternal** (`[dependencies]` kosong), menghasilkan single executable super ringan (~400–600 KB) dengan seluruh aset web tertanam di dalamnya!

## Fitur Utama
- **Ultra-Ringan & Transparan (Pure Rust Zero-Dependency):** Seluruh server HTTP, WebSocket (RFC 6455), SVG QR Generator, JSON engine, Cemuhook DSU UDP (`26760`), dan PC WLAN Input (`Win32 SendInput` / Linux `/dev/uinput`) ditulis murni dengan Rust `std`. Tidak ada telemetry, tidak ada koneksi internet keluar, dan berlisensi **MIT** dengan build otomatis GitHub Actions + `SHA256SUMS.txt` (lihat [SECURITY.md](SECURITY.md)).
- **1 Setting di PC untuk Semua HP (Global Mode) + Mitigasi Error Per-Slot:** Pilih preset emulator/PC sekali di PC Host Dashboard (`/host`), semua HP yang scan QR otomatis masuk mode tersebut. Untuk error-mitigation atau setup campuran (misal P1 Nunchuk + P2 Wii Remote), tiap slot (`P1`–`P4`) bisa diubah ke **Profil Sendiri** langsung dari PC.
- **Controller Laptop / PC via WLAN (Tanpa Wajib Emulator DSU):**
  - **Windows (Zero-Install):** Native Win32 `SendInput` untuk **Keyboard PC** (`WASD`, `Arrow Keys`, `Platformer`) + **Mouse Aim** dari Gyro/Right Stick.
  - **Linux:** Native `/dev/uinput` hingga 4 virtual gamepad.
  - **Windows Full Analog Xbox 360 (XInput):** Companion opsional [`bridges/vigem_bridge.py`](bridges/vigem_bridge.py) melalui `/ws?role=vpad`.
- **Clean UI dengan Color Theory (60-30-10):** Palet *Nordic Slate & Calm Indigo* yang nyaman di mata + **1-Tap Light Matte / OLED Dark Matte Theme** langsung di HUD HP.
- **Layout Ergonomis 21:9 & Anti-Zoom Multi-Touch iOS Safari:** Menggunakan `100dvh` dan *Diagonal Dual-Control Grip* agar proporsional di HP ultra-wide 21:9, ditambah proteksi multi-layer terhadap pinch-zoom & double-tap zoom iOS Safari.
- **Custom Layout Editor + Advanced Gyro & Motion Tuner (`✎ Custom` di HP):**
  - Drag & drop layout editor (dengan preview rasio 21:9 / 16:9 / 9:21).
  - Advanced Gyro/Motion: monitor 6-axis live, Mode Motion (`Full`, `Gyro Aim`, `Tilt/Steering`, `Shake`, `Off`), Aktivasi (`Always`, `Hold-to-Aim`, `Toggle`), sensitivitas Pitch/Yaw/Roll, Deadzone, Smoothing, Swap Yaw ↔ Roll, dan Auto-Drift Calibration.
  - **Browser Cache (`localStorage`) + Kode Share `DSU1:...` + Laptop Shared Vault:** Tersimpan di cache browser HP masing-masing tanpa download file, bisa dibagikan via kode/link, atau dikirim ke **Laptop Shared Vault** untuk langsung di-apply ke device lain.

## Cara Pakai Cepat
1. Download **`DSUWebBridge.exe`** (Windows) atau **`DSUWebBridge-linux`** (Linux) dari tab **Releases** (atau build sendiri dari source di bawah).
2. Jalankan executable — browser PC otomatis membuka **PC Host Dashboard (`http://127.0.0.1:8765/host`)**.
3. Pilih mode (**Dolphin Wii**, **Cemu**, **Yuzu/Ryujinx**, atau **PC Gamepad Non-DSU**).
4. Scan QR Code dari HP di Wi-Fi/Hotspot yang sama → langsung main!

> **Tips Gyro/Motion di Android Chrome:** Tambahkan alamat LAN (`http://<IP-LAPTOP>:8765`) ke `chrome://flags/#unsafely-treat-insecure-origin-as-secure` sekali saja agar sensor gyroscope aktif penuh lewat HTTP lokal tanpa perlu sertifikat SSL.

## Build dari Source (Rust)
```bash
# Build release binary (otomatis meng-embed seluruh folder public/)
cargo build --release --manifest-path bridge-rs/Cargo.toml

# Salin ke dist/ dan jalankan E2E test
mkdir -p dist && cp bridge-rs/target/release/DSUWebBridge dist/DSUWebBridge-linux
node test/verify_e2e.js
```

## Lisensi
Dirilis di bawah [MIT License](LICENSE). Lihat [SECURITY.md](SECURITY.md) untuk rincian transparansi API OS dan verifikasi checksum SHA256.
