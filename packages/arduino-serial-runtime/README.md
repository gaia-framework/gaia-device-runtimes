# Arduino serial runtime

Use this library to register a USB-connected Arduino as a separate GAIA device. The Node.js 24 host owns the serial port and the device credential. The board supplies a JSON-lines hello descriptor over USB, receives commands and returns correlated results. Only capabilities implemented by the sketch are usable.

```ts
import { arduinoSerialRuntime } from "@gaia-framework/arduino-serial-runtime";

export const runtimes = { arduino: arduinoSerialRuntime };
```

For programmatic startup use `startArduinoSerialRuntime` with `StartArduinoRuntimeOptions`. Supply the port for a real serial connection or inject a transport for tests. The package declares the framework runtimes and `serialport` as peers; the [standalone host](../../docs/installation.md) supplies the launcher and its dependencies.

See the [serial guide](../../docs/arduino-runtime.md) for firmware, port discovery, enrollment and handshake troubleshooting. For an Arduino that should appear as a component of a Pi instead, use the [Pi adapter](../../docs/pi-arduino-serial.md).
