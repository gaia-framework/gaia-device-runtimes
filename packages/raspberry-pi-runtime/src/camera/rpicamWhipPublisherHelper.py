#!/usr/bin/env python3
import json
import os
import signal
import threading


STATUS_FD = 4
H264_VCL_NAL_TYPES = frozenset((1, 2, 3, 4, 5, 19, 20, 21))


def report_status(status):
    try:
        with os.fdopen(os.dup(STATUS_FD), "w", encoding="ascii", buffering=1) as stream:
            stream.write(status + "\n")
    except OSError:
        pass


def video_sdp_lines(sdp_text):
    current_media = None
    for raw_line in sdp_text.splitlines():
        line = raw_line.strip().lower()
        if line.startswith("m="):
            fields = line[2:].split()
            current_media = fields[0] if fields else None
        elif current_media == "video":
            yield line


def h264_nack_is_enabled(sdp_text):
    h264_payloads = set()
    nack_payloads = set()
    for line in video_sdp_lines(sdp_text):
        if line.startswith("a=rtpmap:"):
            fields = line.split(None, 1)
            if len(fields) == 2 and fields[1].split("/", 1)[0] == "h264":
                h264_payloads.add(fields[0].removeprefix("a=rtpmap:"))
            continue
        if line.startswith("a=rtcp-fb:"):
            fields = line.split()
            if len(fields) >= 2 and fields[1] == "nack":
                nack_payloads.add(fields[0].removeprefix("a=rtcp-fb:"))
    return bool(h264_payloads and ("*" in nack_payloads or h264_payloads & nack_payloads))


def description_h264_nack_state(description):
    if description is None:
        return None
    try:
        return h264_nack_is_enabled(description.sdp.as_text())
    except (AttributeError, TypeError):
        return None


def nal_header_offset(payload, index):
    if payload[index] != 0 or payload[index + 1] != 0:
        return None
    if payload[index + 2] == 1:
        return index + 3
    if payload[index + 2] == 0 and payload[index + 3] == 1:
        return index + 4
    return None


def h264_bytestream_has_vcl(payload):
    index = 0
    payload_length = len(payload)
    while index + 3 < payload_length:
        nal_header_index = nal_header_offset(payload, index)
        if nal_header_index is None:
            index += 1
            continue
        if nal_header_index < payload_length:
            nal_type = payload[nal_header_index] & 0x1F
            if nal_type in H264_VCL_NAL_TYPES:
                return True
        index = nal_header_index
    return False


def buffer_has_h264_vcl(gst, buffer):
    mapped, map_info = buffer.map(gst.MapFlags.READ)
    if not mapped:
        return None
    try:
        return h264_bytestream_has_vcl(map_info.data)
    finally:
        buffer.unmap(map_info)


def configure_bookworm_sender_report_clock(webrtcbin):
    rtpbin = webrtcbin.get_by_name("rtpbin")
    if rtpbin is None:
        return False
    try:
        # The 1.22 WHIP compatibility path must preserve the capture-time RTP/NTP mapping.
        rtpbin.set_property("rtcp-sync-send-time", False)
        return rtpbin.get_property("rtcp-sync-send-time") is False
    except (AttributeError, TypeError):
        return False


def read_grant():
    with os.fdopen(3, "r", encoding="utf-8") as stream:
        value = json.load(stream)
    endpoint = value.get("endpoint")
    token = value.get("bearerToken")
    frame_rate = value.get("frameRate")
    if not isinstance(endpoint, str) or not endpoint.startswith(("https://", "http://")):
        raise RuntimeError("invalid WHIP endpoint")
    if not isinstance(token, str) or not token:
        raise RuntimeError("invalid WHIP credential")
    if isinstance(frame_rate, bool) or not isinstance(frame_rate, int) or not 1 <= frame_rate <= 60:
        raise RuntimeError("invalid frame rate")
    return endpoint, token, frame_rate


def create_publisher_elements(gst, endpoint, token):
    if gst.version() >= (1, 24, 0, 0):
        sink = gst.ElementFactory.make("whipclientsink", "sink")
        if not sink:
            return None
        sink.set_property("do-retransmission", True)
        signaller = sink.get_property("signaller")
        if signaller is None:
            return None
        signaller.set_property("whip-endpoint", endpoint)
        signaller.set_property("auth-token", token)
        signaller.set_property("use-link-headers", True)
        return None, sink, None, []

    if gst.version()[:2] == (1, 22):
        return create_bookworm_publisher(gst, endpoint, token)
    return None


