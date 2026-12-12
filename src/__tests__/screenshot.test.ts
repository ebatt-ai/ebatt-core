import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { buildScreenshotFilename } from "@/lib/3d/screenshot";

describe("buildScreenshotFilename", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-01T12:30:45.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("includes preset name when provided", () => {
    const name = buildScreenshotFilename("plan");
    expect(name).toBe("battery-room-plan-2026-03-01T12-30-45.png");
  });

  it("omits preset name when not provided", () => {
    const name = buildScreenshotFilename();
    expect(name).toBe("battery-room-2026-03-01T12-30-45.png");
  });

  it("always ends with .png extension", () => {
    expect(buildScreenshotFilename("front")).toMatch(/\.png$/);
    expect(buildScreenshotFilename()).toMatch(/\.png$/);
  });

  it("sanitizes timestamp characters for filename safety", () => {
    const name = buildScreenshotFilename("side");
    // No colons in the filename (filesystem safe). Only dot is .png extension
    const nameWithoutExtension = name.replace(/\.png$/, "");
    expect(nameWithoutExtension).not.toMatch(/[:.]/);
  });

  it("generates different filenames for different presets", () => {
    const plan = buildScreenshotFilename("plan");
    const front = buildScreenshotFilename("front");
    const side = buildScreenshotFilename("side");
    expect(new Set([plan, front, side]).size).toBe(3);
  });
});
