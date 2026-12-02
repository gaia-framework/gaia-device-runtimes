# Measure device latency

These optional benchmarks use real hardware. Stop the process that owns the serial port, GPIO line or camera before running one. They do not enroll a device or change a GPIO output. Snapshot measurements still capture real images; run only where capture is appropriate.

From the repository root, select the port or input line for your hardware:

```sh
yarn benchmark serial --port "${ARDUINO_PORT:?select serial port}" --samples 100
yarn benchmark gpio --chip "${GPIO_CHIP:?select chip}" --line "${MOTION_LINE:?select input offset}" --samples 100
yarn benchmark snapshot --samples 5
```

Serial measures a read-only `arduino_ping` round trip. GPIO measures a Python-helper input read, not motion-to-event delay. Snapshot uses `rpicam-still`, including the normal exposure settling period, and removes temporary images.

Results separate initialization from operation latency (median, p95 and maximum), with two warmups before sampling. CPU and sampled RSS describe the Node process, not the Python helper, camera or the whole system. Compare like board, OS, toolchain, sensor, settings and workload. Use application timestamps separately for backend delivery and viewer latency.
