// @vitest-environment jsdom
/**
 * EBATT-668 Sprint 1 — the Design Studio equipment BOM's Request quotes action
 * and the `equipment_rack` source badge.
 *
 *   1. Presence: the button renders only for an equipment-rack scene AND a
 *      project id; it is absent without either.
 *   2. POST body: a click posts one `/api/v1/quotes` request whose source is a
 *      parseable `equipment_rack` payload for that project, with no price on
 *      any line, and redirects to `/quotes/new?draftId=…` on 201.
 *   3. Badge: an `equipment_rack` source card reads "Equipment rack" and an
 *      unknown type still falls back to "Manual Entry".
 *
 * The equipment scene helper is copied from equipment-bom.test.tsx (that file
 * must stay unchanged) rather than exported from it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import BomPanel from "../BomPanel";
import QuoteSourceCard from "@/components/quotes/QuoteSourceCard";
import { bridgeEquipmentElevationToScene } from "@/lib/3d/equipment-scene-bridge";
import {
  buildEquipmentRfqSourceData,
  parseEquipmentRfqSourceData,
  serializeEquipmentRfqSourceData,
} from "@/lib/quotes/equipment-rfq";
import type { SceneData } from "@/lib/3d/scene-types";
import type { LayoutCandidate } from "@/lib/spatial/types";
import type { RackDataGap, RackSlot } from "@/lib/calculations/shared/ru-slotting-types";
import { G1_SLOTS, makeElevation, P, ROWS } from "./equipment-rack-fixtures";

const pushMock = vi.hoisted(() => ({ value: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock.value,
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

const PROJECT_ID = "3f2b8c1e-9a4d-4e6f-8b7c-1d2e3f4a5b6c";

/** Same candidate/analysis literals as equipment-bom.test.tsx's helper. */
function equipmentScene(profileId: string, slots: RackSlot[], freeRu: number, gaps: RackDataGap[] = []): SceneData {
  const candidate: LayoutCandidate = {
    id: "layout-eq-1", arrangement: "LINEAR",
    positions: [{ x: 1, y: 1, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 }],
    rackCount: 1, requestedCount: 1, batteriesPerRow: 1,
    scores: { spaceUtilization: 0.1, accessibility: 1, compliance: 1, composite: 0.64 },
    effectiveRackWidth: 0.6, effectiveRackDepth: 0.45, violations: [], isValid: true,
  };
  return bridgeEquipmentElevationToScene(
    candidate, { length: 8, width: 6, height: 3 }, { ...makeElevation(profileId, slots, freeRu), dataGaps: gaps },
    P(profileId), ROWS,
    { aspectRatio: 1.33, totalArea: 48, usableArea: 40, recommendedArrangement: "LINEAR", maxBatteryCount: 20 },
  );
}

const eqScene = (): SceneData => equipmentScene("wall-12u-600", G1_SLOTS, 8);

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  pushMock.value.mockReset();
});

describe("EBATT-668 — Request quotes in the studio BOM", () => {
  it("should render the button only for an equipment rack with a project id", () => {
    const withProject = render(<BomPanel sceneData={eqScene()} projectId={PROJECT_ID} />);
    const button = withProject.getByTestId("bom-request-quotes");
    expect(button).toHaveTextContent("Request quotes");
    withProject.unmount();

    const noProjectProp = render(<BomPanel sceneData={eqScene()} />);
    expect(noProjectProp.queryByTestId("bom-request-quotes")).toBeNull();
    noProjectProp.unmount();

    const nullProject = render(<BomPanel sceneData={eqScene()} projectId={null} />);
    expect(nullProject.queryByTestId("bom-request-quotes")).toBeNull();
    nullProject.unmount();

    const noRack = render(<BomPanel sceneData={{ ...eqScene(), equipmentRack: undefined }} projectId={PROJECT_ID} />);
    expect(noRack.queryByTestId("bom-request-quotes")).toBeNull();
  });

  it("should POST one price-free equipment_rack source for the project and redirect on 201", async () => {
    const pending = deferred<{ ok: boolean; status: number; json: () => Promise<unknown> }>();
    const fetchMock = vi.fn(() => pending.promise);
    vi.stubGlobal("fetch", fetchMock);

    const { getByTestId } = render(<BomPanel sceneData={eqScene()} projectId={PROJECT_ID} />);
    fireEvent.click(getByTestId("bom-request-quotes"));

    expect(getByTestId("bom-request-quotes")).toHaveTextContent("Requesting…");
    expect(getByTestId("bom-request-quotes")).toBeDisabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/v1/quotes");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");

    const body = JSON.parse(String(init.body)) as {
      sourceType: string;
      projectId: string;
      sourceDataJson: string;
    };
    expect(body.sourceType).toBe("equipment_rack");
    expect(body.projectId).toBe(PROJECT_ID);

    const parsed = parseEquipmentRfqSourceData(body.sourceDataJson);
    expect(parsed).not.toBeNull();
    expect(parsed!.projectId).toBe(PROJECT_ID);
    expect(parsed!.lines).toEqual(buildEquipmentRfqSourceData(eqScene(), PROJECT_ID)!.lines);
    expect(parsed!.lines.every((line) => line.indicative.unitPriceMinor === null)).toBe(true);

    pending.resolve({ ok: true, status: 201, json: async () => ({ result: { id: "rfq-1" } }) });
    await waitFor(() => expect(pushMock.value).toHaveBeenCalledWith("/quotes/new?draftId=rfq-1"));
  });

  it("should show the envelope message when the request is rejected", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 400,
      json: async () => ({ error: { message: "Project is not valid" } }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const { getByTestId, getByRole } = render(<BomPanel sceneData={eqScene()} projectId={PROJECT_ID} />);
    fireEvent.click(getByTestId("bom-request-quotes"));

    await waitFor(() => expect(getByRole("alert")).toHaveTextContent("Project is not valid"));
    expect(pushMock.value).not.toHaveBeenCalled();
  });

  it("should label an equipment_rack source card and keep the Manual Entry fallback", () => {
    const source = buildEquipmentRfqSourceData(eqScene(), PROJECT_ID)!;

    const equipment = render(
      <QuoteSourceCard sourceType="equipment_rack" sourceDataJson={serializeEquipmentRfqSourceData(source)} />,
    );
    expect(equipment.getByText("Equipment rack")).toBeInTheDocument();
    equipment.unmount();

    const unknown = render(<QuoteSourceCard sourceType="something_else" sourceDataJson={null} />);
    expect(unknown.getByText("Manual Entry")).toBeInTheDocument();
  });
});
