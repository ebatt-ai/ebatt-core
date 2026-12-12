/**
 * Tests for H2 Zones page components (EBATT-016 Phase 3).
 * Tests page wrapper, client component source, and Header nav link.
 * Uses file-reading pattern (no jsdom/React Testing Library).
 */
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "fs";
import { join } from "path";

const basePath = join(process.cwd(), "src");
const pagePath = join(basePath, "app", "h2-zones", "page.tsx");
const clientPath = join(basePath, "app", "h2-zones", "H2ZonesClient.tsx");
const headerPath = join(basePath, "components", "layout", "LegacyHeader.tsx");

describe("H2 Zones page.tsx (server wrapper)", () => {
  const pageSource = readFileSync(pagePath, "utf-8");

  it("should exist", () => {
    expect(existsSync(pagePath)).toBe(true);
  });

  it("should export force-dynamic", () => {
    expect(pageSource).toContain('export const dynamic = "force-dynamic"');
  });

  it("should export metadata with title and description", () => {
    expect(pageSource).toContain("export const metadata");
    expect(pageSource).toContain("H2 Zone Visualization");
  });

  it("should import and render H2ZonesClient", () => {
    expect(pageSource).toContain("H2ZonesClient");
    expect(pageSource).toContain("<H2ZonesClient />");
  });

  it("should NOT have 'use client' directive", () => {
    expect(pageSource).not.toContain('"use client"');
  });
});

describe("H2ZonesClient.tsx (client component)", () => {
  const clientSource = readFileSync(clientPath, "utf-8");

  it("should be a client component", () => {
    expect(clientSource).toMatch(/^"use client"/);
  });

  it("should import H2ZonesSVG component", () => {
    expect(clientSource).toContain("H2ZonesSVG");
    expect(clientSource).toContain("from \"@/components/spatial/H2ZonesSVG\"");
  });

  it("should import types from h2-visualization", () => {
    expect(clientSource).toContain("H2VisualizationResult");
    expect(clientSource).toContain("from \"@/lib/h2-visualization/types\"");
  });

  it("should import ZONE_COLORS from constants", () => {
    expect(clientSource).toContain("ZONE_COLORS");
    expect(clientSource).toContain("from \"@/lib/h2-visualization/constants\"");
  });
});

describe("H2ZonesClient auth pattern (EBATT-207-Sprint2: admin gate removed)", () => {
  const clientSource = readFileSync(clientPath, "utf-8");

  it("should NOT import useAdminAuth hook", () => {
    expect(clientSource).not.toContain("useAdminAuth");
    expect(clientSource).not.toContain("authState");
  });

  it("should NOT contain admin-gate sign-in prompt", () => {
    expect(clientSource).not.toContain("Sign in to use the H2 Zone Visualizer");
    expect(clientSource).not.toContain('href="/auth/signup"');
    expect(clientSource).not.toContain('href="/auth/login"');
  });

  it("should NOT contain Access Denied admin-gate branch", () => {
    expect(clientSource).not.toContain("Access Denied");
    expect(clientSource).not.toContain("do not have admin privileges");
  });
});

describe("H2ZonesClient form inputs", () => {
  const clientSource = readFileSync(clientPath, "utf-8");

  it("should have room dimension fields", () => {
    expect(clientSource).toContain("roomLength");
    expect(clientSource).toContain("roomWidth");
    expect(clientSource).toContain("roomHeight");
  });

  it("should have battery zone fields", () => {
    expect(clientSource).toContain("batteryX");
    expect(clientSource).toContain("batteryY");
    expect(clientSource).toContain("batteryWidth");
    expect(clientSource).toContain("batteryDepth");
  });

  it("should have H2 parameter fields", () => {
    expect(clientSource).toContain("hydrogenRate");
    expect(clientSource).toContain("airChanges");
  });

  it("should have help text for H2 parameters", () => {
    expect(clientSource).toContain("Typical range: 0.001");
    expect(clientSource).toContain("Typical range: 2");
  });

  it("should have default form values", () => {
    expect(clientSource).toContain('roomLength: "10"');
    expect(clientSource).toContain('roomWidth: "8"');
  });
});

describe("H2ZonesClient ventilation ports", () => {
  const clientSource = readFileSync(clientPath, "utf-8");

  it("should have initial default ports (1 outlet, 1 inlet)", () => {
    expect(clientSource).toContain('type: "outlet"');
    expect(clientSource).toContain('type: "inlet"');
  });

  it("should have add port functionality", () => {
    expect(clientSource).toContain("addPort");
    expect(clientSource).toContain("Add Port");
  });

  it("should limit to 4 ports maximum", () => {
    expect(clientSource).toContain("ports.length >= 4");
    expect(clientSource).toContain("ports.length < 4");
  });

  it("should have remove port functionality", () => {
    expect(clientSource).toContain("removePort");
    expect(clientSource).toContain("Trash2");
  });

  it("should prevent removing last port", () => {
    expect(clientSource).toContain("ports.length <= 1");
  });

  it("should have wall dropdown with all 4 walls", () => {
    expect(clientSource).toContain('WALL_OPTIONS');
    expect(clientSource).toContain('"north", "south", "east", "west"');
  });

  it("should have port type selector (inlet/outlet)", () => {
    expect(clientSource).toContain('value="inlet"');
    expect(clientSource).toContain('value="outlet"');
  });
});

