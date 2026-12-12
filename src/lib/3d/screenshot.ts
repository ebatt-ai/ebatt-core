/**
 * Capture the current WebGL canvas as a PNG image and trigger download.
 * Same download pattern as GLB export (link.click()).
 */
export function captureScreenshot(
  canvas: HTMLCanvasElement,
  presetName?: string,
): void {
  const timestamp = new Date()
    .toISOString()
    .replace(/[:.]/g, "-")
    .slice(0, 19);

  const name = presetName
    ? `battery-room-${presetName}-${timestamp}.png`
    : `battery-room-${timestamp}.png`;

  const dataUrl = canvas.toDataURL("image/png");
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = name;
  link.click();
}

/**
 * Generate a screenshot filename from optional preset name.
 * Exported for testing.
 */
export function buildScreenshotFilename(presetName?: string): string {
  const timestamp = new Date()
    .toISOString()
    .replace(/[:.]/g, "-")
    .slice(0, 19);

  return presetName
    ? `battery-room-${presetName}-${timestamp}.png`
    : `battery-room-${timestamp}.png`;
}
