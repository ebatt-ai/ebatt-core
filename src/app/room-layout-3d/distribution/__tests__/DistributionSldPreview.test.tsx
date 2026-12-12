// @vitest-environment jsdom
/**
 * EBATT-633 Sprint 2 (spec §5 S2): the SLD preview model and the component that draws it. One test id per bus,
 * string and device, the layout's labels and nothing else, y flipped for SVG.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { sldPreviewModel, SLD_TEST_ID } from "@/lib/distribution/sld-preview-model";
import { layoutTopologySld, SLD_LEVEL_Y } from "@/lib/distribution/sld-topology-layout";
import { topologyDevices } from "@/lib/distribution/topology-bom";
import { STARTER_TOPOLOGY } from "@/lib/distribution/topology-edit";
import type { DistributionTopology } from "@/lib/distribution/topology-schema";
import { TWO_STRING_TWO_BUS as T } from "@/lib/distribution/fixtures/two-string-two-bus";
import { DistributionSldPreview, SLD_PREVIEW_PX_PER_MM } from "../DistributionSldPreview";

afterEach(cleanup);

/** Redeclared from scripts/verify-ebatt-627-distswmodel.ts:51 (a script, not an export). */
const CLAIM_WORDS = /coordinat|complian|fault|short-circuit|prospective/i;
const KA_FIGURE = /\d\s*kA\b/;

const EXPECTED_IDS = [
  "dist-sld-bus-B1", "dist-sld-bus-B2", "dist-sld-string-S1", "dist-sld-string-S2",
  "dist-sld-device-S1-isolator", "dist-sld-device-S1-fuse", "dist-sld-device-S2-isolator",
  "dist-sld-device-S2-breaker", "dist-sld-device-T1-bus_tie", "dist-sld-device-K1-lvd",
  "dist-sld-device-C1-changeover", "dist-sld-device-F1-fuse", "dist-sld-device-F2-distribution",
  "dist-sld-device-F3-breaker",
];

const modelOf = (t: DistributionTopology): NonNullable<ReturnType<typeof sldPreviewModel>> => {
  const m = sldPreviewModel(t);
  if (!m) throw new Error("expected a schema-valid topology");
  return m;
};
const testIdsOf = (t: DistributionTopology): string[] =>
  modelOf(t).labels.flatMap((l) => (l.testId ? [l.testId] : []));

describe("sldPreviewModel", () => {
  it("should give one distinct test id per bus, string and device of the fixture", () => {
    const ids = testIdsOf(T);
    const count = (prefix: string): number => ids.filter((id) => id.startsWith(prefix)).length;
    expect(count(SLD_TEST_ID.bus)).toBe(T.buses.length);
    expect(count(SLD_TEST_ID.string)).toBe(T.strings.length);
    expect(count(SLD_TEST_ID.device)).toBe(topologyDevices(T).length);
    expect([count(SLD_TEST_ID.bus), count(SLD_TEST_ID.string), count(SLD_TEST_ID.device)]).toEqual([2, 2, 10]);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual([...EXPECTED_IDS].sort());
  });

  it("should map the layout one to one with y flipped and add no text", () => {
    const m = modelOf(T);
    const L = layoutTopologySld(T);
    const e = L.extentsMm;
    expect(m.labels.map((l) => l.text)).toEqual(L.labels.map((l) => l.text));
    expect(m.viewBox).toBe(`${e.x} ${-(e.y + e.h)} ${e.w} ${e.h}`);
    expect([m.widthMm, m.heightMm]).toEqual([e.w, e.h]);
    expect(m.rects).toHaveLength(L.rects.length);
    expect(m.polylines).toHaveLength(L.polylines.length);
    expect(m.rects[0].y).toBe(-(L.rects[0].y + L.rects[0].h));
    expect(m.polylines[0].points).toBe(L.polylines[0].points.map((q) => `${q.x},${-q.y}`).join(" "));
    m.labels.forEach((l, i) => expect(l.y).toBe(-L.labels[i].at.y));
  });

  it("should give a feeder's device label its id and skip a load label with the same text", () => {
    const [f1, ...rest] = T.feeders;
    const t: DistributionTopology = { ...T, feeders: [{ ...f1, load: "Fuse" }, ...rest] };
    const labels = modelOf(t).labels;
    const tagged = labels.filter((l) => l.testId === "dist-sld-device-F1-fuse");
    expect(tagged).toHaveLength(1);
    expect(tagged[0].y).toBe(-SLD_LEVEL_Y.feeder);
    const load = labels.find((l) => l.y === -SLD_LEVEL_Y.load && l.text === "F1 Fuse");
    expect(load).toBeDefined();
    expect("testId" in (load ?? {})).toBe(false);
  });

  it("should return null for a topology that fails the schema, and the component renders nothing", () => {
    const bad: DistributionTopology = { ...STARTER_TOPOLOGY, strings: [{ id: "S1", bus: "B9" }] };
    expect(sldPreviewModel(bad)).toBeNull();
    const { container } = render(<DistributionSldPreview topology={bad} />);
    expect(container.innerHTML).toBe("");
  });
});

describe("DistributionSldPreview", () => {
  it("should render exactly the model's test ids and labels, with no transform and no claim words", () => {
    const m = modelOf(T);
    const { container, getByTestId } = render(<DistributionSldPreview topology={T} />);
    const svg = getByTestId(SLD_TEST_ID.svg);
    const rendered = [...svg.querySelectorAll("[data-testid]")].map((n) => n.getAttribute("data-testid"));
    expect(rendered.sort()).toEqual(testIdsOf(T).sort());
    expect(svg.textContent).toBe(m.labels.map((l) => l.text).join(""));
    expect(container.querySelectorAll("[transform]")).toHaveLength(0);
    expect(svg.textContent).not.toMatch(CLAIM_WORDS);
    expect(svg.textContent).not.toMatch(KA_FIGURE);
    expect(svg.getAttribute("width")).toBe(String(m.widthMm * SLD_PREVIEW_PX_PER_MM));
  });
});
