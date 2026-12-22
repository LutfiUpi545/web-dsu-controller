use crate::dsu::DSU_MAX_SLOTS;

pub fn generate_dolphin_ini(kind: &str, slot: usize, nunchuk_slot: usize) -> (String, String) {
    let s = if slot < DSU_MAX_SLOTS { slot } else { 0 };
    let ns = if nunchuk_slot < DSU_MAX_SLOTS { nunchuk_slot } else { 1 };

    match kind {
        "classic" => (
            format!("DSUWeb_Classic_P{}.ini", s + 1),
            format!(
"[Profile]
Device = DSUClient/{s}/
Tilt/Modifier/Range = 50.0
Extension = Classic
Classic/Buttons/A = Circle
Classic/Buttons/B = Cross
Classic/Buttons/X = Triangle
Classic/Buttons/Y = Square
Classic/Buttons/ZL = L2
Classic/Buttons/ZR = R2
Classic/Buttons/- = Share
Classic/Buttons/+ = Options
Classic/Buttons/Home = PS
Classic/Left Stick/Up = `Left Y+`
Classic/Left Stick/Down = `Left Y-`
Classic/Left Stick/Left = `Left X-`
Classic/Left Stick/Right = `Left X+`
Classic/Left Stick/Modifier/Range = 50.0
Classic/Right Stick/Up = `Right Y+`
Classic/Right Stick/Down = `Right Y-`
Classic/Right Stick/Left = `Right X-`
Classic/Right Stick/Right = `Right X+`
Classic/Right Stick/Modifier/Range = 50.0
Classic/Triggers/L = L1
Classic/Triggers/R = R1
Classic/Triggers/L-Analog = L3
Classic/Triggers/R-Analog = R3
Classic/D-Pad/Up = `Pad N`
Classic/D-Pad/Down = `Pad S`
Classic/D-Pad/Left = `Pad W`
Classic/D-Pad/Right = `Pad E`
Rumble/Motor = `Motor 0`
"
            ),
        ),
        "nunchuk_2phone" => (
            format!("DSUWeb_WiimoteP{}_NunchukP{}.ini", s + 1, ns + 1),
            format!(
"[Profile]
Device = DSUClient/{s}/
Buttons/A = Cross
Buttons/B = Square
Buttons/1 = Triangle
Buttons/2 = Circle
Buttons/- = Share
Buttons/+ = Options
Buttons/Home = PS
IR/Up = `Touch Y-`
IR/Down = `Touch Y+`
IR/Left = `Touch X-`
IR/Right = `Touch X+`
Shake/X = `Touch Button`
Shake/Y = `Touch Button`
Shake/Z = `Touch Button`
IMUAccelerometer/Up = `Accel Up`
IMUAccelerometer/Down = `Accel Down`
IMUAccelerometer/Left = `Accel Left`
IMUAccelerometer/Right = `Accel Right`
IMUAccelerometer/Forward = `Accel Forward`
IMUAccelerometer/Backward = `Accel Backward`
IMUGyroscope/Pitch Up = `Gyro Pitch Up`
IMUGyroscope/Pitch Down = `Gyro Pitch Down`
IMUGyroscope/Roll Left = `Gyro Roll Left`
IMUGyroscope/Roll Right = `Gyro Roll Right`
IMUGyroscope/Yaw Left = `Gyro Yaw Left`
IMUGyroscope/Yaw Right = `Gyro Yaw Right`
Extension = Nunchuk
Nunchuk/Buttons/C = `DSUClient/{ns}/:L1`
Nunchuk/Buttons/Z = `DSUClient/{ns}/:L2`
Nunchuk/Stick/Up = `DSUClient/{ns}/:Left Y+`
Nunchuk/Stick/Down = `DSUClient/{ns}/:Left Y-`
Nunchuk/Stick/Left = `DSUClient/{ns}/:Left X-`
Nunchuk/Stick/Right = `DSUClient/{ns}/:Left X+`
Nunchuk/Stick/Modifier/Range = 50.0
Nunchuk/IMUAccelerometer/Up = `DSUClient/{ns}/:Accel Up`
Nunchuk/IMUAccelerometer/Down = `DSUClient/{ns}/:Accel Down`
Nunchuk/IMUAccelerometer/Left = `DSUClient/{ns}/:Accel Left`
Nunchuk/IMUAccelerometer/Right = `DSUClient/{ns}/:Accel Right`
Nunchuk/IMUAccelerometer/Forward = `DSUClient/{ns}/:Accel Forward`
Nunchuk/IMUAccelerometer/Backward = `DSUClient/{ns}/:Accel Backward`
Rumble/Motor = `Motor 0`
D-Pad/Up = `Pad N`
D-Pad/Down = `Pad S`
D-Pad/Left = `Pad W`
D-Pad/Right = `Pad E`
"
            ),
        ),
        "combo_1phone" => (
            format!("DSUWeb_WiimoteCombo_P{}.ini", s + 1),
            format!(
"[Profile]
Device = DSUClient/{s}/
Buttons/A = Cross
Buttons/B = Square
Buttons/1 = Triangle
Buttons/2 = Circle
Buttons/- = Share
Buttons/+ = Options
Buttons/Home = PS
IR/Up = `Touch Y-`
IR/Down = `Touch Y+`
IR/Left = `Touch X-`
IR/Right = `Touch X+`
Shake/X = `Touch Button`
Shake/Y = `Touch Button`
Shake/Z = `Touch Button`
IMUAccelerometer/Up = `Accel Up`
IMUAccelerometer/Down = `Accel Down`
IMUAccelerometer/Left = `Accel Left`
IMUAccelerometer/Right = `Accel Right`
IMUAccelerometer/Forward = `Accel Forward`
IMUAccelerometer/Backward = `Accel Backward`
IMUGyroscope/Pitch Up = `Gyro Pitch Up`
IMUGyroscope/Pitch Down = `Gyro Pitch Down`
IMUGyroscope/Roll Left = `Gyro Roll Left`
IMUGyroscope/Roll Right = `Gyro Roll Right`
IMUGyroscope/Yaw Left = `Gyro Yaw Left`
IMUGyroscope/Yaw Right = `Gyro Yaw Right`
Extension = Nunchuk
Nunchuk/Buttons/C = L1
Nunchuk/Buttons/Z = L2
Nunchuk/Stick/Up = `Left Y+`
Nunchuk/Stick/Down = `Left Y-`
Nunchuk/Stick/Left = `Left X-`
Nunchuk/Stick/Right = `Left X+`
Nunchuk/Stick/Modifier/Range = 50.0
Rumble/Motor = `Motor 0`
D-Pad/Up = `Pad N`
D-Pad/Down = `Pad S`
D-Pad/Left = `Pad W`
D-Pad/Right = `Pad E`
"
            ),
        ),
        "sideways" => (
            format!("DSUWeb_Sideways_P{}.ini", s + 1),
            format!(
"[Profile]
Device = DSUClient/{s}/
Options/Sideways Wii Remote = True
Buttons/A = Cross
Buttons/B = Square
Buttons/1 = Triangle
Buttons/2 = Circle
Buttons/- = Share
Buttons/+ = Options
Buttons/Home = PS
Shake/X = `Touch Button`
Shake/Y = `Touch Button`
Shake/Z = `Touch Button`
IMUAccelerometer/Up = `Accel Up`
IMUAccelerometer/Down = `Accel Down`
IMUAccelerometer/Left = `Accel Left`
IMUAccelerometer/Right = `Accel Right`
IMUAccelerometer/Forward = `Accel Forward`
IMUAccelerometer/Backward = `Accel Backward`
IMUGyroscope/Pitch Up = `Gyro Pitch Up`
IMUGyroscope/Pitch Down = `Gyro Pitch Down`
IMUGyroscope/Roll Left = `Gyro Roll Left`
IMUGyroscope/Roll Right = `Gyro Roll Right`
IMUGyroscope/Yaw Left = `Gyro Yaw Left`
IMUGyroscope/Yaw Right = `Gyro Yaw Right`
Rumble/Motor = `Motor 0`
D-Pad/Up = `Pad N`
D-Pad/Down = `Pad S`
D-Pad/Left = `Pad W`
D-Pad/Right = `Pad E`
"
            ),
        ),
        _ => (
            format!("DSUWeb_Wiimote_P{}.ini", s + 1),
            format!(
"[Profile]
Device = DSUClient/{s}/
Buttons/A = Cross
Buttons/B = Square
Buttons/1 = Triangle
Buttons/2 = Circle
Buttons/- = Share
Buttons/+ = Options
Buttons/Home = PS
IR/Up = `Touch Y-`
IR/Down = `Touch Y+`
IR/Left = `Touch X-`
IR/Right = `Touch X+`
Shake/X = `Touch Button`
Shake/Y = `Touch Button`
Shake/Z = `Touch Button`
IMUAccelerometer/Up = `Accel Up`
IMUAccelerometer/Down = `Accel Down`
IMUAccelerometer/Left = `Accel Left`
IMUAccelerometer/Right = `Accel Right`
IMUAccelerometer/Forward = `Accel Forward`
IMUAccelerometer/Backward = `Accel Backward`
IMUGyroscope/Pitch Up = `Gyro Pitch Up`
IMUGyroscope/Pitch Down = `Gyro Pitch Down`
IMUGyroscope/Roll Left = `Gyro Roll Left`
IMUGyroscope/Roll Right = `Gyro Roll Right`
IMUGyroscope/Yaw Left = `Gyro Yaw Left`
IMUGyroscope/Yaw Right = `Gyro Yaw Right`
Rumble/Motor = `Motor 0`
D-Pad/Up = `Pad N`
D-Pad/Down = `Pad S`
D-Pad/Left = `Pad W`
D-Pad/Right = `Pad E`
"
            ),
        ),
    }
}
