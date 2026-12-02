# Hardware capabilities

Start with the [Pi quickstart](raspberry-pi-runtime-quickstart.md) for GPIO or the [Arduino USB quickstart](arduino-runtime.md) for serial firmware. The host runs on Node.js 24. A registered action name describes an interface, not proof that a physical driver is present. Check the device's **current action availability** and its component status before dispatch.

| Pi capability | Built-in real adapter | Explicit virtual mode |
| --- | --- | --- |
| Light on/off | One digital output shared by all zone labels; initialized low and driven low on normal disposal. | Simulated per-zone state. |
| Motion | Digital input only when a motion line is configured; otherwise `motion_sensor_unconfigured`. | Synthetic input. |
| Temperature | No temperature driver (`temperature_driver_unconfigured`); no reading event. | Synthetic reading. |
| Servo | No servo driver (`servo_driver_unconfigured`). | Simulated angle. |
| Brightness | No PWM driver (`brightness_driver_unconfigured`). | Simulated brightness. |
| Still image | Opt-in camera and working `rpicam-still`. | Synthetic image when camera is enabled. |
| Live video | Separate opt-in publisher, working H.264 encoder and matching native WHIP stack. | A synthetic still does not provide a physical video publisher. |

The real adapter rejects unsupported operations. Unavailable motion and temperature sources do not emit simulated events as a fallback. Applications can supply their own [Pi hardware adapter](../packages/raspberry-pi-runtime/README.md).

**Native media:** Raspberry Pi OS ARM64 Bookworm uses GStreamer 1.22 and the `whipsink` compatibility plugin; ARM64 Trixie uses GStreamer 1.26 and `whipclientsink`. Match the package to the OS, not the Pi model. No WHIP plugin is needed for GPIO, USB serial or stills alone. See [live video](pi-realtime-media-quickstart.md).

**Arduino:** The supplied serial firmware target is UNO R4 WiFi. A USB connection alone does not make arbitrary sketches compatible: the host requires a JSON-lines handshake, supported descriptors and correlated command results. The Wi-Fi target is a different sketch and transport. See [Arduino serial](arduino-runtime.md) and [embedded Wi-Fi](embedded-arduino-wifi.md).
