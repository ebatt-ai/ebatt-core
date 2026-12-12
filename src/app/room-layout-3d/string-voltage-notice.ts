/**
 * EBATT-816 (walkthrough PRD D2, OD-5): the informational line that compares a battery string's nominal
 * voltage (block count × block voltage) with the project's system voltage. It informs and never warns, and it
 * changes neither voltage nor which one the clearances use (OD-5).
 *
 * Null when there is nothing to compare or nothing differs: a blank or non-numeric count or block voltage, no
 * project system voltage, a non-positive one, or a string voltage equal to it. `batteryCount` and
 * `blockVoltage` are the form's text fields, parsed and rounded exactly as the Studio's System line
 * (RoomLayout3DClient.tsx:641-646), so the two lines can never state different products.
 */
export function stringVoltageNotice(
  batteryCount: string,
  blockVoltage: string,
  projectSystemVoltageV: number | null | undefined,
): string | null {
  const count = parseInt(batteryCount, 10);
  const blockV = parseFloat(blockVoltage);
  if (!Number.isFinite(count) || count < 1) return null;
  if (!Number.isFinite(blockV) || blockV <= 0) return null;
  if (projectSystemVoltageV == null || !Number.isFinite(projectSystemVoltageV) || projectSystemVoltageV <= 0) {
    return null;
  }
  const stringV = Math.round(count * blockV);
  if (stringV === projectSystemVoltageV) return null;
  return `String: ${count} × ${blockV} V = ${stringV} V nominal. ` +
    `Project system voltage: ${projectSystemVoltageV} V. Clearances are assessed at ${stringV} V.`;
}
