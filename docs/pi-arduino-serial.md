# Attach an Arduino to a Pi

Choose this arrangement when **only the Pi should appear as an enrolled device**. The Pi owns the USB port, tracks the board as a component, and forwards supported commands. No Arduino device key or second host process is needed.

1. [Build and enroll the Pi host](raspberry-pi-runtime-quickstart.md), then stop it before enabling the component. Load the [UNO R4 serial sketch](arduino-runtime.md#prepare-the-board) on the board. Do not provision the Wi-Fi sketch for this mode.
2. Connect the board to the Pi with a USB data cable. Use `arduino-cli board list` or inspect `/dev/serial/by-id/` to identify the actual port. Check the Pi user's serial access and close other port owners.
3. Start the Pi with the component enabled. The example deliberately simulates **Pi GPIO** while using the **real USB port**; no GPIO wiring is needed and the Arduino can still execute physical actions.

```sh
GAIA_PI_HARDWARE=virtual \
GAIA_PI_ARDUINO_ENABLED=true \
GAIA_PI_ARDUINO_SERIAL_PORT="${ARDUINO_PORT:?select the USB board port}" \
node apps/device-runtime-host/dist/bin/gaia-device.js start --runtime pi
```

For physical Pi GPIO as well, use the [real-mode setup](raspberry-pi-runtime-quickstart.md) and keep the two Arduino settings above. The default serial baud rate is 115200 (`GAIA_PI_ARDUINO_SERIAL_BAUD`). An enabled component requires an explicit port.

After the firmware handshake, look on the **Pi** for `arduino_ping` and, if supported, `arduino_led_set_state`. The latter maps to the sketch's `led_set_state` action with a boolean `on` input. It controls the Arduino LED, not the Pi's GPIO light output.

The component is optional by default: a missing board can be offline while the Pi remains online. Health checks and reconnect attempts default to 5000 ms (`GAIA_PI_ARDUINO_HEALTH_INTERVAL_MS`, `GAIA_PI_ARDUINO_RECONNECT_INTERVAL_MS`); reconnect is enabled by default. `GAIA_PI_ARDUINO_REQUIRED=true` makes a successful initial connection mandatory. If descriptors from a previous handshake remain visible, check current availability rather than assuming the board is still connected.
