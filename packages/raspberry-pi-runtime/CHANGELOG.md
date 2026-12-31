# @gaia-framework/raspberry-pi-runtime

## 1.0.3

### Patch Changes

- 5d05ad4: Keep Raspberry Pi device detection, GPIO input settings and camera error handling consistent while simplifying the hardware adapters. Keep the host CLI’s exit status and error messages intact while awaiting startup.

## 1.0.2

### Patch Changes

- 8a5c36d: Keep the order of advertised Raspberry Pi actions consistent across host locales, including actions from connected Arduino devices.

## 1.0.1

### Patch Changes

- 3f87545: Advertise the periodic temperature stream key in connected-device discovery.

## 1.0.0

### Major Changes

- Provide the Raspberry Pi runtime for GPIO, camera capture, WHIP streaming and optional Arduino coprocessors. Virtual hardware is available separately for testing.
