/**
 * Pure geometry helper for the 3D Battery Room: computes the horizontally
 * centered battery row layout for a single shelf (EBATT-271, GH #228).
 *
 * All inputs and outputs are in meters (the 3D scene operates in meters after
 * `processBatterySystemData` runs `convertSystemToMeters`). The shelf interior
 * is symmetric about X=0, so a centered row splits the unused width evenly on
 * both sides instead of hugging the left wall.
 */

export interface BatteryRowLayoutInput {
  /** cabinet.inner_width (m) — shelf interior width, centred on X=0 */
  innerWidth: number;
  /** battery.width (m) */
  batteryWidth: number;
  /** layout.selected_num_blocks_width — columns per shelf (>= 1) */
  numBlocksWidth: number;
  /** layout.available_width_per_shelf (m) */
  availableWidthPerShelf: number;
  /** clearances.between_blocks (m) — minimum inter-battery gap */
  betweenBlocks: number;
  /** clearances.side (m) — minimum gap to each side wall */
  side: number;
}

export interface BatteryRowLayout {
  /** gap between adjacent batteries (m) */
  spacing: number;
  /** total span of the row (m): N*batteryWidth + (N-1)*spacing */
  rowWidth: number;
  /** per-column battery centre X (m), centred about 0, length === numBlocksWidth */
  xCenters: number[];
  /** true when the centred row + side clearances exceed the shelf interior */
  overflow: boolean;
}

export function computeBatteryRowLayout(
  input: BatteryRowLayoutInput,
): BatteryRowLayout {
  const {
    innerWidth,
    batteryWidth,
    numBlocksWidth,
    availableWidthPerShelf,
    betweenBlocks,
    side,
  } = input;

  const spacing = Math.max(
    betweenBlocks,
    (availableWidthPerShelf - batteryWidth * numBlocksWidth) / numBlocksWidth,
  );

  const rowWidth =
    numBlocksWidth * batteryWidth + (numBlocksWidth - 1) * spacing;

  const xCenters = Array.from(
    { length: numBlocksWidth },
    (_, wIndex) =>
      -rowWidth / 2 + batteryWidth / 2 + wIndex * (batteryWidth + spacing),
  );

  const overflow = rowWidth > innerWidth - 2 * side;

  return { spacing, rowWidth, xCenters, overflow };
}

/**
 * Actual remaining per-side clearance (m) for a centered row, given the
 * computed layout and the shelf interior width. Because the row is centered
 * about X=0, both side gaps are equal: (innerWidth - rowWidth) / 2.
 *
 * Honors the owner's Option-A rule: entered `clearances.side` is a MINIMUM,
 * and this value is >= that minimum whenever the layout fits. When it is
 * LESS than the entered minimum the layout does not fit — which the layout's
 * `overflow` flag already reports.
 */
export function actualSideClearance(
  layout: Pick<BatteryRowLayout, "rowWidth">,
  innerWidth: number,
): number {
  return (innerWidth - layout.rowWidth) / 2;
}
