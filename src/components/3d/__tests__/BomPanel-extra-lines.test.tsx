// @vitest-environment jsdom
/**
 * DISTSWUI (EBATT-631) Sprint 4: `BomPanel.extraLines`, the studio topology's device lines (spec §5 S4 cases 1-4).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import BomPanel from "../BomPanel";
import type { SceneData } from "@/lib/3d/scene-types";
import { distributionBomLines, RATINGS_AS_ENTERED_NOTE } from "@/lib/distribution/topology-bom";
import { TWO_STRING_TWO_BUS } from "@/lib/distribution/fixtures/two-string-two-bus";
import goldensJson from "@/lib/3d/__tests__/fixtures/scene-goldens.json";

const goldens = goldensJson as unknown as Record<string, { scene: SceneData }>;
const scene = goldens.rack.scene;
const lines = distributionBomLines(TWO_STRING_TWO_BUS);
const rows = (c: HTMLElement): HTMLTableRowElement[] => Array.from(c.querySelectorAll("tbody tr"));
const totals = (c: HTMLElement): string | undefined => c.querySelector(".grid-cols-4")?.textContent ?? undefined;

afterEach(cleanup);

describe("BomPanel extraLines (EBATT-631)", () => {
  it("should render byte-identical markup and no note when extraLines is absent or empty", () => {
    const without = render(<BomPanel sceneData={scene} />).container.innerHTML;
    cleanup();
    const { container } = render(<BomPanel sceneData={scene} extraLines={[]} />);
    expect(container.innerHTML).toBe(without);
    expect(container.querySelector('[data-testid="bom-distribution-note"]')).toBeNull();
  });

  it("should append the 10 device rows after the scene's rows, as Equipment, with the ratings note", () => {
    const base = rows(render(<BomPanel sceneData={scene} />).container).map((r) => r.textContent);
    cleanup();
    const { container } = render(<BomPanel sceneData={scene} extraLines={lines} />);
    const all = rows(container);
    expect(lines).toHaveLength(10);
    expect(all.slice(0, base.length).map((r) => r.textContent)).toEqual(base);
    const added = all.slice(base.length);
    expect(added.map((r) => r.cells[2].textContent)).toEqual(lines.map((l) => l.description));
    for (const r of added) expect(r.cells[0].textContent).toBe("Equipment");
    expect(container.querySelector('[data-testid="bom-distribution-note"]')?.textContent).toBe(RATINGS_AS_ENTERED_NOTE);
  });

  it("should leave the four summary totals unchanged", () => {
    const before = totals(render(<BomPanel sceneData={scene} />).container);
    cleanup();
    expect(before).toBeTruthy();
    expect(totals(render(<BomPanel sceneData={scene} extraLines={lines} />).container)).toBe(before);
  });

  it("should include every device line in the copied text", () => {
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const { getByTitle } = render(<BomPanel sceneData={scene} extraLines={lines} />);
    fireEvent.click(getByTitle("Copy to clipboard"));
    vi.unstubAllGlobals();
    const text = String(writeText.mock.calls[0]?.[0]);
    for (const l of lines) expect(text).toContain(l.description);
  });
});
