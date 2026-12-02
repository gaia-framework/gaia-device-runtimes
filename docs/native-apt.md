# Native Pi packages through apt

The GAIA apt repository distributes the ARM64 GStreamer WHIP plugins. It does
not install the GAIA host, enroll a device, or grant access to the npm SDKs.
Install the host and runtime separately using the [host installation guide](installation.md).

| Raspberry Pi OS / Debian | GStreamer | Package | Plugin |
| --- | --- | --- | --- |
| Bookworm, arm64 | 1.22.x | `gaia-gstreamer-webrtchttp-compat` | `whipsink` |
| Trixie, arm64 | 1.26.x | `gaia-gstreamer-rswebrtc` | `whipclientsink` |

Never configure the other OS suite to work around a dependency error. A 32-bit
Pi OS installation cannot use these packages. The existing local `.deb` installer
in `packaging/raspberry-pi/install-whip.sh` remains supported.

## Availability

The [public archive](https://gaia-framework.github.io/gaia-apt/) serves signed
packages without GitHub or npm credentials. Use `main` for qualified packages;
`testing` is an explicit opt-in for release qualification.

## Configure once

Install the setup prerequisites:

```bash
sudo apt update
sudo apt install ca-certificates curl gnupg gstreamer1.0-tools
```

Download, review and run the setup script:

```bash
curl --fail --location --proto '=https' --tlsv1.2 \
  https://gaia-framework.github.io/gaia-apt/install.sh --output gaia-apt-setup.sh
less gaia-apt-setup.sh
sudo bash gaia-apt-setup.sh main
sudo apt update
```

On **Trixie**, install and inspect the plugin:

```bash
sudo apt install gaia-gstreamer-rswebrtc
gst-inspect-1.0 whipclientsink

```

On **Bookworm**, use its compatibility plugin:

```bash
sudo apt install gaia-gstreamer-webrtchttp-compat
gst-inspect-1.0 whipsink
```

With a source checkout, the same script is available at
`packaging/raspberry-pi/configure-apt.sh`.

The script validates the OS, architecture and installed GStreamer family before
writing a Deb822 source. It downloads the public key over HTTPS and checks this
fingerprint, independently pinned in the script:

```text
E21F 88CA BC88 1AEF A003 D7CC A417 F02C 189C 4BE2
```

The key expires on October 16, 2028. Repository metadata expires after 30 days
and is refreshed weekly. If apt reports an expired signature or metadata, report
the publication failure; do not disable signature or date verification.

The generated source is scoped with `Signed-By`:

```text
Types: deb
URIs: https://gaia-framework.github.io/gaia-apt
Suites: trixie
Components: main
Architectures: arm64
Signed-By: /etc/apt/keyrings/gaia-native.gpg
```

For Bookworm, use `Suites: bookworm`. The `testing` setup argument opts into
`Components: main testing`; ordinary installations should use `main`.

## Upgrade, hold and downgrade

Inspect the available versions before changing a running publisher:

```bash
apt-cache policy gaia-gstreamer-rswebrtc
sudo apt install --only-upgrade gaia-gstreamer-rswebrtc
```

Restart the process that hosts the camera publisher after upgrading. A loaded
GStreamer plugin stays in memory until that process exits. A package upgrade
does not change GAIA identities, enrollment, policy or runtime credentials.

For a deployment that must stay on its validated version:

```bash
sudo apt-mark hold gaia-gstreamer-rswebrtc
# Later:
sudo apt-mark unhold gaia-gstreamer-rswebrtc
```

Retained versions remain indexed. Select a version shown by `apt-cache policy`:

```bash
sudo apt install --allow-downgrades "gaia-gstreamer-rswebrtc=${VERSION:?set a version listed by apt-cache policy}"
```

Use the Bookworm package name on Bookworm. Snapshot recovery does not silently
downgrade installed packages; client downgrades are deliberate. Reinstalling the
current version uses `sudo apt install --reinstall <package>`.

## Maintainers

`packaging/apt/native-packages.json` records approved native versions and their
exact release checksums, separately from the TypeScript runtime versions.
Publication consumes durable release assets, verifies Cosign provenance, and
never compiles a second binary for apt. A changed native build requires a new
Debian version or packaging revision; the archive rejects replacement bytes.

Build inputs live in `packaging/raspberry-pi/native-builds.json`. The approved
catalog records each suite's release, source commit and signing identity
independently. Native-only releases generate a reviewed catalog PR; npm
publication is independent. Follow [versioning and releases](releases.md) for version
bumps, dry runs and the distribution pin update before publication.

### Build and approve a native release

1. Pick a new Debian revision for the changed recipe. Check both `main` and `testing` for the suite to avoid reusing a published version. Review the build inputs on the official repository's protected `main`.
2. Run the ARM64 package build for each affected suite. Check package metadata, checksums, SPDX SBOM and plugin loading. Rehearse **Release native Pi package** with `operation=release` and `dry_run=true`. These artifacts are unsigned.
3. For an authorized release, configure protected native tags, immutable releases, the reviewer-protected `native-release` environment, Actions OIDC and permission for Actions to open PRs. Signing records the workflow identity and digest in the public Sigstore log. Enable `NATIVE_RELEASE_ENABLED=true` only for the authorized operation. Run the release workflow at the reviewed revision and verify the tagged Debian package, SBOM, checksums, in-toto statement and Cosign bundle.
4. Review the generated catalog PR for each suite. Compare the tag, source commit, recipe fingerprint and digest to the signed release. If the release exists and its PR needs regenerating, dispatch `operation=approve` with the published tag. Merge catalog changes against current `main`.

### Verify and distribute approved packages

The APT publisher pins the reviewed commit containing the approved catalog and publisher tooling. Each catalog entry identifies the separate commit that built its binary. Update the publisher pin when adopting a new approval or changing publisher tooling. Routine metadata refreshes use the same pin.

To verify the catalog locally, use Linux with Git, Node.js 24, GitHub CLI, Cosign and dpkg-deb. Check out the exact tooling revision with full history and native tags. From the checkout root:

```bash
export GH_REPO=gaia-framework/gaia-device-runtimes
export RELEASE_DESTINATION="$(mktemp -d)"
node scripts/release/native/assets.ts verify-approved
```

Verification must succeed for both suites. It checks release assets and their signatures, source commits, recipe fingerprints, checksums and Debian metadata. Resolve discrepancies before changing the archive.

For an existing archive, retain the last signed snapshot, key, endpoint and scheduled refresh. Verify the snapshot and recovery procedure before changing the publisher's source or pin. Start `publish-testing` from that snapshot with bootstrap disabled. Verify anonymous installation of the exact versions on ARM64, plugin loading and the applicable camera/streaming behavior on hardware before promotion to `main`. After promotion, verify both suites again and check that previously pinned packages remain downloadable.

For recovery, the archive maintainer can restore the last known good signed snapshot using its existing signing key. Verify package hashes, indexes, expiry and scheduled refresh for both suites. Clients that already upgraded must explicitly downgrade and restart the publisher as described above.

### Test the archive

Run the credential-free integration tests on either supported Debian family:

```bash
docker build -f packaging/apt/Dockerfile.test --build-arg SUITE=trixie -t gaia-apt-test .
docker run --rm --mount type=bind,source="$PWD",target=/work,readonly gaia-apt-test
```

Use `SUITE=bookworm` for the other container. These tests use disposable packages
and signing keys. They establish archive behavior, not physical camera support.
Native compilation and plugin-loading checks remain in the ARM64 package matrix.

After publication, dispatch the opt-in `Public native apt acceptance` workflow.
It runs on native ARM64 runners, installs through the anonymous public HTTPS
endpoint in both Debian containers, checks the pinned key and approved package
checksum, and runs the matching plugin validation script. It needs no SDK or
GitHub authentication. The equivalent local command requires Node 24 and Docker:

```bash
node test/acceptance/native-packages/publicApt.acceptance.ts testing trixie
```

Select `main` to check stable packages, or `bookworm` for the other OS family.
