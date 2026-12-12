// @vitest-environment jsdom
/**
 * EBATT-672 Sprint 3 — the upgrade modal uses the persisted compose input (§5 tests 8-9).
 *
 * `producer-dispatch` and `source-state-resolver` are mocked so the assertions are about which
 * `sourceState` the modal hands the dispatcher, not about rendering. The real
 * `drawing-compose-client` talks to a fetch router; the compose-input match MUST come before the
 * generic `/api/v1/projects/` branch or the GET would receive the project fixture (no
 * `composeInput`) and silently exercise only the legacy path.
 */
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

interface ProducerInputArg {
  docType: string;
  sourceState: unknown;
  pro: boolean;
  project: unknown;
  user: unknown;
}

const h = vi.hoisted(() => ({
  produce: vi.fn(async (_input: ProducerInputArg) => new Uint8Array([37, 80, 68, 70])),
  // EBATT-719 Sprint 3: the modal now passes a FOURTH argument (the battery review
  // state). A one-parameter vi.fn makes `h.resolve.mock.calls[i][3]` a TS2493 tuple
  // error that vitest never reports, so the signature is widened here FIRST
  // (pipeline-lessons: don't infer a mock's call-tuple type from a parameterless fn).
  resolve: vi.fn(
    (docType: string, _ctx?: unknown, _draft?: unknown, _status?: unknown) => ({
      legacy: docType,
    }),
  ),
}));

vi.mock("@/lib/packages/producer-dispatch", () => ({
  producePDFForDocType: h.produce,
  hasProducerForDocType: () => true,
}));

vi.mock("@/lib/packages/source-state-resolver", () => ({
  resolveSourceStateForDocType: h.resolve,
}));

import { PackageUpgradeModal } from "@/components/packages/PackageUpgradeModal";

const COMPOSE_INPUT = { systemData: {}, room: {}, electrical: {} };

function draft(id: string, docType: string) {
  return {
    id,
    currentStatus: "S0",
    docType,
    docNumber: `P1-${docType}-001`,
    title: `${docType} draft`,
  };
}

type ComposeMode = "ok" | "404";

interface MockOpts {
  /** EBATT-719: the project's selected battery; default null (no battery read). */
  batteryId?: string | null;
}

function installFetchMock(
  compose: ComposeMode,
  drafts: ReturnType<typeof draft>[],
  opts: MockOpts = {},
) {
  const json = (body: unknown, status = 200) =>
    ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    }) as unknown as Response;

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    // Compose-input FIRST: it also contains `/api/v1/projects/`.
    if (url.includes("/drawings/compose-input")) {
      if (compose === "ok") {
        return json({ success: true, result: { composeInput: COMPOSE_INPUT, inputsHash: "h1" } });
      }
      return json({ success: false, error: { type: "validation_error", message: "No persisted drawing input" } }, 404);
    }
    // EBATT-719: the review-status read at upgrade time.
    if (url.includes("/api/v1/batteries/")) {
      return json({ success: true, result: { battery: { review_status: "unreviewed" } } });
    }
    if (url.includes("/api/v1/projects/")) {
      return json({
        success: true,
        result: {
          project: {
            id: "p1",
            name: "Test Project",
            chemistryPreference: "VRLA",
            systemVoltageV: 48,
            backupTimeMinutes: 60,
            selectedBattery:
              opts.batteryId === undefined || opts.batteryId === null
                ? null
                : { batteryId: opts.batteryId },
            ieee485Result: null,
            h2VentResult: null,
            roomDimensions: null,
            cabinetPlacements: [],
            layoutArtifacts: {},
            hybridSelectedDesign: null,
            selectedQuoteId: null,
          },
        },
      });
    }
    if (url.includes("/api/v1/doc-register?projectId")) {
      return json({ success: true, result: { documents: drafts, count: drafts.length } });
    }
    if (url.includes("/api/v1/packages/upgrade")) {
      // Mirrors packageUpgradeRequestSchema `items.min(1)` (schemas.ts): an empty batch is a 400.
      const posted = JSON.parse(String(init?.body ?? "{}")) as { items?: unknown[] };
      if ((posted.items ?? []).length === 0) {
        return json({ success: false, error: { type: "validation_error", message: "Invalid upgrade payload" } }, 400);
      }
      return json(
        {
          success: true,
          result: {
            purchaseId: 7,
            creditsDeducted: 3,
            items: drafts.map((d) => ({
              docRegisterId: d.id,
              versionId: `v-${d.id}`,
              revisionLetter: "B",
              docNumber: d.docNumber,
              sha256: "a".repeat(64),
            })),
            zipDownloadUrl: "/api/v1/packages/7/download?token=t",
            zipDownloadToken: "t",
            regenerationExpiresAt: "2026-12-09T00:00:00Z",
          },
        },
        201,
      );
    }
    return json({ success: false }, 404);
  });

  global.fetch = fetchMock as unknown as typeof global.fetch;
  return fetchMock;
}

