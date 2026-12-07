# Start a Raspberry Pi runtime

Use `pi` for hardware actions; `linux` is a separate runtime with its own enrollment and policy. [Build the host from a fresh clone](installation.md#from-a-fresh-clone) on the computer running the runtime. Use a POSIX shell in the repository root for the commands below. You can try virtual GPIO on a development computer before installing on a Pi.

## Connect without touching GPIO

Create a Raspberry Pi enrollment in the consuming app. For a first start, choose the default WebSocket transport and a fresh instance. In a clean shell without device overrides, set `GAIA_API_BASE` to the backend API URL (for example, `https://gaia.example.org/api/v1`) and supply the one-time code as `PAIRING_CODE`.

```sh
node apps/device-runtime-host/dist/bin/gaia-device.js enroll --runtime pi --code "${PAIRING_CODE:?set pairing code}" --backend "${GAIA_API_BASE:?set API URL}"
GAIA_PI_HARDWARE=virtual node apps/device-runtime-host/dist/bin/gaia-device.js start --runtime pi
```

In the app, open the enrolled device and inspect its actions. Light and sensor results in virtual mode are simulated. Stop the foreground process with Ctrl+C. On restart use `start`, not `enroll`. For MQTT, use the [MQTT setup](pi-mqtt-quickstart.md).

## Switch to physical hardware

Power down before wiring. The built-in real adapter **always claims one digital output** and sets it low at startup. An LED is optional, but leaving `GAIA_PI_LIGHT_PIN` unset does **not** disable this output: it defaults to **offset 17 on gpiochip0**. Do not use real or auto mode until you have identified an unused output that is safe both low and high. This applies even if you only want a camera. A motion input is optional and unset by default.

Install the OS GPIO utilities and Python 3 gpiod bindings. Check `gpiodetect` and `gpioinfo` against the board pinout; offsets on a gpiochip are not physical header pin numbers. Verify the runtime user can access the chip and no other process owns the selected line. Set `GPIO_CHIP` and `LIGHT_LINE` in your shell to the verified values:

```sh
export GAIA_PI_GPIO_CHIP="${GPIO_CHIP:?select the GPIO chip}"
export GAIA_PI_LIGHT_PIN="${LIGHT_LINE:?select a safe output offset}"
GAIA_PI_HARDWARE=real node apps/device-runtime-host/dist/bin/gaia-device.js start --runtime pi
```

The default mode is `auto`, which may select real GPIO on ARM Linux. Explicit `virtual` avoids probing physical GPIO. A GPIO startup error is not evidence of a backend failure: check the chip, Python bindings, permissions and conflicting line owners first.

Add peripherals one at a time: [motion and light](pi-motion-light.md), [still images](pi-camera.md), [live video](pi-realtime-media-quickstart.md), or [USB Arduino](pi-arduino-serial.md). See [hardware capabilities](compatibility.md) for actions that require a custom driver.

## Verify a motion-triggered workflow locally

Start a disposable GAIA backend on loopback with native workflows, connected-device events and the connected-device tool enabled. Build this workspace with Yarn. Set `GAIA_WORKFLOW_PI_API` to the backend’s API v1 URL and supply the disposable owner’s access token through `GAIA_WORKFLOW_PI_TEST_TOKEN`. A web session can instead provide `GAIA_WORKFLOW_PI_TEST_COOKIE` and `GAIA_WORKFLOW_PI_TEST_CSRF` and set `GAIA_ACCEPTANCE_ORIGIN` to the frontend origin when it differs from the API origin. Keep these values out of logs and source control.

Run `node test/acceptance/raspberry-pi/piWorkflowVirtual.acceptance.mts` with Node 24. The test enrolls a new Pi runtime, waits for event and action discovery, publishes a native workflow, and sends a motion event through the runtime’s event queue. It approves the exact action through GAIA, checks the WebSocket command receipt and verifies one light operation. The sensor and light driver use virtual GPIO. The test retires its binding and revokes its device on exit.
