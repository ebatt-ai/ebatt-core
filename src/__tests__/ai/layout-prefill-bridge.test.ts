/**
 * Tests for the sessionStorage bridge between AI chat and room layout pages.
 * BUG-FIX-14: AI-generated suggestNextActions buttons link to /room-layout
 * without query params. SessionStorage bridge provides fallback data.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const LAYOUT_PREFILL_KEY = "ebatt:layout-prefill";

const SAMPLE_OPTIMIZE_ARGS = {
  room: { length: 6, width: 4, height: 3 },
  batteryWidth: 0.6,
  batteryDepth: 0.4,
  batteryHeight: 0.2,
  batteryCount: 10,
  systemVoltage: 125,
};

/** Simulate what ToolActionFooter saves to sessionStorage. */
function saveLayoutPrefill(args: Record<string, unknown>): void {
  sessionStorage.setItem(LAYOUT_PREFILL_KEY, JSON.stringify({ ...args, savedAt: Date.now() }));
}

/** Simulate what RoomLayoutClient reads from sessionStorage (2D — meters). */
function readLayoutPrefill2D(): Record<string, string> | null {
  const stored = sessionStorage.getItem(LAYOUT_PREFILL_KEY);
  if (!stored) return null;
  const data = JSON.parse(stored) as Record<string, unknown>;
  if (typeof data.savedAt === "number" && Date.now() - data.savedAt > 30 * 60 * 1000) {
    sessionStorage.removeItem(LAYOUT_PREFILL_KEY);
    return null;
  }
  const result: Record<string, string> = {};
  const room = data.room as Record<string, unknown> | undefined;
  if (room?.length) result.roomLength = String(room.length);
  if (room?.width) result.roomWidth = String(room.width);
  if (room?.height) result.roomHeight = String(room.height);
  if (data.batteryWidth) result.batteryWidth = String(data.batteryWidth);
  if (data.batteryDepth) result.batteryDepth = String(data.batteryDepth);
  if (data.batteryHeight) result.batteryHeight = String(data.batteryHeight);
  if (data.batteryCount) result.batteryCount = String(data.batteryCount);
  if (data.systemVoltage) result.systemVoltage = String(data.systemVoltage);
  sessionStorage.removeItem(LAYOUT_PREFILL_KEY);
  return result;
}

/** Simulate what RoomLayout3DClient reads from sessionStorage (3D — mm conversion). */
function readLayoutPrefill3D(): Record<string, string | number> | null {
  const stored = sessionStorage.getItem(LAYOUT_PREFILL_KEY);
  if (!stored) return null;
  const data = JSON.parse(stored) as Record<string, unknown>;
  if (typeof data.savedAt === "number" && Date.now() - data.savedAt > 30 * 60 * 1000) {
    sessionStorage.removeItem(LAYOUT_PREFILL_KEY);
    return null;
  }
  const result: Record<string, string | number> = {};
  const room = data.room as Record<string, unknown> | undefined;
  if (room?.length) result.roomLength = String(room.length);
  if (room?.width) result.roomWidth = String(room.width);
  if (room?.height) result.roomHeight = String(room.height);
  // Battery dimensions: meters → mm (×1000)
  if (data.batteryWidth) result.batteryWidth = String(Math.round((data.batteryWidth as number) * 1000));
  if (data.batteryDepth) result.batteryDepth = String(Math.round((data.batteryDepth as number) * 1000));
  if (data.batteryHeight) result.batteryHeight = String(Math.round((data.batteryHeight as number) * 1000));
  if (data.batteryCount) result.batteryCount = String(data.batteryCount);
  if (data.systemVoltage) result.systemVoltage = Number(data.systemVoltage);
  sessionStorage.removeItem(LAYOUT_PREFILL_KEY);
  return result;
}

// Mock sessionStorage for Node.js test environment
const store = new Map<string, string>();
const mockSessionStorage = {
  getItem: (key: string): string | null => store.get(key) ?? null,
  setItem: (key: string, value: string): void => { store.set(key, value); },
  removeItem: (key: string): void => { store.delete(key); },
  clear: (): void => { store.clear(); },
  get length(): number { return store.size; },
  key: (_index: number): string | null => null,
};

beforeEach(() => {
  store.clear();
  globalThis.sessionStorage = mockSessionStorage as Storage;
});

describe("Layout prefill bridge (BUG-FIX-14)", () => {
  it("should save optimizeLayout args to sessionStorage", () => {
    saveLayoutPrefill(SAMPLE_OPTIMIZE_ARGS);
    const raw = sessionStorage.getItem(LAYOUT_PREFILL_KEY);
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw!);
    expect(parsed.room.length).toBe(6);
    expect(parsed.batteryWidth).toBe(0.6);
    expect(parsed.savedAt).toBeTypeOf("number");
  });

  it("should read from sessionStorage when no URL params (2D client)", () => {
    saveLayoutPrefill(SAMPLE_OPTIMIZE_ARGS);
    const result = readLayoutPrefill2D();
    expect(result).not.toBeNull();
    expect(result!.roomLength).toBe("6");
    expect(result!.roomWidth).toBe("4");
    expect(result!.batteryWidth).toBe("0.6");
    expect(result!.batteryCount).toBe("10");
    expect(result!.systemVoltage).toBe("125");
  });

  it("should clear sessionStorage after consumption", () => {
    saveLayoutPrefill(SAMPLE_OPTIMIZE_ARGS);
    readLayoutPrefill2D();
    expect(sessionStorage.getItem(LAYOUT_PREFILL_KEY)).toBeNull();
  });

  it("should expire entries older than 30 minutes", () => {
    const oldArgs = { ...SAMPLE_OPTIMIZE_ARGS, savedAt: Date.now() - 31 * 60 * 1000 };
    sessionStorage.setItem(LAYOUT_PREFILL_KEY, JSON.stringify(oldArgs));
    const result = readLayoutPrefill2D();
    expect(result).toBeNull();
    expect(sessionStorage.getItem(LAYOUT_PREFILL_KEY)).toBeNull();
  });

  it("should return null when sessionStorage is empty", () => {
    const result = readLayoutPrefill2D();
    expect(result).toBeNull();
  });

  it("should convert meters to mm for 3D client battery dimensions", () => {
    saveLayoutPrefill(SAMPLE_OPTIMIZE_ARGS);
    const result = readLayoutPrefill3D();
    expect(result).not.toBeNull();
    // Room dimensions stay in meters
    expect(result!.roomLength).toBe("6");
    expect(result!.roomWidth).toBe("4");
    // Battery dimensions converted: 0.6m → 600mm, 0.4m → 400mm, 0.2m → 200mm
    expect(result!.batteryWidth).toBe("600");
    expect(result!.batteryDepth).toBe("400");
    expect(result!.batteryHeight).toBe("200");
    expect(result!.systemVoltage).toBe(125);
  });

  it("should handle fractional mm conversion correctly", () => {
    const args = {
      ...SAMPLE_OPTIMIZE_ARGS,
      batteryWidth: 0.137,
      batteryDepth: 0.228,
      batteryHeight: 0.213,
    };
    saveLayoutPrefill(args);
    const result = readLayoutPrefill3D();
    expect(result).not.toBeNull();
    expect(result!.batteryWidth).toBe("137");
    expect(result!.batteryDepth).toBe("228");
    expect(result!.batteryHeight).toBe("213");
  });
});
