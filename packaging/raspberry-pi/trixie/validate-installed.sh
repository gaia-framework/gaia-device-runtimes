#!/usr/bin/env bash
set -euo pipefail

gst-inspect-1.0 whipclientsink | grep -F 'video/x-h264' >/dev/null
gst-inspect-1.0 nicesrc >/dev/null

python3 <<'PY'
import gi

gi.require_version("Gst", "1.0")
from gi.repository import Gst

Gst.init(None)
pipeline = Gst.Pipeline.new("gaia-trixie-package-validation")
parser = Gst.ElementFactory.make("h264parse")
sink = Gst.ElementFactory.make("whipclientsink")
assert pipeline is not None and parser is not None and sink is not None
assert sink.find_property("do-retransmission") is not None
sink.set_property("do-retransmission", True)
assert sink.get_property("do-retransmission") is True
pipeline.add(parser)
pipeline.add(sink)
assert parser.link(sink)
signaller = sink.get_property("signaller")
assert signaller is not None
signaller.set_property("whip-endpoint", "https://example.invalid/whip")
signaller.set_property("auth-token", "validation-only")
signaller.set_property("use-link-headers", True)
PY

plugin=${GAIA_PLUGIN_FILE:-/usr/lib/aarch64-linux-gnu/gstreamer-1.0/libgstrswebrtc.so}
test -f "$plugin"
if ldd "$plugin" | grep -F 'not found'; then
  exit 1
fi

echo "trixie-adapter=whipclientsink h264-link=ok retransmission=on signaller=ok dependencies=ok"
