# Motion input and local light control

Start with [Pi GPIO setup](raspberry-pi-runtime-quickstart.md). A PIR input and light are optional. With power disconnected, wire a compatible 3.3 V logic output to an unused input offset on the selected chip and connect a common ground. Follow the module's supply requirements; never apply 5 V to Pi GPIO. Use a current-limiting resistor for an LED; do not drive a motor or high-current load directly.

Set `GAIA_PI_MOTION_PIN` to the input offset, distinct from the light output. Leave it unset without a sensor. There is no required pin pair. The runtime polls at 500 ms by default (`GAIA_PI_MOTION_POLL_INTERVAL_MS`). It establishes an initial state, then emits `sensor.motion.detected` and `sensor.motion.cleared` on transitions; `sensor_read_motion` reads the current level. Allow the sensor to warm up.

**Backend rules:** leave `GAIA_PI_MOTION_LIGHT_ENABLED` unset or false to report motion without toggling the light locally. The backend can decide what to do with those events.

**Local control:** after selecting safe lines, the following starts the optional local automation. It can react while the running runtime is disconnected. Motion turns the configured output on; when motion clears the example waits five seconds before turning it off. New motion cancels a pending off timer.

```sh
GAIA_PI_HARDWARE=real \
GAIA_PI_GPIO_CHIP="${GPIO_CHIP:?select chip}" \
GAIA_PI_LIGHT_PIN="${LIGHT_LINE:?select output offset}" \
GAIA_PI_MOTION_PIN="${MOTION_LINE:?select input offset}" \
GAIA_PI_MOTION_LIGHT_ENABLED=true \
GAIA_PI_MOTION_LIGHT_OFF_DELAY_MS=5000 \
node apps/device-runtime-host/dist/bin/gaia-device.js start --runtime pi
```

The default off delay is zero. `GAIA_PI_MOTION_LIGHT_ZONE` is a logical label, not a second physical output. Avoid assigning both a backend rule and the local automation to drive the same output.
