// @vitest-environment jsdom
/**
 * Regression tests for EnergyEffects (BUG-FIX-64, GitHub issue #33).
 *
 * Pin three behaviours of the post-fix component:
 *   T1 mount appends a <script src=p5.js/1.7.0/p5.min.js> to document.head
 *   T2 firing the script's load event (with window.p5 stubbed) constructs p5
 *      with a function (the sketch) exactly once
 *   T3 unmount calls the constructed instance's remove() exactly once
 *
 * These tests fail on the legacy <Script>-based code (no script appears in
 * document.head under jsdom because next/script has no native loader hook
 * here) and pass after the rewrite to direct document.head injection.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("@/components/landing/EnergyEffectsPanel", () => ({
  default: () => React.createElement("div", { "data-testid": "energy-panel-stub" }),
}));

vi.mock("@/components/landing/energy-effects-sketch", () => ({
  createEnergySketch: () => () => {
    /* no-op sketch */
  },
}));

import EnergyEffects from "@/components/landing/EnergyEffects";

const P5_SRC = "https://cdnjs.cloudflare.com/ajax/libs/p5.js/1.7.0/p5.min.js";

function clearP5() {
  delete (window as unknown as { p5?: unknown }).p5;
  document.head
    .querySelectorAll(`script[src="${P5_SRC}"]`)
    .forEach((s) => s.remove());
}

describe("EnergyEffects (BUG-FIX-64)", () => {
  beforeEach(() => {
    clearP5();
  });

  afterEach(() => {
    cleanup();
    clearP5();
    vi.restoreAllMocks();
  });

  it("T1: appends a <script> tag for p5.js to document.head on mount", () => {
    render(React.createElement(EnergyEffects));
    const script = document.head.querySelector(
      `script[src="${P5_SRC}"]`,
    ) as HTMLScriptElement | null;
    expect(script).not.toBeNull();
    expect(script?.src).toContain("p5.js/1.7.0/p5.min.js");
  });

  it("T2: invokes window.p5 with a function once when the script's load event fires", () => {
    const removeMock = vi.fn();
    const p5Stub = vi.fn(function MockP5() {
      return { remove: removeMock };
    }) as unknown as new (s: unknown) => unknown;
    (window as unknown as { p5: unknown }).p5 = p5Stub;

    render(React.createElement(EnergyEffects));

    const script = document.head.querySelector(
      `script[src="${P5_SRC}"]`,
    ) as HTMLScriptElement | null;
    // Script may or may not be present (window.p5 is already defined, so
    // init runs synchronously). Both paths should construct p5 once.
    if (script) {
      script.dispatchEvent(new Event("load"));
    }

    expect(p5Stub).toHaveBeenCalledTimes(1);
    expect(typeof (p5Stub as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe(
      "function",
    );
  });

  it("T3: calls remove() on the p5 instance when the component unmounts", () => {
    const removeMock = vi.fn();
    const p5Stub = vi.fn(function MockP5() {
      return { remove: removeMock };
    }) as unknown as new (s: unknown) => unknown;
    (window as unknown as { p5: unknown }).p5 = p5Stub;

    const { unmount } = render(React.createElement(EnergyEffects));
    unmount();

    expect(removeMock).toHaveBeenCalledTimes(1);
  });
});
