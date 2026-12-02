# Raspberry Pi runtime

Use this library in a Node.js 24 device application that owns its launcher. For a dedicated device without an app checkout, use the [standalone host](../../docs/installation.md).

```ts
import { raspberryPiRuntime } from "@gaia-framework/raspberry-pi-runtime";

export const runtimes = { pi: raspberryPiRuntime };
```

Register that map with the framework device runtime CLI. For programmatic startup use `startPiRuntime` (also exported as `startRaspberryPiRuntime`) with `StartPiRuntimeOptions`. An application can inject a `PiHardware` implementation; use its optional `getActionAvailability()` to explain missing drivers, and reject unsupported actions in the driver itself. Import virtual test adapters from `@gaia-framework/raspberry-pi-runtime/testing`.

The default physical adapter supports one on/off output and an optional motion input. Temperature, servo positioning and PWM dimming require another driver. Camera capture, live video and USB Arduino support are opt-in. The package build copies its Python helpers and Pi installation scripts into `dist`; ship them beside the compiled implementation.

See [Pi setup](../../docs/raspberry-pi-runtime-quickstart.md) and [capabilities](../../docs/compatibility.md) for real-mode defaults, camera dependencies and simulated behavior.
