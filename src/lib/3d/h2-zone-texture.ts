import { ZONE_COLORS } from "../h2-visualization/constants";
import type { ConcentrationGrid } from "../h2-visualization/types";

/** RGBA texel buffer derived from a concentration grid (one texel per cell). */
export interface ZoneTextureData {
  /** RGBA bytes, length = width * height * 4 (one texel per grid cell). */
  data: Uint8Array;
  /** Texture width  = grid.cols (X / room length). */
  width: number;
  /** Texture height = grid.rows (Y / room width). */
  height: number;
}

/** Parse a `#rrggbb` hex string into 8-bit [r, g, b]. */
function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

/**
 * Build a per-cell zone-coloured RGBA buffer from a concentration grid.
 *
 * Pure and deterministic — no Three.js, no Date.now. Each cell's
 * {@link ConcentrationGrid.cells | zone} is mapped through {@link ZONE_COLORS}
 * and written at row-major texel index `(cell.row * cols + cell.col) * 4`,
 * matching the grid's own `cells[row * cols + col]` ordering. Alpha is opaque
 * (255); plane-level transparency is applied by the overlay material.
 */
export function gridToZoneTexture(grid: ConcentrationGrid): ZoneTextureData {
  const { rows, cols } = grid;
  const data = new Uint8Array(rows * cols * 4);
  for (const cell of grid.cells) {
    const [r, g, b] = hexToRgb(ZONE_COLORS[cell.zone]);
    const i = (cell.row * cols + cell.col) * 4;
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return { data, width: cols, height: rows };
}
