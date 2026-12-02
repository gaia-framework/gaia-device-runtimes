# syntax=docker/dockerfile:1.7
FROM rust:1.85-bookworm AS build

ARG TARGETARCH
ARG PLUGIN_VERSION
ARG PACKAGE_REVISION
ARG PLUGIN_SHA256

RUN test "$TARGETARCH" = "arm64"
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
      ca-certificates curl dpkg-dev libgstreamer1.0-dev libgstreamer-plugins-bad1.0-dev \
      libgstreamer-plugins-base1.0-dev gstreamer1.0-tools pkg-config \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /build
RUN curl --fail --location --proto '=https' --tlsv1.2 \
      "https://static.crates.io/crates/gst-plugin-webrtchttp/gst-plugin-webrtchttp-${PLUGIN_VERSION}.crate" \
      --output plugin.crate \
    && echo "${PLUGIN_SHA256}  plugin.crate" | sha256sum --check --strict \
    && mkdir source \
    && tar --extract --gzip --file plugin.crate --directory source --strip-components=1

WORKDIR /build/source
COPY Cargo.lock Cargo.lock
RUN cargo build --locked --release

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
      gir1.2-gst-plugins-bad-1.0 gir1.2-gst-plugins-base-1.0 \
      gir1.2-gstreamer-1.0 gstreamer1.0-nice gstreamer1.0-plugins-bad \
      gstreamer1.0-plugins-good python3-gi \
    && rm -rf /var/lib/apt/lists/*

COPY --chmod=0755 validate-installed.sh /build/validate-installed.sh

RUN package=/build/package \
    && install -d "$package/DEBIAN" "$package/usr/lib/aarch64-linux-gnu/gstreamer-1.0" \
      "$package/usr/share/doc/gaia-gstreamer-webrtchttp-compat" \
    && install -m 0644 target/release/libgstwebrtchttp.so \
      "$package/usr/lib/aarch64-linux-gnu/gstreamer-1.0/libgstwebrtchttp.so" \
    && strip "$package/usr/lib/aarch64-linux-gnu/gstreamer-1.0/libgstwebrtchttp.so" \
    && cp /usr/share/common-licenses/MPL-2.0 \
      "$package/usr/share/doc/gaia-gstreamer-webrtchttp-compat/copyright" \
    && printf '%s\n' \
      'Package: gaia-gstreamer-webrtchttp-compat' \
      "Version: ${PLUGIN_VERSION}-${PACKAGE_REVISION}" \
      'Section: libs' \
      'Priority: optional' \
      'Architecture: arm64' \
      'Maintainer: GAIA Framework' \
      'Conflicts: gaia-gstreamer-rswebrtc' \
      'Depends: ca-certificates, gir1.2-gst-plugins-bad-1.0, gir1.2-gst-plugins-base-1.0, gir1.2-gstreamer-1.0, gstreamer1.0-nice, gstreamer1.0-plugins-bad (>= 1.22), gstreamer1.0-plugins-good (>= 1.22), gstreamer1.0-tools (>= 1.22), libglib2.0-0, libgstreamer1.0-0 (>= 1.22), libgstreamer-plugins-base1.0-0 (>= 1.22), libgstreamer-plugins-bad1.0-0 (>= 1.22), libssl3, python3-gi' \
      'Description: GAIA WHIP compatibility plugin for Raspberry Pi OS Bookworm' \
      ' Pinned GStreamer webrtchttp plugin for the GAIA realtime-media publisher.' \
      > "$package/DEBIAN/control" \
    && GAIA_PLUGIN_FILE="$package/usr/lib/aarch64-linux-gnu/gstreamer-1.0/libgstwebrtchttp.so" \
      GST_PLUGIN_PATH="$package/usr/lib/aarch64-linux-gnu/gstreamer-1.0" \
      /build/validate-installed.sh \
    && mkdir /build/out \
    && dpkg-deb --build --root-owner-group "$package" \
      "/build/out/gaia-gstreamer-webrtchttp-compat_${PLUGIN_VERSION}-${PACKAGE_REVISION}_arm64.deb" \
    && cd /build/out \
    && sha256sum *.deb > SHA256SUMS

FROM scratch AS artifact
COPY --from=build /build/out/ /
