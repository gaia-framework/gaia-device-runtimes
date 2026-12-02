# Run an embedded Wi-Fi device

Unlike a [USB bridge](arduino-runtime.md), the board itself opens a session with the GAIA backend, polls for jobs, executes supported actions and reports results. The credential is compiled into the firmware. After provisioning, the board needs power and Wi-Fi, not a permanent USB connection or a Node process.

## Provision an UNO R4 WiFi

Use a compatible GAIA backend reachable from the board over HTTPS. Create an enrollment for the standalone UNO R4 WiFi device, not an Arduino serial enrollment. On the development computer, follow the [fresh-clone setup](installation.md#from-a-fresh-clone) through `yarn install --immutable`. The firmware CLI is included. From the repository root, generate the sketch in an unused directory:

```sh
yarn gaia-device-runtime init embedded --target uno-r4-wifi --name wifi-controller --out ./firmware/wifi-controller
```

Supply `GAIA_EMBEDDED_WIFI_ENROLLMENT_CODE`, `GAIA_EMBEDDED_WIFI_SSID` and `GAIA_EMBEDDED_WIFI_PASSWORD` through a private environment, not committed files or literal shell history. Set `GAIA_API_BASE` to the HTTPS API URL of the backend that issued the code.

```sh
yarn gaia-device-runtime provision embedded-wifi --target uno-r4-wifi \
  --project ./firmware/wifi-controller --backend "${GAIA_API_BASE:?set HTTPS API URL}"
```

Provisioning redeems the code and writes `gaia_config.h` into the chosen project. Protect that header **and the compiled image**: both contain the device key and Wi-Fi credentials. Do not share build outputs. In Arduino IDE select UNO R4 WiFi, install the board support and ArduinoJson 6.21.5, then compile and upload the generated sketch to the intended port. Upload replaces existing firmware.

The starter advertises `arduino_ping` and `led_set_state`. Confirm the board checks in and run ping before sending an LED command. A job waiting for check-in is not a completed action. If the board stays offline, check network association, backend reachability, TLS trust and the enrollment type; do not log the configuration header.

**ESP32:** the framework CLI also defines an `esp32` target. Check the selected board's LED pin and review the generated transport before use: the example sketch calls `setInsecure()`, so an HTTPS URL alone does not authenticate the server. Configure certificate verification before deploying device credentials. The UNO example is not a compatibility guarantee for every ESP32 board.
