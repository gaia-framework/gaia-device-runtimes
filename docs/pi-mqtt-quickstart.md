# Connect a Pi over MQTT

The Pi supports both `local_agent_websocket` (default) and `mqtt`. MQTT requires a GAIA deployment configured to provision device identities on its broker. Enrollment still goes to the HTTPS backend API; the Pi must also reach the broker independently. An HTTPS reverse proxy does not automatically forward native MQTT.

[Build the host](installation.md#from-a-fresh-clone) and run the commands below from the repository root. Create a Raspberry Pi enrollment for MQTT in the app. When keeping a WebSocket enrollment, use a new device enrollment and a distinct local instance, as below. Supply the backend API base URL and one-time code privately.

```sh
node apps/device-runtime-host/dist/bin/gaia-device.js enroll --runtime pi --instance pi-mqtt --transport mqtt \
  --code "${PAIRING_CODE:?set pairing code}" --backend "${GAIA_API_BASE:?set API URL}"
GAIA_PI_HARDWARE=virtual node apps/device-runtime-host/dist/bin/gaia-device.js start --runtime pi --instance pi-mqtt --transport mqtt
```

Check that the device comes online with the expected ID. This example uses synthetic GPIO, not real readings. To use physical hardware, stop it, follow [Pi GPIO setup](raspberry-pi-runtime-quickstart.md), and retain `--instance pi-mqtt --transport mqtt` on start. Do not use two hosts with the same credential or let two instances own the same GPIO lines.

If enrollment succeeds but startup fails, check the advertised broker hostname, port, certificate name, trust chain and routing **from the Pi**. Preserve the issued credential (including broker-specific settings); do not disable TLS verification or copy broker administrator credentials to the device.

## Disconnected operation

The physical runtime stores per-instance event and artifact state beside its credential and uses a command journal for MQTT. Preserve these directories across restarts. Motion transitions are durable events with a two-minute maximum age; available temperature readings are latest-state updates, not a replay of every sample. Expired events should not be treated as current input. A missing temperature driver publishes no readings. The optional [local light automation](pi-motion-light.md) acts on local input without waiting for delivery.

[Still images](pi-camera.md) use the artifact channel, not video streaming. The notification that a snapshot was taken and the completed image transfer are separate. Check the linked media before assuming delivery completed.