def create_bookworm_publisher(gst, endpoint, token):
    payloader = gst.ElementFactory.make("rtph264pay", "payloader")
    sink = gst.ElementFactory.make("whipsink", "sink")
    if not payloader or not sink:
        return None
    payloader.set_property("pt", 96)
    payloader.set_property("config-interval", -1)
    gst.util_set_object_arg(payloader, "aggregate-mode", "zero-latency")
    sink.set_property("whip-endpoint", endpoint)
    sink.set_property("auth-token", token)
    webrtcbin = sink.get_by_name("whip-webrtcbin")
    if webrtcbin is None or not configure_bookworm_sender_report_clock(webrtcbin):
        return None
    retransmission_senders = []

    def configure_transceiver(_, transceiver):
        transceiver.set_property("do-nack", True)

    def configure_retransmission_sender(_, __, element):
        factory = element.get_factory()
        if factory is None or factory.get_name() != "rtprtxsend":
            return
        element.set_property("max-size-packets", 0)
        element.set_property("max-size-time", 2000)
        if element not in retransmission_senders:
            retransmission_senders.append(element)

    webrtcbin.connect("on-new-transceiver", configure_transceiver)
    webrtcbin.connect("deep-element-added", configure_retransmission_sender)
    return payloader, sink, webrtcbin, retransmission_senders


def link_publisher_elements(gst, source, input_caps, parser, parsed_caps, payloader, sink):
    if not source.link(input_caps) or not input_caps.link(parser) or not parser.link(parsed_caps):
        return False, None
    if payloader is None:
        return parsed_caps.link(sink), None
    if not parsed_caps.link(payloader):
        return False, None
    source_pad = payloader.get_static_pad("src")
    sink_template = sink.get_pad_template("sink_%u")
    if source_pad is None or sink_template is None:
        return False, None
    rtp_caps = gst.Caps.from_string(
        "application/x-rtp,media=video,encoding-name=H264,clock-rate=90000,payload=96"
    )
    sink_pad = sink.request_pad(sink_template, "sink_0", rtp_caps)
    if sink_pad is None:
        return False, None
    if source_pad.link(sink_pad) != gst.PadLinkReturn.OK:
        sink.release_request_pad(sink_pad)
        return False, None
    return True, sink_pad


def timestamp_access_units(gst, parsed_caps, frame_rate):
    # Only parsed access units containing VCL data represent video frames.
    source_pad = parsed_caps.get_static_pad("src")
    if source_pad is None:
        return None
    frame_number = 0
    timing_stats = {"buffers": 0, "frames": 0, "headers": 0}

    def apply_timestamp(_, info):
        nonlocal frame_number
        buffer = info.get_buffer()
        if buffer is None:
            return gst.PadProbeReturn.OK
        has_header_flag = buffer.has_flags(gst.BufferFlags.HEADER)
        has_vcl = buffer_has_h264_vcl(gst, buffer) if has_header_flag else True
        is_header_only = has_header_flag and has_vcl is False
        frame_start = gst.util_uint64_scale(frame_number, gst.SECOND, frame_rate)
        frame_end = gst.util_uint64_scale(frame_number + 1, gst.SECOND, frame_rate)
        buffer.pts = frame_start
        buffer.dts = frame_start
        buffer.duration = 0 if is_header_only else frame_end - frame_start
        buffer.offset = frame_number
        buffer.offset_end = frame_number if is_header_only else frame_number + 1
        timing_stats["buffers"] += 1
        if is_header_only:
            timing_stats["headers"] += 1
        else:
            timing_stats["frames"] += 1
            frame_number += 1
        return gst.PadProbeReturn.OK

    source_pad.add_probe(gst.PadProbeType.BUFFER, apply_timestamp)
    return timing_stats


