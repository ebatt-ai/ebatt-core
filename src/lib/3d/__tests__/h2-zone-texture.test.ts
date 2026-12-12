import { describe, it, expect } from "vitest";

import { gridToZoneTexture } from "../h2-zone-texture";
import type {
  ConcentrationCell,
  ConcentrationGrid,
} from "../../h2-visualization/types";

function cell(
  row: number,
  col: number,
  zone: ConcentrationCell["zone"],
): ConcentrationCell {
  return {
    row,
    col,
    centerX: col + 0.5,
    centerY: row + 0.5,
    concentration: 0,
    zone,
  };
}

function makeGrid(
  rows: number,
  cols: number,
  zoneAt: (row: number, col: number) => ConcentrationCell["zone"],
): ConcentrationGrid {
  const cells: ConcentrationCell[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      cells.push(cell(row, col, zoneAt(row, col)));
    }
  }
  return {
    rows,
    cols,
    cellSize: 1,
    cells,
    maxConcentration: 0,
    minConcentration: 0,
  };
}

describe("gridToZoneTexture", () => {
  it("returns a buffer of length cols * rows * 4", () => {
    const grid = makeGrid(3, 4, () => "safe");
    const { data } = gridToZoneTexture(grid);
    expect(data.length).toBe(grid.rows * grid.cols * 4);
    expect(data.length).toBe(3 * 4 * 4);
  });

  it("writes a danger cell as [239, 68, 68, 255] at (row*cols+col)*4", () => {
    // #ef4444 → 239, 68, 68
    const rows = 3;
    const cols = 4;
    const dangerRow = 2;
    const dangerCol = 1;
    const grid = makeGrid(rows, cols, (r, c) =>
      r === dangerRow && c === dangerCol ? "danger" : "safe",
    );
    const { data } = gridToZoneTexture(grid);
    const i = (dangerRow * cols + dangerCol) * 4;
    expect([data[i], data[i + 1], data[i + 2], data[i + 3]]).toEqual([
      239, 68, 68, 255,
    ]);
  });

  it("sets width === grid.cols and height === grid.rows", () => {
    const grid = makeGrid(3, 4, () => "safe");
    const { width, height } = gridToZoneTexture(grid);
    expect(width).toBe(grid.cols);
    expect(height).toBe(grid.rows);
  });
});
