#!/usr/bin/env bash
set -euo pipefail

gst-inspect-1.0 whipsink >/dev/null
gst-inspect-1.0 rtph264pay >/dev/null
gst-inspect-1.0 rtprtxsend >/dev/null
gst-inspect-1.0 nicesrc >/dev/null

python3 <<'PY'
import http.server
import threading

import gi

gi.require_version("Gst", "1.0")
gi.require_version("GstWebRTC", "1.0")
from gi.repository import Gst, GstWebRTC

Gst.init(None)


def require(value, message):
    if not value:
        raise RuntimeError(message)


def h264_nack_is_enabled(sdp_text):
    current_media = None
    h264_payloads = set()
    nack_payloads = set()
    for raw_line in sdp_text.splitlines():
        line = raw_line.strip().lower()
        if line.startswith("m="):
            fields = line[2:].split()
            current_media = fields[0] if fields else None
        elif current_media == "video" and line.startswith("a=rtpmap:"):
            fields = line.split(None, 1)
            if len(fields) == 2 and fields[1].split("/", 1)[0] == "h264":
                h264_payloads.add(fields[0].removeprefix("a=rtpmap:"))
        elif current_media == "video" and line.startswith("a=rtcp-fb:"):
            fields = line.split()
            if len(fields) >= 2 and fields[1] == "nack":
                nack_payloads.add(fields[0].removeprefix("a=rtcp-fb:"))
    return bool(h264_payloads and ("*" in nack_payloads or h264_payloads & nack_payloads))


posted_offer = None
offer_posted = threading.Event()


class WhipProbeHandler(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        global posted_offer
        content_length = int(self.headers.get("Content-Length", "0"))
        require(0 < content_length <= 1_048_576, "WHIP offer size is invalid")
        posted_offer = self.rfile.read(content_length).decode("ascii")
        offer_posted.set()
        self.send_response(400)
        self.end_headers()

    def log_message(self, *_):
        pass


server = http.server.HTTPServer(("127.0.0.1", 0), WhipProbeHandler)
threading.Thread(target=server.serve_forever, daemon=True).start()

pipeline = Gst.Pipeline.new("gaia-bookworm-package-validation")
fd_source = Gst.ElementFactory.make("fdsrc")
source = Gst.ElementFactory.make("videotestsrc")
converter = Gst.ElementFactory.make("videoconvert")
encoder = Gst.ElementFactory.make("openh264enc")
parser = Gst.ElementFactory.make("h264parse")
payloader = Gst.ElementFactory.make("rtph264pay")
retransmission_sender = Gst.ElementFactory.make("rtprtxsend")
sink = Gst.ElementFactory.make("whipsink")
require(all((pipeline, fd_source, source, converter, encoder, parser, payloader,
             retransmission_sender, sink)),
        "required Bookworm elements are unavailable")
require(fd_source.find_property("do-timestamp") is not None,
        "fdsrc does not support timestamp assignment")
require(fd_source.find_property("is-live") is None,
        "Bookworm validation assumptions for fdsrc changed")
fd_source.set_property("do-timestamp", True)
source.set_property("is-live", True)
require(payloader.find_property("aggregate-mode") is not None,
        "rtph264pay does not support WebRTC aggregation")
Gst.util_set_object_arg(payloader, "aggregate-mode", "zero-latency")
require(int(payloader.get_property("aggregate-mode")) == 1,
        "rtph264pay did not accept zero-latency aggregation")
payloader.set_property("pt", 96)
sink.set_property("whip-endpoint", f"http://127.0.0.1:{server.server_port}/whip")
sink.set_property("auth-token", "validation-only")
webrtcbin = sink.get_by_name("whip-webrtcbin")
require(webrtcbin is not None, "whipsink does not expose its WebRTC transport")
retransmission_sender.set_property("max-size-packets", 0)
retransmission_sender.set_property("max-size-time", 2000)
require(retransmission_sender.get_property("max-size-time") == 2000,
        "rtprtxsend did not accept the bounded history")
require(retransmission_sender.find_property("num-rtx-requests") is not None and
        retransmission_sender.find_property("num-rtx-packets") is not None,
        "rtprtxsend does not expose repair counters")
def configure_transceiver(_, transceiver):
    transceiver.set_property("do-nack", True)


webrtcbin.connect("on-new-transceiver", configure_transceiver)
for element in (source, converter, encoder, parser, payloader, sink):
    pipeline.add(element)
require(source.link(converter) and converter.link(encoder) and encoder.link(parser) and
        parser.link(payloader), "H.264 validation pipeline cannot link")
source_pad = payloader.get_static_pad("src")
sink_template = sink.get_pad_template("sink_%u")
require(source_pad is not None and sink_template is not None,
        "WHIP request-pad templates are unavailable")
rtp_caps = Gst.Caps.from_string(
    "application/x-rtp,media=video,encoding-name=H264,clock-rate=90000,payload=96"
)
sink_pad = sink.request_pad(sink_template, "sink_0", rtp_caps)
require(sink_pad is not None, "whipsink rejected the H.264 RTP request pad")
require(source_pad.link(sink_pad) == Gst.PadLinkReturn.OK,
        "rtph264pay cannot link to the requested whipsink pad")
transceiver = webrtcbin.emit("get-transceiver", 0)
require(transceiver is not None, "whipsink did not create a WebRTC transceiver")
require(transceiver.get_property("do-nack") is True,
        "WebRTC transceiver did not enable NACK")
require(pipeline.set_state(Gst.State.PLAYING) != Gst.StateChangeReturn.FAILURE,
        "WHIP validation pipeline could not start")
require(offer_posted.wait(10), "WHIP validation offer was not posted")
local_description = webrtcbin.get_property("local-description")
require(local_description is not None, "typed local WebRTC description is unavailable")
require(isinstance(local_description, GstWebRTC.WebRTCSessionDescription),
        "local WebRTC description has an unexpected introspection type")
require(h264_nack_is_enabled(posted_offer), "posted H.264 offer omitted NACK")
require(h264_nack_is_enabled(local_description.sdp.as_text()),
        "typed local H.264 description omitted NACK")
pipeline.set_state(Gst.State.NULL)
sink.release_request_pad(sink_pad)
server.shutdown()
PY

plugin=${GAIA_PLUGIN_FILE:-/usr/lib/aarch64-linux-gnu/gstreamer-1.0/libgstwebrtchttp.so}
test -f "$plugin"
if ldd "$plugin" | grep -F 'not found'; then
  exit 1
fi

echo "bookworm-adapter=whipsink request-pad-link=ok nack-offer=validated typed-description=ok rtx-contract=validated dependencies=ok"
