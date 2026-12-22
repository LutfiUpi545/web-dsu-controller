# Security & Transparency Policy

## Why You Can Trust This Binary
`DSUWebBridge` is **100% open-source (MIT Licensed)**, written in **Pure Rust with zero external crates** (`[dependencies]` is completely empty in `bridge-rs/Cargo.toml`), and built reproducibly on official **GitHub Actions** runners with published `SHA256SUMS.txt` checksums.

### Exact System Capabilities Used
1. **Local Network Listener (TCP `0.0.0.0:8765`)**: Serves the embedded web controller UI (`public/`) and WebSocket bridge strictly on your local Wi-Fi/LAN.
2. **Local Cemuhook DSU Server (UDP `0.0.0.0:26760`)**: Standard Cemuhook protocol for Dolphin, Cemu, Yuzu, Ryujinx, and Citra.
3. **Optional PC Input Injection (only when enabled by you on `/host`)**:
   - **Windows:** Standard Win32 `SendInput` (`user32.dll`) for keyboard/mouse-aim mode.
   - **Linux:** Standard `/dev/uinput` virtual gamepad device.
4. **Zero Internet Telemetry**: The binary never phones home, never collects analytics, and never accesses files outside its own `dsu-web-config.json`.

### About Windows SmartScreen / Antivirus False Positives
Unsigned open-source executables that use `SendInput` (to simulate keyboard/mouse presses from a gamepad) can occasionally trigger Windows Defender SmartScreen ("Windows protected your PC") simply because they do not carry a paid commercial EV Code Signing certificate.

To verify the binary is 100% authentic:
1. Download only from the official **GitHub Releases** page (built directly from this repository's source by GitHub Actions).
2. Verify the file hash against `SHA256SUMS.txt` (`certutil -hashfile DSUWebBridge.exe SHA256` on Windows or `sha256sum DSUWebBridge-linux` on Linux).
3. Or build it yourself in seconds with `cargo build --release --manifest-path bridge-rs/Cargo.toml`.

## Reporting a Vulnerability
If you find a security issue, please open a GitHub Security Advisory or issue in this repository.