describe("H2ZonesClient API call", () => {
  const clientSource = readFileSync(clientPath, "utf-8");

  it("should call correct API endpoint", () => {
    expect(clientSource).toContain('fetch("/api/v1/h2-zones/calculate"');
  });

  it("should use POST method with JSON body", () => {
    expect(clientSource).toContain('method: "POST"');
    expect(clientSource).toContain('"Content-Type": "application/json"');
  });

  it("should send correct request body shape", () => {
    expect(clientSource).toContain("room: { length: roomLength, width: roomWidth, height: roomHeight }");
    expect(clientSource).toContain("batteryZone: { x: batteryX, y: batteryY, width: batteryWidth, depth: batteryDepth }");
    expect(clientSource).toContain("ventilationPorts");
    expect(clientSource).toContain("hydrogenProductionRate: hydrogenRate");
    expect(clientSource).toContain("airChangesPerHour: airChanges");
  });

  it("should read API response from envelope (data.result)", () => {
    // CRITICAL: must read data.result, not data.grid directly
    expect(clientSource).toContain("data.result");
    expect(clientSource).toContain("data.success");
  });

  it("should handle 401 by showing error", () => {
    expect(clientSource).toContain("res.status === 401");
    expect(clientSource).toContain("Session expired");
  });

  it("should handle 429 rate limit", () => {
    expect(clientSource).toContain("res.status === 429");
    expect(clientSource).toContain("Rate limit");
  });

  it("should use cache: no-store and same-origin credentials", () => {
    expect(clientSource).toContain('cache: "no-store"');
    expect(clientSource).toContain('credentials: "same-origin"');
  });
});

describe("H2ZonesClient client-side validation", () => {
  const clientSource = readFileSync(clientPath, "utf-8");

  it("should validate dimensions are positive", () => {
    expect(clientSource).toContain("All dimensions must be positive numbers");
  });

  it("should validate battery zone fits within room", () => {
    expect(clientSource).toContain("batteryX + batteryWidth > roomLength");
    expect(clientSource).toContain("Battery zone must fit within the room dimensions");
  });

  it("should validate H2 params are non-negative", () => {
    expect(clientSource).toContain("hydrogenRate < 0");
    expect(clientSource).toContain("airChanges < 0");
  });
});

describe("H2ZonesClient result display", () => {
  const clientSource = readFileSync(clientPath, "utf-8");

  it("should show compliance badge", () => {
    expect(clientSource).toContain("COMPLIANT");
    expect(clientSource).toContain("NON-COMPLIANT");
    expect(clientSource).toContain("result.isCompliant");
  });

  it("should show zone summary table", () => {
    expect(clientSource).toContain("Zone Summary");
    expect(clientSource).toContain("zoneSummary.map");
    expect(clientSource).toContain("ZoneSummaryRow");
  });

  it("should show concentration statistics", () => {
    expect(clientSource).toContain("Concentration Statistics");
    expect(clientSource).toContain("grid.minConcentration");
    expect(clientSource).toContain("grid.maxConcentration");
  });

  it("should show recommendations", () => {
    expect(clientSource).toContain("Recommendations");
    expect(clientSource).toContain("result.recommendations");
  });

  it("should show loading state", () => {
    expect(clientSource).toContain("Calculating...");
    expect(clientSource).toContain("Calculating concentration zones");
  });

  it("should show empty state before calculation", () => {
    expect(clientSource).toContain("Enter room parameters and click Calculate");
  });

  it("should show error state", () => {
    expect(clientSource).toContain("AlertTriangle");
    expect(clientSource).toContain("{error}");
  });
});

describe("H2ZonesClient cell selection", () => {
  const clientSource = readFileSync(clientPath, "utf-8");

  it("should track selected cell state", () => {
    expect(clientSource).toContain("selectedCell");
    expect(clientSource).toContain("setSelectedCell");
  });

  it("should toggle cell selection on click", () => {
    expect(clientSource).toContain("handleCellClick");
    expect(clientSource).toContain("prev?.row === row && prev?.col === col ? null");
  });

  it("should pass selectedCell and onCellClick to H2ZonesSVG", () => {
    expect(clientSource).toContain("selectedCell={selectedCell}");
    expect(clientSource).toContain("onCellClick={handleCellClick}");
  });
});

// EBATT-255 Sprint 1: the standalone "H2 Zones" nav link (and the 2D/3D layout
// links) were collapsed into a single "Design Studio" link → /design-studio in
// LegacyHeader. /h2-zones still exists as a route (deep-links 308 to the studio),
// but the header no longer carries a dedicated H2 Zones nav item.
describe("Header nav link for Design Studio (EBATT-255 Sprint 1: /h2-zones nav link collapsed into Design Studio)", () => {
  const headerSource = readFileSync(headerPath, "utf-8");

  it("should have desktop Design Studio link", () => {
    expect(headerSource).toContain('href="/design-studio"');
    expect(headerSource).toContain("Design Studio");
  });

  it("should no longer carry a standalone /h2-zones nav link", () => {
    expect(headerSource).not.toContain('href="/h2-zones"');
  });

  it("should use emerald-300 color for Design Studio link", () => {
    expect(headerSource).toContain("text-emerald-300 hover:text-emerald-200");
  });

  it("should have mobile Design Studio link with 44px touch target", () => {
    // Mobile link should have min-h-[44px]
    const mobileLinks = headerSource.match(/design-studio[\s\S]*?min-h-\[44px\]/g);
    expect(mobileLinks).not.toBeNull();
  });

  it("should close mobile menu on Design Studio click", () => {
    // The mobile nav section contains the design-studio link with an onClick handler
    const mobileSection = headerSource.substring(headerSource.indexOf("Mobile Navigation"));
    expect(mobileSection).toContain('href="/design-studio"');
    expect(mobileSection).toContain("setIsMobileMenuOpen(false)");
  });
});
