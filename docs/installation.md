# Install the device host

## Install a released host

The device host on public npm includes the Raspberry Pi and Arduino serial runtimes. Install Node.js 24 with Corepack on the computer that will run the host. In an empty directory, run these commands to pin the latest stable host version.

```sh
corepack enable
corepack yarn@4.12.0 init
yarn config set nodeLinker node-modules
yarn add --exact @gaia-framework/device-runtime-host
```

To reproduce a specific [platform release](https://github.com/gaia-framework/gaia-device-runtimes/releases), find `device-runtime-host` in its component table and append `@<host-version>` to the package name in the last command. The host and platform have separate version numbers.

Run `yarn gaia-device` to check the installation before connecting a board. With no command, it prints usage and the supported runtimes (`arduino`, `linux`, `pi`) and exits with a usage error.

Follow the [Pi quickstart](raspberry-pi-runtime-quickstart.md) or [Arduino USB quickstart](arduino-runtime.md) from this directory. Use `yarn gaia-device` in place of `node apps/device-runtime-host/dist/bin/gaia-device.js`. Keep the manifest and lockfile for reinstalls. Supply firmware, OS drivers and a reachable GAIA backend separately. If your application already registers these runtimes, use its launcher and run only one host per device credential.

## From a fresh clone

Use this path to build or develop the host from source.
On the computer that will run the host, install Git and Node.js 24 with Corepack.
Clone this repository using its **Code** URL and open a terminal in the repository root.

```sh
node --version
corepack enable
yarn --version
yarn install --immutable
yarn build
```

Check that Node reports v24 and Yarn reports 4.12.0. The lockfile resolves from public npm. The build produces `apps/device-runtime-host/dist/bin/gaia-device.js`. To inspect the launcher without contacting a backend, run:

```sh
node apps/device-runtime-host/dist/bin/gaia-device.js
```

With no command it prints usage and the supported runtimes (`arduino`, `linux`, `pi`), then exits with a usage error. Continue with the [Pi quickstart](raspberry-pi-runtime-quickstart.md) or the [Arduino USB quickstart](arduino-runtime.md). Run their commands from this same directory.

## Device credentials

In the GAIA web app, open **Connected Devices → Enroll Device**, choose the runtime and transport for your board, then select **Create Code**. Use the displayed one-time pairing code as `PAIRING_CODE` in the host quickstarts. For a board running its own Wi-Fi firmware, follow the [embedded provisioning steps](embedded-arduino-wifi.md) instead. Use the API base reachable **from the device**, not localhost on another computer. Follow the [Pi](raspberry-pi-runtime-quickstart.md) or [Arduino](arduino-runtime.md) guide to redeem the code and start. The default credential path is `~/.gaia/device-runtimes/<runtime>/<instance>.json`; the default instance is `default`. Use the same OS user, config directory and instance on subsequent starts. Keep credentials and delivery journals private.

To rotate a valid key use `node apps/device-runtime-host/dist/bin/gaia-device.js rotate --runtime pi --instance default` from the source root for that Pi instance; restart with its updated credential. Revocation is a backend operation. Do not delete credentials or reenroll just to restart or upgrade. To roll back, stop the host and restore the previous manifest, lockfile, installation and service settings for the same instance.

## Optional Pi user service

First run the intended configuration in the foreground, then stop it. The [systemd installer](../packaging/raspberry-pi/install-systemd.sh) writes, enables and **immediately starts** a user service. It targets the default instance unless you configure the unit otherwise. Before installation, prepare `~/.config/gaia/pi-runtime.env` readable only by the service user; set `GAIA_PI_HARDWARE=virtual` unless you have selected safe GPIO lines. A user service does not inherit your interactive shell configuration; ensure Node is on its PATH.

From a standalone deployment with the node-modules linker:

```sh
GAIA_DEVICE_HOST_BIN="$PWD/node_modules/.bin/gaia-device" \
GAIA_DEVICE_RUNTIME_WORKING_DIRECTORY="$PWD" \
bash node_modules/@gaia-framework/raspberry-pi-runtime/dist/installation/install-systemd.sh
systemctl --user status gaia-pi-runtime.service
```

After editing the environment file, use `systemctl --user restart gaia-pi-runtime.service`. Inspect logs with `journalctl --user -u gaia-pi-runtime.service`. Keep keys and pairing codes out of logs and service definitions.
