import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

describe("PWA manifest.json", () => {
  const manifestPath = join(process.cwd(), "public", "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));

  it("should have required PWA fields", () => {
    expect(manifest.name).toBeDefined();
    expect(manifest.short_name).toBeDefined();
    expect(manifest.start_url).toBe("/");
    expect(manifest.display).toBe("standalone");
    expect(manifest.background_color).toBeDefined();
    expect(manifest.theme_color).toBeDefined();
  });

  it("should have icons with required sizes", () => {
    expect(manifest.icons).toBeInstanceOf(Array);
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);

    const sizes = manifest.icons.map((icon: { sizes: string }) => icon.sizes);
    expect(sizes).toContain("192x192");
    expect(sizes).toContain("512x512");
  });

  it("should have valid icon paths", () => {
    for (const icon of manifest.icons) {
      expect(icon.src).toMatch(/^\/icons\/icon-\d+x\d+\.png$/);
      expect(icon.type).toBe("image/png");
    }
  });

  it("should use dark theme colors matching the app", () => {
    // slate-950 for background
    expect(manifest.background_color).toBe("#020617");
    // slate-900 for theme
    expect(manifest.theme_color).toBe("#0f172a");
  });
});

describe("Touch target compliance", () => {
  const MIN_TOUCH_TARGET = 44;

  it("should document the minimum touch target requirement", () => {
    // Touch target minimum per WCAG 2.5.8 and Apple HIG
    expect(MIN_TOUCH_TARGET).toBe(44);
  });

  it("should have Tailwind classes for min-h-[44px] in Header mobile nav", () => {
    const headerPath = join(process.cwd(), "src", "components", "layout", "LegacyHeader.tsx");
    const content = readFileSync(headerPath, "utf-8");

    // Hamburger button should have 44px minimum
    expect(content).toContain("min-h-[44px]");
    expect(content).toContain("min-w-[44px]");

    // Mobile nav links should have py-3 and min-h-[44px]
    const mobileNavMatches = content.match(/block px-3 py-3 min-h-\[44px\]/g);
    expect(mobileNavMatches).not.toBeNull();
    expect(mobileNavMatches!.length).toBeGreaterThanOrEqual(6);
  });

  it("should have 44px minimum on AI chat send/stop buttons", () => {
    // BatteryAssistant.tsx is now a flag-router (Sprint 1a); implementation is in LegacyBatteryAssistant.tsx
    const chatPath = join(process.cwd(), "src", "components", "ai", "LegacyBatteryAssistant.tsx");
    const content = readFileSync(chatPath, "utf-8");

    // Both send and stop buttons should have min-h-[44px] min-w-[44px]
    const minHeightMatches = content.match(/min-h-\[44px\] min-w-\[44px\]/g);
    expect(minHeightMatches).not.toBeNull();
    expect(minHeightMatches!.length).toBeGreaterThanOrEqual(2);
  });
});

describe("iOS Safari parallax fallback", () => {
  it("should use absolute positioning on mobile and fixed on desktop", () => {
    const pagePath = join(process.cwd(), "src", "app", "LegacyHomePage.tsx");
    const content = readFileSync(pagePath, "utf-8");

    // Should have responsive positioning: absolute on mobile, fixed on md+
    expect(content).toContain("absolute md:fixed");
  });

  it("should use matching positioning for EnergyEffects container", () => {
    const effectsPath = join(
      process.cwd(),
      "src",
      "components",
      "landing",
      "EnergyEffects.tsx"
    );
    const content = readFileSync(effectsPath, "utf-8");

    expect(content).toContain("absolute md:fixed");
  });
});

describe("AI chat textarea auto-resize", () => {
  // BatteryAssistant.tsx is now a flag-router (EBATT-COSMIC-005 Sprint 1a).
  // The textarea implementation lives in LegacyBatteryAssistant.tsx.
  it("should have textareaRef and autoResizeTextarea in BatteryAssistant", () => {
    const chatPath = join(process.cwd(), "src", "components", "ai", "LegacyBatteryAssistant.tsx");
    const content = readFileSync(chatPath, "utf-8");

    expect(content).toContain("textareaRef");
    expect(content).toContain("autoResizeTextarea");
    expect(content).toContain("ref={textareaRef}");
  });

  it("should cap textarea max height at 200px", () => {
    const chatPath = join(process.cwd(), "src", "components", "ai", "LegacyBatteryAssistant.tsx");
    const content = readFileSync(chatPath, "utf-8");

    expect(content).toContain("maxHeight: \"200px\"");
    expect(content).toContain("MAX_HEIGHT = 200");
  });

  it("should reset textarea height on submit", () => {
    const chatPath = join(process.cwd(), "src", "components", "ai", "LegacyBatteryAssistant.tsx");
    const content = readFileSync(chatPath, "utf-8");

    // After clearing input, should reset height
    expect(content).toContain("textareaRef.current.style.height = \"auto\"");
  });
});

describe("Room Layout SVG touch support", () => {
  it("should have onClick handler and selectedRack state", () => {
    const svgPath = join(
      process.cwd(),
      "src",
      "components",
      "spatial",
      "RoomLayoutSVG.tsx"
    );
    const content = readFileSync(svgPath, "utf-8");

    expect(content).toContain("selectedRack");
    expect(content).toContain("setSelectedRack");
    expect(content).toContain("onClick");
    expect(content).toContain("cursor: \"pointer\"");
  });

  it("should render selected rack info panel", () => {
    const svgPath = join(
      process.cwd(),
      "src",
      "components",
      "spatial",
      "RoomLayoutSVG.tsx"
    );
    const content = readFileSync(svgPath, "utf-8");

    // Should show position, compliance status, and violations for selected rack
    expect(content).toContain("Selected rack info panel");
    expect(content).toContain("Close rack info");
    expect(content).toContain("Position:");
    expect(content).toContain("Compliant");
  });

  it("should toggle selection on repeated click", () => {
    const svgPath = join(
      process.cwd(),
      "src",
      "components",
      "spatial",
      "RoomLayoutSVG.tsx"
    );
    const content = readFileSync(svgPath, "utf-8");

    // onClick should toggle: if already selected, deselect
    expect(content).toContain("selectedRack === pos.rackIndex ? null : pos.rackIndex");
  });
});

describe("Layout metadata", () => {
  it("should export viewport config", () => {
    const layoutPath = join(process.cwd(), "src", "app", "layout.tsx");
    const content = readFileSync(layoutPath, "utf-8");

    expect(content).toContain("export const viewport: Viewport");
    expect(content).toContain("width: \"device-width\"");
    expect(content).toContain("initialScale: 1");
    expect(content).toContain("themeColor: \"#0f172a\"");
  });

  it("should reference manifest.json in metadata", () => {
    const layoutPath = join(process.cwd(), "src", "app", "layout.tsx");
    const content = readFileSync(layoutPath, "utf-8");

    expect(content).toContain("manifest: \"/manifest.json\"");
  });

  it("should have apple web app configuration", () => {
    const layoutPath = join(process.cwd(), "src", "app", "layout.tsx");
    const content = readFileSync(layoutPath, "utf-8");

    expect(content).toContain("appleWebApp");
    expect(content).toContain("capable: true");
    expect(content).toContain("black-translucent");
  });
});