class PublisherMonitor:
    def __init__(self, glib, gst, pipeline, source, timing_stats, webrtcbin, retransmission_senders):
        self.glib = glib
        self.gst = gst
        self.pipeline = pipeline
        self.source = source
        self.timing_stats = timing_stats
        self.webrtcbin = webrtcbin
        self.retransmission_senders = retransmission_senders
        self.loop = glib.MainLoop()
        self.exit_code = 0
        self.ready = False
        self.last_retransmission_stats = None
        self.last_repair_capability = None
        self.last_access_unit_stats = None

    # Each GLib timer must keep running while the pipeline is live, even before metrics arrive.
    def report_access_unit_stats(self):
        current = (
            self.timing_stats["buffers"],
            self.timing_stats["frames"],
            self.timing_stats["headers"],
        )
        if current != self.last_access_unit_stats:
            self.last_access_unit_stats = current
            report_status(
                f"h264_access_units buffers={current[0]} "
                f"frames={current[1]} headers={current[2]}"
            )
        return True

    def repair_capability(self):
        if self.webrtcbin is None:
            return None
        offered = description_h264_nack_state(self.webrtcbin.get_property("local-description"))
        negotiated = description_h264_nack_state(self.webrtcbin.get_property("remote-description"))
        if offered is None or negotiated is None:
            return None
        return offered, negotiated

    def report_repair_capability(self):
        capability = self.repair_capability()
        if capability is not None:
            offered, negotiated = capability
            current = (offered, negotiated, len(self.retransmission_senders))
            if current != self.last_repair_capability:
                self.last_repair_capability = current
                report_status(
                    f"rtp_repair offered={1 if offered else 0} "
                    f"negotiated={1 if negotiated else 0} senders={current[2]}"
                )
        return True

    def report_retransmission_stats(self):
        if self.retransmission_senders:
            current = (
                sum(sender.get_property("num-rtx-requests") for sender in self.retransmission_senders),
                sum(sender.get_property("num-rtx-packets") for sender in self.retransmission_senders),
            )
            if current != self.last_retransmission_stats:
                self.last_retransmission_stats = current
                report_status(f"rtp_retransmission requests={current[0]} fulfilled={current[1]}")
        return True

    def on_message(self, _, message):
        if message.type == self.gst.MessageType.ERROR:
            if not self.ready:
                report_status("realtime_media_publisher_start_failed")
            self.exit_code = 2
            self.loop.quit()
        elif message.type == self.gst.MessageType.EOS:
            self.loop.quit()
        elif message.type == self.gst.MessageType.STATE_CHANGED and message.src == self.pipeline:
            _, current, _ = message.parse_state_changed()
            if current == self.gst.State.PLAYING and not self.ready:
                self.ready = True
                report_status("ready")
                self.glib.timeout_add_seconds(15, self.report_access_unit_stats)
                if self.webrtcbin is not None:
                    self.glib.timeout_add_seconds(1, self.report_repair_capability)
                    self.glib.timeout_add_seconds(15, self.report_retransmission_stats)

    def feed_stdin(self):
        source = self.source
        try:
            while True:
                payload = os.read(0, 65536)
                if not payload:
                    source.emit("end-of-stream")
                    return
                buffer = self.gst.Buffer.new_allocate(None, len(payload), None)
                buffer.fill(0, payload)
                if source.emit("push-buffer", buffer) != self.gst.FlowReturn.OK:
                    return
        except OSError:
            self.exit_code = 2
            self.glib.idle_add(self.loop.quit)

    def run(self, sink, requested_sink_pad):
        pipeline = self.pipeline
        bus = pipeline.get_bus()
        bus.add_signal_watch()
        bus.connect("message", self.on_message)
        signal.signal(signal.SIGTERM, lambda *_: self.loop.quit())
        if pipeline.set_state(self.gst.State.PLAYING) == self.gst.StateChangeReturn.FAILURE:
            report_status("realtime_media_publisher_start_failed")
            pipeline.set_state(self.gst.State.NULL)
            return 2
        threading.Thread(target=self.feed_stdin, name="gaia-rpicam-stdin", daemon=True).start()
        try:
            self.loop.run()
        finally:
            self.report_access_unit_stats()
            self.report_repair_capability()
            self.report_retransmission_stats()
            pipeline.set_state(self.gst.State.NULL)
            if requested_sink_pad is not None:
                sink.release_request_pad(requested_sink_pad)
        return self.exit_code


def main():
    try:
        import gi

        gi.require_version("Gst", "1.0")
        from gi.repository import GLib, Gst
        if Gst.version()[:2] == (1, 22):
            gi.require_version("GstWebRTC", "1.0")
            from gi.repository import GstWebRTC
            _ = GstWebRTC
    except (ImportError, ValueError):
        report_status("realtime_media_dependency_missing")
        return 2

    try:
        endpoint, token, frame_rate = read_grant()
    except (OSError, ValueError, TypeError, RuntimeError):
        report_status("realtime_media_publisher_start_failed")
        return 2

    Gst.init(None)
    pipeline = Gst.Pipeline.new("gaia-rpicam-whip")
    source = Gst.ElementFactory.make("appsrc", "source")
    input_caps = Gst.ElementFactory.make("capsfilter", "h264-input-caps")
    parser = Gst.ElementFactory.make("h264parse", "parser")
    parsed_caps = Gst.ElementFactory.make("capsfilter", "h264-access-unit-caps")
    publisher_elements = create_publisher_elements(Gst, endpoint, token)
    if not pipeline or not source or not input_caps or not parser or not parsed_caps or publisher_elements is None:
        report_status("realtime_media_dependency_missing")
        return 2
    payloader, sink, webrtcbin, retransmission_senders = publisher_elements
    source.set_property("is-live", True)
    source.set_property("format", Gst.Format.TIME)
    source.set_property("block", True)
    source.set_property("do-timestamp", False)
    input_caps.set_property("caps", Gst.Caps.from_string(
        f"video/x-h264,stream-format=byte-stream,framerate={frame_rate}/1"
    ))
    parser.set_property("config-interval", -1)
    parsed_caps.set_property("caps", Gst.Caps.from_string(
        f"video/x-h264,stream-format=byte-stream,alignment=au,framerate={frame_rate}/1"
    ))
    elements = ((source, input_caps, parser, parsed_caps, sink) if payloader is None else
                (source, input_caps, parser, parsed_caps, payloader, sink))
    for element in elements:
        pipeline.add(element)
    timing_stats = timestamp_access_units(Gst, parsed_caps, frame_rate)
    if timing_stats is None:
        report_status("realtime_media_publisher_pipe_unavailable")
        return 2
    linked, requested_sink_pad = link_publisher_elements(
        Gst, source, input_caps, parser, parsed_caps, payloader, sink
    )
    if not linked:
        report_status("realtime_media_publisher_pipe_unavailable")
        return 2
    monitor = PublisherMonitor(GLib, Gst, pipeline, source, timing_stats, webrtcbin, retransmission_senders)
    return monitor.run(sink, requested_sink_pad)


if __name__ == "__main__":
    raise SystemExit(main())
