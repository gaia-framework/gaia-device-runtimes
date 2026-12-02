export const npmPackages = {
  "raspberry-pi-runtime": { manifest: "packages/raspberry-pi-runtime/package.json", archive: "raspberry-pi-runtime.tgz" },
  "arduino-serial-runtime": { manifest: "packages/arduino-serial-runtime/package.json", archive: "arduino-serial-runtime.tgz" },
  "device-runtime-host": { manifest: "apps/device-runtime-host/package.json", archive: "device-runtime-host.tgz" },
} as const;
