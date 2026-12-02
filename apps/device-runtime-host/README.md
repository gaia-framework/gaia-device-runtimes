# GAIA device runtime host

The host supplies the `gaia-device` executable and exports the `deviceRuntimes` registry. Use it on the device or USB host computer, not as a backend service. A consuming app with its own registry can use the runtime libraries directly.

| Runtime key | Definition |
| --- | --- |
| `pi` | Raspberry Pi GPIO and optional peripherals; WebSocket or MQTT. |
| `arduino` | USB serial device accessed through a host WebSocket connection. |
| `linux` | Linux runtime from `@gaia-framework/local-agent/linux-runtime`; configure its policy separately. |

Follow [installation](../../docs/installation.md) for source and planned 1.0.0 launch paths. Enroll once, then start with the same runtime, instance and OS user. The CLI delegates optional commands to each runtime: neither Pi nor Arduino defines a `validate` handler. Check their connection and advertised capabilities after startup.

For an app-specific launcher see the [registry](src/runtimeRegistry.ts) and [CLI entry point](src/bin/gaia-device.ts). The entry point loads dotenv outside production; supply deployment settings explicitly in production.
