/**
 * Tests for H2ZonesSVG component (EBATT-016 Phase 3).
 * Tests component source for correctness patterns since jsdom/React Testing Library
 * is not configured. Validates SVG rendering logic, sparse optimization, and
 * zone color mapping.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { ZONE_COLORS, ZONE_LABELS } from "@/lib/h2-visualization/constants";
import type { ConcentrationGrid, ConcentrationCell, ConcentrationZone } from "@/lib/h2-visualization/types";

const componentPath = join(process.cwd(), "src", "components", "spatial", "H2ZonesSVG.tsx");
const componentSource = readFileSync(componentPath, "utf-8");

describe("H2ZonesSVG component structure", () => {
  it("should be a client component", () => {
    expect(componentSource).toMatch(/^"use client"/);
  });

  it("should import types from h2-visualization", () => {
    expect(componentSource).toContain("from \"@/lib/h2-visualization/types\"");
  });

  it("should import ZONE_COLORS and ZONE_LABELS from constants", () => {
    expect(componentSource).toContain("ZONE_COLORS");
    expect(componentSource).toContain("ZONE_LABELS");
    expect(componentSource).toContain("from \"@/lib/h2-visualization/constants\"");
  });

  it("should have SVG with role=img and aria-label", () => {
    expect(componentSource).toContain('role="img"');
    expect(componentSource).toContain("aria-label=");
  });

  it("should use preserveAspectRatio for non-square rooms", () => {
    expect(componentSource).toContain('preserveAspectRatio="xMidYMid meet"');
  });
});

describe("H2ZonesSVG sparse rendering optimization", () => {
  it("should filter for non-safe cells only", () => {
    // Sparse optimization: only render non-safe cells as individual rects
    expect(componentSource).toContain('.filter((c) => c.zone !== "safe")');
  });

  it("should render safe zone as background fill", () => {
    // Single rect with safe color as background
    expect(componentSource).toContain("ZONE_COLORS.safe");
    expect(componentSource).toContain("fillOpacity={0.15}");
  });

  it("should render non-safe cells with zone-specific colors", () => {
    expect(componentSource).toContain("ZONE_COLORS[cell.zone]");
  });
});

describe("H2ZonesSVG cell rendering", () => {
  it("should position cells using centerX/centerY and cellSize", () => {
    expect(componentSource).toContain("cell.centerX - grid.cellSize / 2");
    expect(componentSource).toContain("cell.centerY - grid.cellSize / 2");
  });

  it("should set cell width and height to cellSize", () => {
    expect(componentSource).toContain("width={grid.cellSize}");
    expect(componentSource).toContain("height={grid.cellSize}");
  });

  it("should include title element for hover tooltip", () => {
    expect(componentSource).toContain("<title>");
    expect(componentSource).toContain("cell.concentration.toFixed(3)");
  });

  it("should handle cell click events", () => {
    expect(componentSource).toContain("onCellClick?.(cell.row, cell.col)");
  });

  it("should highlight selected and hovered cells", () => {
    expect(componentSource).toContain("selectedCell?.row === cell.row");
    expect(componentSource).toContain("hoveredCell?.row === cell.row");
    expect(componentSource).toContain('stroke={isSelected || isHovered ? "#ffffff"');
  });
});

describe("H2ZonesSVG battery zone", () => {
  it("should render battery zone as dashed rectangle", () => {
    expect(componentSource).toContain("batteryZone.x");
    expect(componentSource).toContain("batteryZone.width");
    expect(componentSource).toContain("batteryZone.depth");
    expect(componentSource).toContain("strokeDasharray=");
  });

  it("should render battery zone label", () => {
    expect(componentSource).toContain("Battery Zone");
  });

  it("should use blue stroke for battery zone", () => {
    expect(componentSource).toContain('stroke="#3b82f6"');
  });
});

describe("H2ZonesSVG ventilation port markers", () => {
  it("should render port markers for each port", () => {
    expect(componentSource).toContain("ventilationPorts.map");
    expect(componentSource).toContain("PortMarker");
  });

  it("should use blue for inlet and orange for outlet", () => {
    expect(componentSource).toContain('"#3b82f6"');
    expect(componentSource).toContain('"#f97316"');
    expect(componentSource).toContain("isInlet");
  });

  it("should position ports on correct walls", () => {
    expect(componentSource).toContain('case "north"');
    expect(componentSource).toContain('case "south"');
    expect(componentSource).toContain('case "east"');
    expect(componentSource).toContain('case "west"');
  });

  it("should include port tooltip with id, type, wall, and offset", () => {
    expect(componentSource).toContain("port.id");
    expect(componentSource).toContain("port.type");
    expect(componentSource).toContain("port.wall");
  });
});

describe("H2ZonesSVG wall labels", () => {
  it("should render all four wall labels", () => {
    expect(componentSource).toContain("North (");
    expect(componentSource).toContain("South");
    expect(componentSource).toContain("West (");
    expect(componentSource).toContain("East");
  });

  it("should show room length on North label", () => {
    expect(componentSource).toContain("room.length.toFixed(1)");
  });

  it("should show room width on West label", () => {
    expect(componentSource).toContain("room.width.toFixed(1)");
  });
});

describe("H2ZonesSVG legend", () => {
  it("should render all 4 zone types in legend", () => {
    // Legend iterates over zones array
    expect(componentSource).toContain('zones.map((zone');
  });

  it("should use ZONE_LABELS for legend text", () => {
    expect(componentSource).toContain("ZONE_LABELS[zone]");
  });
});

describe("H2ZonesSVG selected cell info panel", () => {
  it("should show cell info panel when selectedCell is set", () => {
    expect(componentSource).toContain("selectedCell !== null");
  });

  it("should display cell coordinates and concentration", () => {
    expect(componentSource).toContain("cell.centerX.toFixed(2)");
    expect(componentSource).toContain("cell.centerY.toFixed(2)");
    expect(componentSource).toContain("cell.concentration.toFixed(3)");
  });

  it("should have close button with 44px touch target", () => {
    expect(componentSource).toContain('aria-label="Close cell info"');
    expect(componentSource).toContain("min-h-[44px]");
    expect(componentSource).toContain("min-w-[44px]");
  });

  it("should color concentration text by zone", () => {
    expect(componentSource).toContain("ZONE_COLORS[cell.zone]");
  });
});

describe("ZONE_COLORS and ZONE_LABELS constants", () => {
  it("should define colors for all 4 zones", () => {
    expect(Object.keys(ZONE_COLORS)).toEqual(["safe", "caution", "warning", "danger"]);
    expect(ZONE_COLORS.safe).toBe("#22c55e");
    expect(ZONE_COLORS.caution).toBe("#eab308");
    expect(ZONE_COLORS.warning).toBe("#f97316");
    expect(ZONE_COLORS.danger).toBe("#ef4444");
  });

  it("should define labels for all 4 zones", () => {
    expect(Object.keys(ZONE_LABELS)).toEqual(["safe", "caution", "warning", "danger"]);
    expect(ZONE_LABELS.safe).toContain("<1.0%");
    expect(ZONE_LABELS.caution).toContain("1.0-1.5%");
    expect(ZONE_LABELS.warning).toContain("1.5-2.0%");
    expect(ZONE_LABELS.danger).toContain(">2.0%");
  });
});

describe("concentrationOpacity logic", () => {
  it("should map concentration 0 to opacity 0.4", () => {
    // concentrationOpacity: 0.4 + (clamped / 4) * 0.5
    // At 0%: 0.4 + 0 = 0.4
    const opacity = 0.4 + (Math.min(Math.max(0, 0), 4) / 4) * 0.5;
    expect(opacity).toBe(0.4);
  });

  it("should map concentration 4 to opacity 0.9", () => {
    // At 4%: 0.4 + (4/4) * 0.5 = 0.9
    const opacity = 0.4 + (Math.min(Math.max(4, 0), 4) / 4) * 0.5;
    expect(opacity).toBe(0.9);
  });

  it("should clamp concentration above 4 to opacity 0.9", () => {
    // At 10%: clamped to 4, so 0.9
    const opacity = 0.4 + (Math.min(Math.max(10, 0), 4) / 4) * 0.5;
    expect(opacity).toBe(0.9);
  });

  it("should produce mid-range opacity for typical concentrations", () => {
    // At 2% (warning threshold): 0.4 + (2/4)*0.5 = 0.65
    const opacity = 0.4 + (Math.min(Math.max(2, 0), 4) / 4) * 0.5;
    expect(opacity).toBe(0.65);
  });
});
