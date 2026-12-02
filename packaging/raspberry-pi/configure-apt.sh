#!/usr/bin/env bash
set -euo pipefail

# Installs repository configuration only. It never enrolls a device or changes
# runtime credentials. Read docs/native-apt.md before running this as root.
channel="${1:-main}"

case "$channel" in
  main)
    components=main
    ;;
  testing)
    components='main testing'
    ;;
  *)
    echo 'Usage: configure-apt.sh [main|testing]' >&2
    exit 2
    ;;
esac

if [[ "$(id -u)" != 0 ]]; then
  echo 'Run this setup with sudo.' >&2
  exit 1
fi

if [[ "$(dpkg --print-architecture)" != arm64 ]]; then
  echo 'GAIA native apt packages require arm64.' >&2
  exit 1
fi

# shellcheck disable=SC1091
source /etc/os-release
suite="${VERSION_CODENAME:-}"

case "$suite" in
  bookworm)
    expected=1.22
    ;;
  trixie)
    expected=1.26
    ;;
  *)
    echo 'Only Bookworm and Trixie are supported.' >&2
    exit 1
    ;;
esac

if ! command -v gst-inspect-1.0 >/dev/null; then
  echo 'Install gstreamer1.0-tools before configuring this repository.' >&2
  exit 1
fi

if ! gst-inspect-1.0 --version | grep -Eq "version ${expected//./\\.}\."; then
  echo "This suite requires GStreamer $expected.x; do not mix OS package families." >&2
  exit 1
fi

base=https://gaia-framework.github.io/gaia-apt
fingerprint=E21F88CABC881AEFA003D7CCA417F02C189C4BE2

temporary="$(mktemp -d)"
trap 'rm -rf "$temporary"' EXIT

curl --fail --location --proto '=https' --tlsv1.2 \
  "$base/gaia-archive-keyring.gpg" --output "$temporary/key.gpg"

if ! actual="$(gpg --homedir "$temporary" --batch --with-colons --show-keys "$temporary/key.gpg" \
  | awk -F: '$1 == "pub" { keys++ } $1 == "fpr" && !fingerprint { fingerprint=$10 }
    END { if (keys != 1) exit 1; print fingerprint }')"; then
  echo 'Expected exactly one primary public archive key.' >&2
  exit 1
fi

if [[ "$actual" != "$fingerprint" ]]; then
  echo 'Archive key fingerprint mismatch.' >&2
  exit 1
fi

install -d -m 0755 /etc/apt/keyrings
install -m 0644 "$temporary/key.gpg" /etc/apt/keyrings/gaia-native.gpg

printf '%s\n' 'Types: deb' "URIs: $base" "Suites: $suite" "Components: $components" \
  'Architectures: arm64' 'Signed-By: /etc/apt/keyrings/gaia-native.gpg' \
  > "$temporary/gaia-native.sources"

install -m 0644 "$temporary/gaia-native.sources" /etc/apt/sources.list.d/gaia-native.sources

printf 'Configured GAIA native apt for %s (%s). Run sudo apt update, then install the package in the guide.\n' "$suite" "$channel"
