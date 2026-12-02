export const PI_CAMERA_CAPTURE_DIMENSIONS = {
  defaultWidth: 1280,
  defaultHeight: 720,
  minimumWidth: 320,
  minimumHeight: 240,
  maximumWidth: 4056,
  maximumHeight: 3040,
} as const;

export function requirePiCameraDimension(
  value: number | undefined,
  name: "width" | "height",
): number {
  const isWidth = name === "width";
  const fallback = isWidth
    ? PI_CAMERA_CAPTURE_DIMENSIONS.defaultWidth
    : PI_CAMERA_CAPTURE_DIMENSIONS.defaultHeight;
  const minimum = isWidth
    ? PI_CAMERA_CAPTURE_DIMENSIONS.minimumWidth
    : PI_CAMERA_CAPTURE_DIMENSIONS.minimumHeight;
  const maximum = isWidth
    ? PI_CAMERA_CAPTURE_DIMENSIONS.maximumWidth
    : PI_CAMERA_CAPTURE_DIMENSIONS.maximumHeight;
  const resolved = value ?? fallback;

  if (!Number.isInteger(resolved) || resolved < minimum || resolved > maximum) {
    throw new Error(`Camera ${name} must be an integer between ${minimum} and ${maximum}`);
  }

  return resolved;
}
