// @vitest-environment jsdom
/**
 * EBATT-308 Sprint 3 — quality-mode + material-preset library pins.
 *
 * Cases 1–4: resolveMaterialProps merge rule — the Engineering-invariance
 * referential identity (Sprint 4 relies on it), the presentation merge,
 * caller-owned `color` survival, and the registry-wide no-color tripwire.
 * Case 5: persistence helpers (donor: generation-core.test.ts T2/T3 —
 * Storage.prototype spies for the throwing path). Case 6: context default
 * without a provider (must NOT throw), provider value, and the constants
 * tripwire Sprint 5's UI depends on (fps-probe.test.ts case-5 precedent).
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { createElement, type ReactElement, type ReactNode } from "react";

import {
  MATERIAL_PRESETS,
  resolveMaterialProps,
  type MaterialFamily,
} from "../material-presets";
import {
  DEFAULT_QUALITY_MODE,
  QUALITY_MODE_STORAGE_KEY,
  readQualityModePref,
  writeQualityModePref,
} from "../quality-mode";
import {
  QualityModeProvider,
  useQualityMode,
} from "@/components/3d/canvas/QualityModeContext";

const FAMILIES = Object.keys(MATERIAL_PRESETS) as MaterialFamily[];

describe("resolveMaterialProps", () => {
  it("should return the caller props object with referential identity in engineering mode for every family", () => {
    const props = { color: "#7f1d1d", roughness: 0.1 };
    for (const family of FAMILIES) {
      expect(resolveMaterialProps("engineering", family, props)).toBe(props);
    }
  });

  it("should return the caller props with referential identity when family is undefined in both modes", () => {
    const props = { color: "grey" };
    expect(resolveMaterialProps("engineering", undefined, props)).toBe(props);
    expect(resolveMaterialProps("presentation", undefined, props)).toBe(props);
    expect(
      resolveMaterialProps("engineering", undefined, undefined),
    ).toBeUndefined();
    expect(
      resolveMaterialProps("presentation", undefined, undefined),
    ).toBeUndefined();
  });

  it("should merge preset params over caller props in presentation mode while caller color survives for every family", () => {
    for (const family of FAMILIES) {
      const props = { color: "#7f1d1d", roughness: 0.99 };
      const merged = resolveMaterialProps("presentation", family, props);
      expect(merged).not.toBe(props);
      expect(merged).toMatchObject(MATERIAL_PRESETS[family]);
      expect(merged?.color).toBe("#7f1d1d");
      expect(merged?.roughness).toBe(MATERIAL_PRESETS[family].roughness);
    }
  });

  it("should never define color in any registry preset (semantic colors stay caller-owned)", () => {
    expect(FAMILIES).toHaveLength(7);
    for (const preset of Object.values(MATERIAL_PRESETS)) {
      expect("color" in preset).toBe(false);
    }
  });
});

describe("quality-mode persistence helpers", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.removeItem(QUALITY_MODE_STORAGE_KEY);
  });

  it("should read engineering for a missing key and for a garbage stored value", () => {
    localStorage.removeItem(QUALITY_MODE_STORAGE_KEY);
    expect(readQualityModePref()).toBe("engineering");
    localStorage.setItem(QUALITY_MODE_STORAGE_KEY, "garbage");
    expect(readQualityModePref()).toBe("engineering");
  });

  it("should round-trip presentation through writeQualityModePref", () => {
    writeQualityModePref("presentation");
    expect(localStorage.getItem(QUALITY_MODE_STORAGE_KEY)).toBe("presentation");
    expect(readQualityModePref()).toBe("presentation");
    writeQualityModePref("engineering");
    expect(readQualityModePref()).toBe("engineering");
  });

  it("should read the default and write without throwing when localStorage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("localStorage unavailable");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("localStorage unavailable");
    });
    expect(readQualityModePref()).toBe("engineering");
    expect(() => writeQualityModePref("presentation")).not.toThrow();
  });
});

describe("QualityModeContext", () => {
  it("should return the engineering default without throwing when no provider is mounted", () => {
    const { result } = renderHook(() => useQualityMode());
    expect(result.current).toBe("engineering");
  });

  it("should return the provided mode inside QualityModeProvider", () => {
    function wrapper(props: { children: ReactNode }): ReactElement {
      return createElement(QualityModeProvider, {
        mode: "presentation",
        children: props.children,
      });
    }
    const { result } = renderHook(() => useQualityMode(), { wrapper });
    expect(result.current).toBe("presentation");
  });
});

describe("quality-mode constants (tripwire for the Sprint 5 UI + runtime specs)", () => {
  it("should export the pinned storage key and engineering default", () => {
    expect(QUALITY_MODE_STORAGE_KEY).toBe("ebatt_studio_quality_mode");
    expect(DEFAULT_QUALITY_MODE).toBe("engineering");
  });
});
