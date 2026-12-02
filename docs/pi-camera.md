# Capture still images on a Pi

A supported camera, the Pi camera stack and `rpicam-still` are needed for real snapshots. Neither a PIR sensor nor the WHIP streaming plugin is required. With the runtime stopped, use `rpicam-hello --list-cameras` to confirm the OS sees the camera. Close other camera processes.

Complete the [real GPIO setup](raspberry-pi-runtime-quickstart.md) first, including exporting a safe chip and output even for a camera-only installation. In that same shell:

```sh
GAIA_PI_GPIO_CHIP="${GAIA_PI_GPIO_CHIP:?select chip}" \
GAIA_PI_LIGHT_PIN="${GAIA_PI_LIGHT_PIN:?select safe output}" \
GAIA_PI_HARDWARE=real GAIA_PI_CAMERA_ENABLED=true node apps/device-runtime-host/dist/bin/gaia-device.js start --runtime pi
```

Invoke `camera_capture_image` on the device. The default is 1280 by 720 with a 1000 ms capture timeout setting. Optional parameters are `width` (320 to 4056), `height` (240 to 3040), `timeoutMs` and `reason`. Input bounds do not guarantee native sensor resolution. With an artifact publisher in the action context the runtime publishes the JPEG and returns its media ID; without one it returns capture metadata. Do not start a still capture while the live publisher owns the camera.

**Motion-triggered snapshots** require a configured [motion input](pi-motion-light.md) and `GAIA_PI_MOTION_CAMERA_ENABLED=true`, in addition to enabling the camera. The default cooldown is 10 seconds (`GAIA_PI_MOTION_CAMERA_COOLDOWN_MS`). Adjust automatic capture size with `GAIA_PI_CAMERA_WIDTH` and `GAIA_PI_CAMERA_HEIGHT`. Motion capture queues a `sensor.camera.snapshot` event first; with `GAIA_PI_CAMERA_UPLOAD_ENABLED=true`, it waits for acknowledgment and then publishes the image linked to that event. This flag controls automatic motion uploads, **not** whether a manual capture publishes an artifact.

An event is not proof the image arrived. Check the linked media, device connection and backend artifact limits. Capture or upload failures in the motion path emit `sensor.camera.error`. Keep the camera disabled unless capture is intended.
