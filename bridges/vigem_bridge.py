#!/usr/bin/env python3
"""
Optional Companion Bridge: Virtual Xbox 360 (XInput) Controller for Windows via ViGEmBus.
Connects to DSUWebBridge WebSocket (/ws?role=vpad) and exposes up to 4 real Xbox 360
controllers to ANY PC game (Steam, Elden Ring, Forza, FIFA, PCSX2, PPSSPP, RetroArch, etc.)!

Install:
    pip install vgamepad websockets
    (Also requires ViGEmBus driver installed on Windows.)

Run:
    python bridges/vigem_bridge.py --host 127.0.0.1 --port 8765
"""

import argparse
import asyncio
import json
import sys

try:
    import websockets
except ImportError:
    print("Missing dependency: pip install websockets", file=sys.stderr)
    sys.exit(1)

try:
    import vgamepad as vg
except ImportError:
    print("Missing dependency: pip install vgamepad (and ViGEmBus driver on Windows)", file=sys.stderr)
    sys.exit(1)


BTN_MAP = {
    "dpadUp": vg.XUSB_BUTTON.XUSB_GAMEPAD_DPAD_UP,
    "dpadDown": vg.XUSB_BUTTON.XUSB_GAMEPAD_DPAD_DOWN,
    "dpadLeft": vg.XUSB_BUTTON.XUSB_GAMEPAD_DPAD_LEFT,
    "dpadRight": vg.XUSB_BUTTON.XUSB_GAMEPAD_RIGHT,
    "options": vg.XUSB_BUTTON.XUSB_GAMEPAD_START,
    "share": vg.XUSB_BUTTON.XUSB_GAMEPAD_BACK,
    "l3": vg.XUSB_BUTTON.XUSB_GAMEPAD_LEFT_THUMB,
    "r3": vg.XUSB_BUTTON.XUSB_GAMEPAD_RIGHT_THUMB,
    "l1": vg.XUSB_BUTTON.XUSB_GAMEPAD_LEFT_SHOULDER,
    "r1": vg.XUSB_BUTTON.XUSB_GAMEPAD_RIGHT_SHOULDER,
    "home": vg.XUSB_BUTTON.XUSB_GAMEPAD_GUIDE,
    "cross": vg.XUSB_BUTTON.XUSB_GAMEPAD_A,
    "circle": vg.XUSB_BUTTON.XUSB_GAMEPAD_B,
    "square": vg.XUSB_BUTTON.XUSB_GAMEPAD_X,
    "triangle": vg.XUSB_BUTTON.XUSB_GAMEPAD_Y,
}


async def run(host: str, port: int):
    url = f"ws://{host}:{port}/ws?role=vpad"
    pads = {}

    def get_pad(slot: int):
        if slot not in pads:
            pads[slot] = vg.VX360Gamepad()
            print(f"[+] Created Virtual Xbox 360 Controller for P{slot + 1}")
        return pads[slot]

    def drop_pad(slot: int):
        pad = pads.pop(slot, None)
        if pad is not None:
            del pad
            print(f"[-] Removed Virtual Xbox 360 Controller for P{slot + 1}")

    while True:
        try:
            print(f"Connecting to {url} ...")
            async with websockets.connect(url) as ws:
                print("Connected! Phones are now virtual XInput Xbox 360 controllers.")
                async for raw in ws:
                    msg = json.loads(raw)
                    if msg.get("type") != "vpad":
                        continue
                    slot = int(msg.get("slot", 0))
                    st = msg.get("state", {})
                    if not st.get("connected", False):
                        drop_pad(slot)
                        continue
                    pad = get_pad(slot)
                    for key, btn in BTN_MAP.items():
                        if st.get(key):
                            pad.press_button(button=btn)
                        else:
                            pad.release_button(button=btn)
                    pad.left_joystick_float(
                        x_value_float=max(-1.0, min(1.0, float(st.get("lx", 0.0)))),
                        y_value_float=max(-1.0, min(1.0, float(st.get("ly", 0.0)))),
                    )
                    pad.right_joystick_float(
                        x_value_float=max(-1.0, min(1.0, float(st.get("rx", 0.0)))),
                        y_value_float=max(-1.0, min(1.0, float(st.get("ry", 0.0)))),
                    )
                    l2 = float(st.get("l2Analog", 1.0 if st.get("l2") else 0.0))
                    r2 = float(st.get("r2Analog", 1.0 if st.get("r2") else 0.0))
                    pad.left_trigger_float(value_float=max(0.0, min(1.0, l2)))
                    pad.right_trigger_float(value_float=max(0.0, min(1.0, r2)))
                    pad.update()
        except Exception as exc:
            print(f"Disconnected ({exc}), retrying in 2s...")
            await asyncio.sleep(2)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8765)
    args = p.parse_args()
    asyncio.run(run(args.host, args.port))
