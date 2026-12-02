import { createHash } from "node:crypto";
import { ActionExecutorCore } from "@gaia-framework/action-executor-core";
import { PiCamera } from "../camera/PiCamera.js";
import { PI_CAMERA_CAPTURE_DIMENSIONS, requirePiCameraDimension } from "../camera/cameraDimensions.js";
import { getNumber, getString } from "./payloads.js";

export function registerCameraActions(
  core: ActionExecutorCore,
  camera: PiCamera | undefined,
): void {
  if (!camera) {
    return;
  }

  core.registerCapability({
    capability: "camera",
    capabilityLabel: "Camera",
    actions: [
      {
        action: "camera_capture_image",
        label: "Capture image",
        kind: "sensor",
        parameters: [
          {
            name: "width",
            label: "Width",
            type: "integer",
            min: PI_CAMERA_CAPTURE_DIMENSIONS.minimumWidth,
            max: PI_CAMERA_CAPTURE_DIMENSIONS.maximumWidth,
            step: 1,
            defaultValue: PI_CAMERA_CAPTURE_DIMENSIONS.defaultWidth,
          },
          {
            name: "height",
            label: "Height",
            type: "integer",
            min: PI_CAMERA_CAPTURE_DIMENSIONS.minimumHeight,
            max: PI_CAMERA_CAPTURE_DIMENSIONS.maximumHeight,
            step: 1,
            defaultValue: PI_CAMERA_CAPTURE_DIMENSIONS.defaultHeight,
          },
          { name: "timeoutMs", label: "Timeout", type: "integer", min: 100, max: 10000, step: 100, unit: "ms", defaultValue: 1000 },
          { name: "reason", label: "Reason", type: "string", defaultValue: "manual", advanced: true },
        ],
        handler: async (payload, context) => {
          const width = requirePiCameraDimension(
            getCameraDimension(payload, "width"),
            "width",
          );
          const height = requirePiCameraDimension(
            getCameraDimension(payload, "height"),
            "height",
          );
          const timeoutMs = Math.trunc(getNumber(payload, "timeoutMs", 1000));
          const reason = getString(payload, "reason", "manual");
          const capture = await camera.captureImage({ width, height, timeoutMs, reason });
          const artifact = context.artifacts
            ? await context.artifacts.publish({
              purpose: "camera_snapshot",
              contentType: capture.mimeType,
              data: capture.buffer,
              size: capture.fileSize,
              sha256: createHash("sha256").update(capture.buffer).digest("hex"),
            })
            : undefined;

          context.sendResp({
            id: context.messageId,
            action: context.action,
            success: true,
            payload: {
              mediaId: artifact?.mediaId,
              mimeType: capture.mimeType,
              fileSize: capture.fileSize,
              width: capture.width,
              height: capture.height,
              source: capture.source,
              reason,
              uploaded: Boolean(artifact),
            },
          });
        },
      },
    ],
  });
}

function getCameraDimension(payload: unknown, name: "width" | "height"): number | undefined {
  if (!payload || typeof payload !== "object" || !(name in payload)) {
    return undefined;
  }

  const value = (payload as Record<string, unknown>)[name];
  return typeof value === "number" ? value : Number.NaN;
}
