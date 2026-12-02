#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 ]]; then
  echo "Usage: $0 <GAIA WHIP .deb> <SHA256SUMS>" >&2
  exit 64
fi

package_path="$(realpath "$1")"
checksum_path="$(realpath "$2")"
architecture="$(dpkg --print-architecture)"

if [[ "$architecture" != "arm64" ]]; then
  echo "GAIA Pi WHIP packages support arm64 only." >&2
  exit 65
fi

# shellcheck source=/dev/null
source /etc/os-release
gstreamer_version="$(gst-inspect-1.0 --version | sed -n 's/^GStreamer \([0-9][0-9.]*\)$/\1/p')"

case "${VERSION_CODENAME:-}:${gstreamer_version}" in
  bookworm:1.22.*)
    expected_package="gaia-gstreamer-webrtchttp-compat"
    expected_element="whipsink"
    ;;
  trixie:1.26.*)
    expected_package="gaia-gstreamer-rswebrtc"
    expected_element="whipclientsink"
    ;;
  *)
    echo "Supported combinations are arm64 Bookworm/GStreamer 1.22 and Trixie/GStreamer 1.26; found ${VERSION_CODENAME:-unknown}/${gstreamer_version:-unknown}." >&2
    exit 65
    ;;
esac

if [[ "$(dpkg-deb --field "$package_path" Package)" != "$expected_package" \
  || "$(dpkg-deb --field "$package_path" Architecture)" != "arm64" ]]; then
  echo "The supplied package does not match this Raspberry Pi OS/GStreamer lane." >&2
  exit 65
fi

checksum_record="$(awk -v name="$(basename "$package_path")" '$2 == name { print; matches += 1 } END { if (matches != 1) exit 1 }' "$checksum_path")" \
  || { echo "SHA256SUMS must contain exactly one record for the supplied package." >&2; exit 66; }
(
  cd "$(dirname "$package_path")"
  printf '%s\n' "$checksum_record" | sha256sum --check --strict
)

if [[ "$(id -u)" -eq 0 ]]; then
  apt install -y "$package_path"
elif command -v sudo >/dev/null 2>&1; then
  sudo apt install -y "$package_path"
else
  echo "Run this installer as root or install sudo." >&2
  exit 77
fi
gst-inspect-1.0 "$expected_element" >/dev/null
echo "GAIA Pi WHIP dependency is ready for ${VERSION_CODENAME} using ${expected_element}."
