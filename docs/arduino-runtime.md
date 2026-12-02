# Connect an Arduino by USB

Use the `arduino` runtime when the board should have its own GAIA device ID. The host computer runs Node, connects to the backend over WebSocket and owns the board's USB serial port. The board runs compatible firmware; it does not store the host's GAIA credential. For one Pi device with an Arduino component instead, see [Arduino attached to a Pi](pi-arduino-serial.md).

## Prepare the board

Use a USB data cable. On the computer connected to the board, [install and build from source](installation.md#from-a-fresh-clone). The repository includes the firmware CLI as a development dependency. From its root, generate a new sketch in an unused directory:

```sh
yarn gaia-device-runtime init embedded --target uno-r4-serial --name serial-controller --out ./firmware/serial-controller
```

Open the generated sketch in Arduino IDE. Select **UNO R4 WiFi**, install the board core and ArduinoJson 6.21.5, and select the actual port. Uploading replaces the current sketch; keep its source and configuration first. Close Serial Monitor after upload. The starter exposes `arduino_ping` and `led_set_state` for the built-in LED without external wiring.

## Connect the host

Choose the Arduino serial runtime in the app and create an enrollment. Set `GAIA_API_BASE` to the issuing backend’s API base (for example `https://gaia.example.org/api/v1`) and `PAIRING_CODE` to its one-time code. In the same terminal, set `GAIA_ARDUINO_SERIAL_PORT` to the port reported by Arduino IDE or `arduino-cli board list`. Use `$env:GAIA_ARDUINO_SERIAL_PORT` in PowerShell or `export GAIA_ARDUINO_SERIAL_PORT` in a POSIX shell. Ports such as `COM4` or `/dev/ttyACM0` are examples, not defaults.

```sh
node apps/device-runtime-host/dist/bin/gaia-device.js enroll --runtime arduino --backend "${GAIA_API_BASE:?set API URL}" --code "${PAIRING_CODE:?set pairing code}"
node apps/device-runtime-host/dist/bin/gaia-device.js start --runtime arduino
```

These examples use POSIX variable syntax. In PowerShell pass `$env:GAIA_API_BASE` and `$env:PAIRING_CODE` instead. Use the read-only `arduino_ping` action first. To operate the built-in LED, send `led_set_state` with `{"on":true}`, then `{"on":false}`.

## Serial interface

Compatible firmware answers a newline-delimited JSON `{"type":"hello"}` with its device and action descriptors. The host sends commands with an ID, action and payload; firmware returns the same ID and success or error. Events depend on the firmware descriptors and what the sketch actually emits.

The default baud rate is 115200 (`GAIA_ARDUINO_SERIAL_BAUD`); connect and command deadlines default to 5000 ms (`GAIA_ARDUINO_SERIAL_CONNECT_TIMEOUT_MS` and `GAIA_ARDUINO_SERIAL_COMMAND_TIMEOUT_MS`). For hello timeouts check firmware role, baud rate and cable. For busy or inaccessible ports, close the monitor or other runtime and check the host user's serial permissions.
