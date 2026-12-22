# GAIA Device Runtimes

[![Device Runtimes CI on main](https://github.com/gaia-framework/gaia-device-runtimes/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/gaia-framework/gaia-device-runtimes/actions/workflows/ci.yml) [![SonarQube Cloud Quality Gate](https://sonarcloud.io/api/project_badges/measure?project=gaia-framework_gaia-device-runtimes&metric=alert_status)](https://sonarcloud.io/dashboard?id=gaia-framework_gaia-device-runtimes)

Run a Raspberry Pi or USB-connected Arduino as a device on a [GAIA Framework](https://github.com/gaia-framework/gaia-framework) backend. Choose the runtime by **which device should appear in the app**:

| Device in GAIA | What runs where | Start here |
| --- | --- | --- |
| Raspberry Pi | Node host on the Pi; GPIO, optional camera and USB peripherals | [Pi quickstart](docs/raspberry-pi-runtime-quickstart.md) |
| Arduino | Node host on a computer connected to the board by USB | [Arduino serial bridge](docs/arduino-runtime.md) |
| Pi with an Arduino component | One Pi runtime forwards supported actions to the board; no separate Arduino credential | [Arduino attached to a Pi](docs/pi-arduino-serial.md) |
| Independent Wi-Fi board | Firmware connects directly; no Node host on the board | [Embedded Wi-Fi](docs/embedded-arduino-wifi.md) |

## Install the device host

Version **1.0.0** of the host and both runtimes is available on public npm. To run a Pi or USB-connected Arduino, install the host on the computer connected to the device. It includes both runtime packages.

With Node.js 24 and Corepack, run these commands in an empty directory:

```sh
corepack enable
corepack yarn@4.12.0 init
yarn config set nodeLinker node-modules
yarn add --exact @gaia-framework/device-runtime-host@1.0.0
```

Run `yarn gaia-device` to see the supported runtimes. For enrollment and startup, follow the [installation guide](docs/installation.md#install-a-released-host). To work on the source, use the [fresh-clone instructions](docs/installation.md#from-a-fresh-clone).

**Standalone** means you can run the device-side launcher without an application checkout. You still need a compatible GAIA backend for enrollment and remote control. An application can instead register the same runtimes in its own launcher. Run only one process per credential.

See the [overall releases](https://github.com/gaia-framework/gaia-device-runtimes/releases/latest) for the shipped component versions and installation links.

## Packages

| Workspace | Use | Changes |
| --- | --- | --- |
| [device-runtime-host](apps/device-runtime-host/README.md) | Provides the `gaia-device` executable with `pi`, `arduino` and framework-provided `linux` runtime definitions. | [Host changelog](apps/device-runtime-host/CHANGELOG.md) |
| [raspberry-pi-runtime](packages/raspberry-pi-runtime/README.md) | Embeds the Pi adapter in a Node application. See [hardware capabilities](docs/compatibility.md) before choosing a sensor or actuator. | [Pi changelog](packages/raspberry-pi-runtime/CHANGELOG.md) |
| [arduino-serial-runtime](packages/arduino-serial-runtime/README.md) | Exposes capabilities advertised by compatible serial firmware. | [Arduino changelog](packages/arduino-serial-runtime/CHANGELOG.md) |

To run the developer tests, use Node.js 24 with Corepack and run these commands from the repository root. The test command builds the workspaces first.

```sh
corepack enable
yarn install --immutable
yarn test
```

For a custom launcher, see how the [host registers its runtimes](apps/device-runtime-host/src/runtimeRegistry.ts) and use the package guides above. See [test commands](test/README.md) and [packaging scripts](scripts/README.md) for contributor checks. The framework supplies enrollment, transport, device protocols and firmware templates; the consuming deployment supplies backend endpoints, policy and any media services.

For contributions, start with [Contributing](CONTRIBUTING.md). Maintainers use the [release guide](docs/releases.md) for npm and the [APT guide](docs/native-apt.md) for Debian packages. See [Security](SECURITY.md) for private reports and [LICENSE](LICENSE) for the MIT terms.
