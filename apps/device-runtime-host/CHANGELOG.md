# @gaia-framework/device-runtime-host

## 1.0.4

### Patch Changes

- 5d05ad4: Keep Raspberry Pi device detection, GPIO input settings and camera error handling consistent while simplifying the hardware adapters. Keep the host CLI’s exit status and error messages intact while awaiting startup.
- 56e839d: Use the Local Agent 1.6.0, Action Executor Core 1.3.0 and Device Runtime Core 1.3.4 packages from GAIA Framework 1.19.0 in the device host. Existing Pi and Arduino integrations keep their supported peer ranges.
- Updated dependencies [5d05ad4]
  - @gaia-framework/raspberry-pi-runtime@1.0.3

## 1.0.3

### Patch Changes

- Adopt the updated bundled device runtime dependencies.
- Updated dependencies [8a5c36d]
  - @gaia-framework/raspberry-pi-runtime@1.0.2

## 1.0.2

### Patch Changes

- Adopt the updated bundled device runtime dependencies.
- Updated dependencies [3f87545]
  - @gaia-framework/raspberry-pi-runtime@1.0.1

## 1.0.1

### Patch Changes

- aefc3bb: Update the device host to the action executor, device runtime and Local Agent versions shipped with GAIA Framework 1.1.0.

## 1.0.0

### Major Changes

- Enroll and start Pi, Arduino serial and Linux runtimes from the standalone `gaia-device` CLI.

### Patch Changes

- Updated dependencies
  - @gaia-framework/raspberry-pi-runtime@1.0.0
  - @gaia-framework/arduino-serial-runtime@1.0.0