function composeCalls(fetchMock: ReturnType<typeof vi.fn>): number {
  return fetchMock.mock.calls.filter((c) =>
    String(c[0] instanceof URL ? (c[0] as URL).toString() : c[0]).includes("/drawings/compose-input"),
  ).length;
}

function batteryCalls(fetchMock: ReturnType<typeof vi.fn>): number {
  return fetchMock.mock.calls.filter((c) =>
    String(c[0] instanceof URL ? (c[0] as URL).toString() : c[0]).includes("/api/v1/batteries/"),
  ).length;
}

beforeEach(() => {
  h.produce.mockClear();
  h.resolve.mockClear();
  h.resolve.mockImplementation((docType: string) => ({ legacy: docType }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("PackageUpgradeModal — composed drawings (EBATT-672)", () => {
  it("test 8 — FLOOR gets the compose input, INSTALL gets the resolver output, one GET", async () => {
    const fetchMock = installFetchMock("ok", [draft("d-floor", "FLOOR"), draft("d-install", "INSTALL")]);
    render(
      <PackageUpgradeModal open onClose={vi.fn()} activeProjectId="p1" creditsRemaining={10} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Upgrade — 3 credits/ }));

    await waitFor(() => expect(h.produce).toHaveBeenCalledTimes(2));

    const calls = h.produce.mock.calls.map((c) => c[0] as { docType: string; sourceState: unknown });
    const floor = calls.find((c) => c.docType === "FLOOR");
    const install = calls.find((c) => c.docType === "INSTALL");
    expect(floor?.sourceState).toBe(COMPOSE_INPUT);
    expect(install?.sourceState).toEqual({ legacy: "INSTALL" });
    expect(composeCalls(fetchMock)).toBe(1);

    await waitFor(() =>
      expect(document.body.textContent).toContain("Upgraded to Pro"),
    );
  });

  it("test 9a — INSTALL-only drafts never call the compose GET", async () => {
    const fetchMock = installFetchMock("ok", [draft("d-install", "INSTALL")]);
    render(
      <PackageUpgradeModal open onClose={vi.fn()} activeProjectId="p1" creditsRemaining={10} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Upgrade — 3 credits/ }));

    await waitFor(() => expect(h.produce).toHaveBeenCalledTimes(1));
    expect(composeCalls(fetchMock)).toBe(0);
    const call = h.produce.mock.calls[0][0] as { sourceState: unknown };
    expect(call.sourceState).toEqual({ legacy: "INSTALL" });
  });

  it("test 9b — a 404 for FLOOR falls back to the resolver and the upgrade still POSTs", async () => {
    const fetchMock = installFetchMock("404", [draft("d-floor", "FLOOR")]);
    render(
      <PackageUpgradeModal open onClose={vi.fn()} activeProjectId="p1" creditsRemaining={10} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Upgrade — 3 credits/ }));

    await waitFor(() => expect(h.produce).toHaveBeenCalledTimes(1));
    const call = h.produce.mock.calls[0][0] as { docType: string; sourceState: unknown };
    expect(call.docType).toBe("FLOOR");
    expect(call.sourceState).toEqual({ legacy: "FLOOR" });
    expect(composeCalls(fetchMock)).toBe(1);
    const upgradeCalls = fetchMock.mock.calls.filter((c) =>
      String(c[0] instanceof URL ? (c[0] as URL).toString() : c[0]).includes("/api/v1/packages/upgrade"),
    );
    expect(upgradeCalls).toHaveLength(1);
  });
});

