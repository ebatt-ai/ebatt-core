import { afterEach, describe, expect, it } from "vitest";

import {
  CABINET_BASE_OPACITY,
  formatTransparencyMarker,
  nextPanelId,
  OPACITY_EPS,
  type PanelSample,
  readPanels,
  registerPanel,
  summarizeContract,
  summarizePanels,
  TRANSPARENCY_PROBE_QUERY_PARAM,
  TRANSPARENCY_PROBE_VERSION,
  TRANSPARENCY_PROBE_WINDOW_KEY,
  TRANSPARENCY_STATE_MARKER,
  WALKTHROUGH_OPACITY,
  WALKTHROUGH_OPACITY_FACTOR,
} from "../transparency-probe";

/** The registry and the id counter are module state shared across cases, so
 *  every registration is torn down and no case asserts an absolute id. */
const undo: Array<() => void> = [];

function panel(over: Partial<PanelSample> = {}): PanelSample {
  return {
    id: nextPanelId(),
    opacity: WALKTHROUGH_OPACITY,
    transparent: true,
    isTransparent: true,
    shouldBeTransparent: true,
    contract: true,
    initOpacity: CABINET_BASE_OPACITY,
    goal: WALKTHROUGH_OPACITY,
    peak: CABINET_BASE_OPACITY,
    horizontal: "front",
    vertical: "above",
    ...over,
  };
}

function register(sample: PanelSample): () => void {
  const off = registerPanel(sample);
  undo.push(off);
  return off;
}

/** Marker fields other than `samples`, which each case supplies. */
const MARKER_FIELDS = {
  spec: "walkthrough",
  leg: "W6",
  at: "F1",
  handlePresent: true,
  armed: true,
  version: TRANSPARENCY_PROBE_VERSION,
  renders: 7,
  glFrames: 9,
};

afterEach(() => {
  while (undo.length > 0) undo.pop()?.();
  expect(readPanels()).toEqual([]);
});

describe("transparency probe constants (tripwire for Sprints 2-3)", () => {
  it("should pin the window key the Playwright read-back looks up", () => {
    expect(TRANSPARENCY_PROBE_WINDOW_KEY).toBe("__EBATT_TRANSPARENCY_PROBE__");
  });

  it("should pin the query param that arms the probe", () => {
    expect(TRANSPARENCY_PROBE_QUERY_PARAM).toBe("transparencyProbe");
  });

  it("should pin the marker anchor and publish a non-empty version", () => {
    expect(TRANSPARENCY_STATE_MARKER).toBe("[TRANSPARENCY_STATE]");
    expect(TRANSPARENCY_PROBE_VERSION.length).toBeGreaterThan(0);
  });
});

describe("summarizePanels", () => {
  it("should return zeros and empty strings for no samples, never NaN or Infinity", () => {
    const summary = summarizePanels([]);
    expect(summary).toEqual({
      count: 0,
      opacityMin: 0,
      opacityMax: 0,
      atWalkthroughOpacity: 0,
      isTransparentTrue: 0,
      shouldBeTransparentTrue: 0,
      horizontals: "",
      verticals: "",
    });
    const finite = Object.values(summary).every(
      (v) => typeof v !== "number" || Number.isFinite(v),
    );
    expect(finite).toBe(true);
  });

  it("should count samples within OPACITY_EPS of 0.384 and reject those outside it", () => {
    expect(OPACITY_EPS).toBe(0.005);
    const summary = summarizePanels([
      panel({ opacity: WALKTHROUGH_OPACITY }),
      panel({ opacity: 0.96 }),
      panel({ opacity: WALKTHROUGH_OPACITY + 0.004 }),
      panel({ opacity: WALKTHROUGH_OPACITY + 0.02 }),
    ]);
    expect(summary.count).toBe(4);
    expect(summary.atWalkthroughOpacity).toBe(2);
    expect(summary.opacityMin).toBeCloseTo(0.384, 6);
    expect(summary.opacityMax).toBeCloseTo(0.96, 6);
  });
});

