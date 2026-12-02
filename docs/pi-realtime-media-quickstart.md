# Stream video from a Pi

The Pi publishes H.264 video over WHIP when the backend grants a publisher lease. The device host does not provide a LiveKit server, viewer, recorder or storage. Configure those in the consuming deployment; use an authorized viewer and keep stream URLs, tokens and signing keys private.

## Prepare the Pi

1. Follow the [physical Pi quickstart](raspberry-pi-runtime-quickstart.md), including the safe GPIO output selection. A motion sensor and light are not required.
2. With the camera free, run `rpicam-hello --list-cameras` and `rpicam-vid --version`. Live video needs Python 3 GObject bindings, GStreamer and the matching WHIP element, in addition to a working encoder.
3. Select the native dependency for your installed ARM64 OS. On Bookworm (GStreamer 1.22), inspect `gst-inspect-1.0 whipsink`; on Trixie (1.26), inspect `gst-inspect-1.0 whipclientsink`. Use the [native package guide](native-apt.md) when the matching package is available. Do not install the other OS family's plugin to satisfy a missing-element error.
4. With the same credential and verified GPIO settings, stop the old foreground process and start once:

```sh
GAIA_PI_HARDWARE=real \
GAIA_PI_GPIO_CHIP="${GAIA_PI_GPIO_CHIP:?select chip}" \
GAIA_PI_LIGHT_PIN="${GAIA_PI_LIGHT_PIN:?select safe output}" \
GAIA_PI_CAMERA_ENABLED=true GAIA_PI_REALTIME_MEDIA_ENABLED=true \
node apps/device-runtime-host/dist/bin/gaia-device.js start --runtime pi
```

Use the enrolled instance if it is not `default`. Startup briefly opens the camera to probe the encoder. A ready `pi-camera` source advertises `720p15`; `720p30`, `1080p30` and `480p58` appear only when their individual probes succeed. A failed baseline probe leaves the publisher component degraded and no startable source. Check `realtime_media_dependency_missing` for helper/plugin problems or `realtime_media_camera_unavailable` for camera/encoder problems.

For offline installation from verified release assets, the packaged `dist/installation/install-whip.sh` accepts two paths: the matching ARM64 `.deb` and its trusted `SHA256SUMS`. The [installer](../packaging/raspberry-pi/install-whip.sh) checks OS, GStreamer family, package metadata and checksum before invoking apt, then inspects the installed element. A checksum from an untrusted source is not authentication.

## View and stop

Select the Pi's live source and an advertised profile in the app. Start the session and approve access when prompted. Check for **moving frames**: a successful control connection alone does not establish a usable media route. Stop the stream and release the camera before invoking `camera_capture_image`. For recording, configure Egress and storage on the backend; device publication alone does not save a recording.

## Troubleshoot a connected stream with no video

Check that the Pi can reach the configured WHIP endpoint and that Ingress shows a publisher. If the publisher is present, inspect the viewer's selected ICE candidate pair and whether frames are arriving. On Docker Desktop a viewer on the host and a Pi on the LAN take different network paths. Use the port mappings and networking mode documented for your backend's deployment profile.

For the Framework mixed direct-UDP profile with a WebView2 viewer on the Windows host, keep LiveKit Server on the Docker bridge and Ingress on the host network. Use an address reachable from the Pi. Recreate services after changing network mappings and check moving video over the intended transport.