function upgradeItemIds(fetchMock: ReturnType<typeof vi.fn>): string[][] {
  return fetchMock.mock.calls
    .filter((c) => String(c[0]).includes("/api/v1/packages/upgrade"))
    .map((c) => {
      const body = JSON.parse(String((c[1] as RequestInit).body)) as { items: Array<{ docRegisterId: string }> };
      return body.items.map((i) => i.docRegisterId);
    });
}

/**
 * EBATT-758 (DL-7, OD-2) spec case 9: a FLOOR3D draft whose compose input carries no 3D snapshot is
 * skipped — never re-rendered, never posted — so it stays at S0. `COMPOSE_INPUT` has no snapshot.
 */
describe("PackageUpgradeModal — snapshotless FLOOR3D (EBATT-758)", () => {
  it("case 9 — renders and posts FLOOR and ELEVATION_2D only, never FLOOR3D", async () => {
    const fetchMock = installFetchMock("ok", [
      draft("d-floor", "FLOOR"),
      draft("d-elev", "ELEVATION_2D"),
      draft("d-3d", "FLOOR3D"),
    ]);
    render(
      <PackageUpgradeModal open onClose={vi.fn()} activeProjectId="p1" creditsRemaining={10} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Upgrade — 3 credits/ }));

    await waitFor(() => expect(document.body.textContent).toContain("Upgraded to Pro"));
    expect(h.produce).toHaveBeenCalledTimes(2);
    expect(h.produce.mock.calls.map((c) => c[0].docType)).not.toContain("FLOOR3D");
    expect(upgradeItemIds(fetchMock)).toEqual([["d-floor", "d-elev"]]);
  });

  it("S2-R2 — FLOOR3D-only drafts render nothing and surface the upgrade route's 400", async () => {
    const fetchMock = installFetchMock("ok", [draft("d-3d", "FLOOR3D")]);
    render(
      <PackageUpgradeModal open onClose={vi.fn()} activeProjectId="p1" creditsRemaining={10} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Upgrade — 3 credits/ }));

    await waitFor(() => expect(document.body.textContent).toContain("Invalid upgrade payload"));
    expect(h.produce).not.toHaveBeenCalled();
    expect(upgradeItemIds(fetchMock)).toEqual([[]]);
    expect(document.body.textContent).not.toContain("Upgraded to Pro");
  });
});

/**
 * EBATT-719 Sprint 3 (spec test cases 20–21): the review status read once per
 * batch reaches the resolver as its 4th argument, and only INSTALL/MAINT
 * batches trigger the read at all.
 */
describe("PackageUpgradeModal — battery review status (EBATT-719)", () => {
  it("passes 'unreviewed' to the resolver's 4th argument for an INSTALL draft and reads once", async () => {
    const fetchMock = installFetchMock("ok", [draft("d-install", "INSTALL")], {
      batteryId: "812",
    });
    render(
      <PackageUpgradeModal open onClose={vi.fn()} activeProjectId="p1" creditsRemaining={10} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Upgrade — 3 credits/ }));

    await waitFor(() => expect(h.resolve).toHaveBeenCalledTimes(1));
    expect(h.resolve.mock.calls[0][3]).toBe("unreviewed");
    expect(batteryCalls(fetchMock)).toBe(1);
  });

  it("passes null and makes no battery request when no draft can print the caveat", async () => {
    const fetchMock = installFetchMock(
      "ok",
      [draft("d-floor", "FLOOR"), draft("d-ieee", "IEEE485")],
      { batteryId: "812" },
    );
    render(
      <PackageUpgradeModal open onClose={vi.fn()} activeProjectId="p1" creditsRemaining={10} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Upgrade — 3 credits/ }));

    // FLOOR takes the compose input, so only IEEE485 reaches the resolver thunk.
    await waitFor(() => expect(h.resolve).toHaveBeenCalledTimes(1));
    expect(h.resolve.mock.calls[0][3]).toBeNull();
    expect(batteryCalls(fetchMock)).toBe(0);
  });
});
