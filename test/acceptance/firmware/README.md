# Build firmware projects

The [generator](../../support/generateFirmwareFixtures.ts) assembles projects from the framework CLI version pinned in the root manifest. The USB serial sketch comes from the CLI template. This directory supplies the custom Wi-Fi sketch and a firmware regression sketch with a simulated HTTP transport.

From the repository root:

```sh
yarn firmware:check
yarn firmware:generate
```

The generated projects live under `out/firmware`. Generation replaces the three project directories, including any local headers. Keep provisioned firmware, Wi-Fi credentials and device keys outside that tree.

To compile for the UNO R4 WiFi with Arduino CLI:

```sh
arduino-cli core update-index
arduino-cli core install arduino:renesas_uno@1.6.0
arduino-cli lib install ArduinoJson@6.21.5
arduino-cli compile --fqbn arduino:renesas_uno:unor4wifi out/firmware/workbench-uno
arduino-cli compile --fqbn arduino:renesas_uno:unor4wifi out/firmware/workbench-uno-serial
arduino-cli compile --fqbn arduino:renesas_uno:unor4wifi out/firmware/event-queue-recovery
```

Compilation does not upload firmware or exercise a physical device. For operator projects use the [serial](../../../docs/arduino-runtime.md) or [Wi-Fi](../../../docs/embedded-arduino-wifi.md) guide instead of provisioning the disposable build output.
