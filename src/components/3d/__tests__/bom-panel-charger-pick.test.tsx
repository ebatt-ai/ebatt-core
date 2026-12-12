// @vitest-environment jsdom
/**
 * EBATT-768 (#689) cases 14-15: the rendered BOM "Charger enclosure" row says which recommendation the
 * enclosure came from and whether the Send-to-Studio choice named it. Rendered from the committed
 * `cabinet-charger-envelope` golden scene, so the row is the one the studio panel shows, not a probe of
 * the functions behind it.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import BomPanel from "../BomPanel";
import type { SceneData } from "@/lib/3d/scene-types";
import goldensJson from "@/lib/3d/__tests__/fixtures/scene-goldens.json";

const goldens = goldensJson as unknown as Record<string, { scene: SceneData }>;
const golden = goldens["cabinet-charger-envelope"].scene;

/** The rendered row whose first cell is the charger category label, else undefined. */
function chargerRow(scene: SceneData): HTMLTableRowElement | undefined {
  const { container } = render(<BomPanel sceneData={scene} />);
  return Array.from(container.querySelectorAll<HTMLTableRowElement>("tbody tr")).find(
    (r) => r.cells[0]?.textContent === "Charger enclosure",
  );
}

afterEach(cleanup);

describe("BomPanel charger row names the pick (EBATT-768)", () => {
  it("should end the charger row with the smallest system sent to the studio when the choice named it (case 14)", () => {
    const envelope = golden.chargerEnvelope;
    expect(envelope).toBeDefined();
    if (!envelope) return;
    const scene: SceneData = { ...golden, chargerEnvelope: { ...envelope, pick: { slot: "smallest", chosen: true } } };
    const row = chargerRow(scene);

    expect(row).toBeDefined();
    expect(row?.cells[1].textContent).toBe("GEN-108V-750AH");
    expect(row?.cells[2].textContent?.trim().endsWith("the smallest system sent to the studio")).toBe(true);
  });

  it("should say the saved result records no Send-to-Studio choice for the unmodified golden scene (case 15)", () => {
    const row = chargerRow(golden);

    expect(row).toBeDefined();
    expect(row?.cells[1].textContent).toBe("GEN-108V-750AH");
    expect(row?.cells[2].textContent?.trim().endsWith("records no Send-to-Studio choice")).toBe(true);
    expect(row?.cells[2].textContent).not.toContain("sent to the studio");
  });
});