describe("formatTransparencyMarker", () => {
  it("should emit one line of space-free key=value tokens that round-trip", () => {
    const line = formatTransparencyMarker({
      ...MARKER_FIELDS,
      samples: [
        panel({ horizontal: "back" }),
        panel({
          opacity: 0.96,
          isTransparent: false,
          shouldBeTransparent: false,
        }),
      ],
    });
    expect(line).toBe(
      "[TRANSPARENCY_STATE] spec=walkthrough leg=W6 at=F1 handle=true " +
        "armed=true version=EBATT-385.4 renders=7 glFrames=9 panels=2 " +
        "opacity=0.3840/0.9600 at384=1 isTransparent=1 shouldBe=1 " +
        "horiz=back,front vert=above " +
        "cn=2 cinit=0.9600/0.9600 cgoalT=1/0/0/0/0 cpeak1=0",
    );
    expect(line).not.toContain("\n");
    const body = line.slice(TRANSPARENCY_STATE_MARKER.length).trim();
    for (const token of body.split(" ")) {
      expect(token).toMatch(/^[^\s=]+=[^\s]*$/);
    }
    expect(Number.parseInt(/renders=(\d+)/.exec(line)![1], 10)).toBe(7);
    expect(Number.parseInt(/glFrames=(\d+)/.exec(line)![1], 10)).toBe(9);
    expect(Number.parseFloat(/opacity=([\d.]+)/.exec(line)![1])).toBeCloseTo(
      0.384,
      4,
    );
  });

  it("should emit a dash rather than an empty value when no panel is registered", () => {
    const line = formatTransparencyMarker({ ...MARKER_FIELDS, samples: [] });
    expect(line).toContain("panels=0 opacity=0.0000/0.0000");
    expect(line).toContain(
      "horiz=- vert=- cn=0 cinit=0.0000/0.0000 cgoalT=0/0/0/0/0 cpeak1=0",
    );
    expect(line).not.toContain("NaN");
    expect(line).not.toContain("Infinity");
  });
});

describe("registry lifecycle", () => {
  it("should unregister exactly its own sample and stay idempotent", () => {
    const a = panel();
    const b = panel();
    const offA = register(a);
    register(b);
    expect(readPanels()).toHaveLength(2);
    offA();
    expect(readPanels().map((p) => p.id)).toEqual([b.id]);
    offA();
    expect(readPanels().map((p) => p.id)).toEqual([b.id]);
    const c = panel();
    register(c);
    offA();
    expect(readPanels().map((p) => p.id)).toEqual([b.id, c.id]);
  });

  it("should hand out strictly increasing panel ids", () => {
    const first = nextPanelId();
    const second = nextPanelId();
    expect(second).toBeGreaterThan(first);
    expect(nextPanelId()).toBeGreaterThan(second);
  });
});

/** EBATT-385. The instrument's own tripwire. A builder that "fixes" a failing
 *  string assertion by trimming the appended tokens would silently destroy the
 *  discrimination this census exists to provide, so it is pinned separately. */
describe("contract-population census", () => {
  it("should census contract panels by bind value and spring target", () => {
    const c = summarizeContract([
      // goal corrupted to 1 on a healthy bind — the row-8 defect
      panel({ initOpacity: 0.96, goal: 1, peak: 1, isTransparent: true }),
      // healthy: still heading for the walk-through target
      panel({ initOpacity: 0.96, goal: WALKTHROUGH_OPACITY, peak: 0.976 }),
      // bad bind: latched a material at 1.0, so its transparent goal is 0.4
      panel({ initOpacity: 1, goal: WALKTHROUGH_OPACITY_FACTOR, peak: 1 }),
      // edge flap: the last start was the opaque one
      panel({ initOpacity: 0.96, goal: CABINET_BASE_OPACITY, peak: 0.96 }),
      // never edged: excluded from the histogram, still counted in `cn`
      panel({ initOpacity: 0.96, goal: 1, peak: 0.96, isTransparent: false }),
      // no transparency contract: excluded from the census entirely
      panel({ contract: false, initOpacity: 0.96, goal: 1, peak: 1 }),
    ]);
    expect(c.count).toBe(5);
    expect(c.initMin).toBeCloseTo(0.96, 6);
    expect(c.initMax).toBeCloseTo(1, 6);
    expect(c.goalBuckets).toBe("1/1/1/1/0");
    expect(c.atOne).toBe(2);
  });
});
