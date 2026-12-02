#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 ]]; then
  echo "Usage: $0 <gaia-gstreamer-webrtchttp-compat.deb> <SHA256SUMS>" >&2
  exit 64
fi

package_path="$(realpath "$1")"
checksum_path="$(realpath "$2")"
architecture="$(dpkg --print-architecture)"

if [[ "$architecture" != "arm64" ]]; then
  echo "The GAIA Bookworm WHIP compatibility package supports arm64 only." >&2
  exit 65
fi

# shellcheck source=/dev/null
source /etc/os-release
if [[ "${VERSION_CODENAME:-}" != "bookworm" ]]; then
  echo "This compatibility package supports Raspberry Pi OS Bookworm only." >&2
  exit 65
fi

gstreamer_version="$(gst-inspect-1.0 --version | sed -n 's/^GStreamer \([0-9][0-9.]*\)$/\1/p')"
if [[ "$gstreamer_version" != 1.22.* ]]; then
  echo "Expected GStreamer 1.22.x; found ${gstreamer_version:-unknown}." >&2
  exit 65
fi

if [[ "$(dpkg-deb --field "$package_path" Package)" != "gaia-gstreamer-webrtchttp-compat" \
  || "$(dpkg-deb --field "$package_path" Architecture)" != "arm64" ]]; then
  echo "The supplied Debian package is not the supported GAIA arm64 WHIP package." >&2
  exit 65
fi

(
  cd "$(dirname "$package_path")"
  grep "  $(basename "$package_path")$" "$checksum_path" | sha256sum --check --strict
)

sudo apt install -y "$package_path"
gst-inspect-1.0 whipsink >/dev/null
echo "GAIA Pi WHIP compatibility dependency is ready."
