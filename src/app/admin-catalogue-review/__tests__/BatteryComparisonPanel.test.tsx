// @vitest-environment jsdom
/**
 * EBATT-718 Sprint 6 — BatteryComparisonPanel (SPEC §5 Sprint 6 cases 4–7, §4.9).
 *
 * The real panel renders; only `fetch` is stubbed with a URL router (the `CatalogueReviewClient`
 * style). Case 4 pins the datasheet-only list, the reuseOnly POST, the 404 that reveals the A4
 * button and that button posting without reuseOnly; case 5 the typed-id GET and the 422 model
 * select; case 6 that the panel offers no review control; case 7 that a late response for the
 * previous row is dropped.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { MACHINE_READ_LABEL } from "@/lib/datasheet-compare/types";
import type { BatteryComparison } from "@/lib/datasheet-compare/types";
import type { EvidenceDocument } from "@/lib/products/evidence-types";
import BatteryComparisonPanel from "@/app/admin-catalogue-review/BatteryComparisonPanel";

const DATASHEET: EvidenceDocument = {
  id: "pdoc_ds_1",
  documentType: "datasheet",
  title: "RA-718 datasheet",
  issuer: null,
  issuedDate: "2026-10-01",
  sourceUrl: "/api/v1/admin/catalogue/evidence/pdoc_ds_1",
  sha256: "ab12cd",
  sizeBytes: 1024,
  mimeType: "application/pdf",
  createdAt: "2026-10-02T00:00:00Z",
};
const MANUAL: EvidenceDocument = { ...DATASHEET, id: "pdoc_man_1", documentType: "installation_manual", title: "RA-718 manual" };
const NOT_FOUND = "No reading of this document for this battery's manufacturer yet";

function comparisonFixture(): BatteryComparison {
  return {
    batteryId: "7180001",
    batteryName: "EBATT718-12V150",
    extractionId: 55,
    extraction: { status: "review", filename: "ra-718.pdf", confidence: 0.86, pageCount: 4 },
    extractedModel: "EBATT718-12V150",
    label: MACHINE_READ_LABEL,
    summary: "No differences found by the machine reading",
    fields: [],
    cells: [],
    counts: { fields: { differs: 0, missing: 0, extractedOnly: 0, equal: 0 }, cells: { differs: 0, missing: 0, extractedOnly: 0, equal: 0 } },
    warnings: [],
  };
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;
interface Stubs { documents?: () => Response; prepare?: Handler; compare?: Handler }

function stubFetch(stubs: Stubs = {}) {
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url === "/api/v1/admin/catalogue/evidence" && init?.method !== "POST") {
      return stubs.documents ? stubs.documents() : jsonResponse({ success: true, result: { documents: [DATASHEET, MANUAL] } });
    }
    if (url === "/api/v1/admin/catalogue/battery-compare/prepare") {
      return stubs.prepare ? stubs.prepare(url, init) : jsonResponse({ success: true, result: { extractionId: 55, reused: true } });
    }
    if (url.startsWith("/api/v1/admin/catalogue/battery-compare?")) {
      return stubs.compare ? stubs.compare(url, init) : jsonResponse({ success: true, result: comparisonFixture() });
    }
    return jsonResponse({ success: false, error: { message: "Unexpected request" } }, false, 404);
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

function prepareCalls(fetchMock: ReturnType<typeof stubFetch>): [RequestInfo | URL, RequestInit?][] {
  return fetchMock.mock.calls.filter(([url]) => String(url) === "/api/v1/admin/catalogue/battery-compare/prepare");
}

function compareUrls(fetchMock: ReturnType<typeof stubFetch>): string[] {
  return fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith("/api/v1/admin/catalogue/battery-compare?"));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("BatteryComparisonPanel (EBATT-718)", () => {
  it("case 4: lists datasheets only, posts reuseOnly, and the A4 button posts without it", async () => {
    let prepares = 0;
    const fetchMock = stubFetch({
      prepare: () => {
        prepares += 1;
        return prepares === 1
          ? jsonResponse({ success: false, error: { message: NOT_FOUND } }, false, 404)
          : jsonResponse({ success: true, result: { extractionId: 55, reused: false } });
      },
    });
    render(<BatteryComparisonPanel batteryId="7180001" />);

    await waitFor(() => expect(screen.getByLabelText("Datasheet")).toBeInTheDocument());
    const select = screen.getByLabelText("Datasheet") as HTMLSelectElement;
    await waitFor(() => expect(select.options).toHaveLength(2));
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual(["No datasheet selected", "RA-718 datasheet"]);

    fireEvent.change(select, { target: { value: DATASHEET.id } });
    fireEvent.click(screen.getByRole("button", { name: "Use an existing reading" }));

    await waitFor(() => expect(prepareCalls(fetchMock)).toHaveLength(1));
    expect(JSON.parse(String(prepareCalls(fetchMock)[0][1]?.body))).toEqual({
      batteryId: "7180001",
      evidenceDocumentId: DATASHEET.id,
      reuseOnly: true,
    });

    expect(await screen.findByText(NOT_FOUND)).toBeInTheDocument();
    const read = screen.getByRole("button", {
      name: "Read this datasheet (runs the datasheet extraction; counts against your extraction limit)",
    });
    fireEvent.click(read);

    await waitFor(() => expect(prepareCalls(fetchMock)).toHaveLength(2));
    const second = JSON.parse(String(prepareCalls(fetchMock)[1][1]?.body)) as Record<string, unknown>;
    expect(second).toEqual({ batteryId: "7180001", evidenceDocumentId: DATASHEET.id });
    expect(second).not.toHaveProperty("reuseOnly");
  });

  it("case 5: a typed id requests the comparison, and a 422 offers a model that re-requests", async () => {
    let compares = 0;
    const fetchMock = stubFetch({
      compare: () => {
        compares += 1;
        return compares === 1
          ? jsonResponse({ success: false, error: { message: "no single match", details: { models: ["EBATT718-12V150", "EBATT718-12V050"] } } }, false, 422)
          : jsonResponse({ success: true, result: comparisonFixture() });
      },
    });
    render(<BatteryComparisonPanel batteryId="7180001" />);

    fireEvent.change(screen.getByLabelText("Extraction id"), { target: { value: "77" } });
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));

    await waitFor(() => expect(compares).toBe(1));
    expect(compareUrls(fetchMock)[0]).toBe("/api/v1/admin/catalogue/battery-compare?batteryId=7180001&extractionId=77");

    const model = await screen.findByLabelText("Model");
    expect(Array.from((model as HTMLSelectElement).options).map((option) => option.value)).toEqual(["", "EBATT718-12V150", "EBATT718-12V050"]);
    fireEvent.change(model, { target: { value: "EBATT718-12V150" } });

    await waitFor(() => expect(compares).toBe(2));
    expect(compareUrls(fetchMock)[1]).toBe("/api/v1/admin/catalogue/battery-compare?batteryId=7180001&extractionId=77&model=EBATT718-12V150");
    expect(await screen.findByText(MACHINE_READ_LABEL)).toBeInTheDocument();
  });

  it("case 6: offers no status control, no review submit and no apply/verify button", async () => {
    const fetchMock = stubFetch();
    render(<BatteryComparisonPanel batteryId="7180001" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    expect(screen.queryByLabelText("Review status")).toBeNull();
    expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/v1/admin/catalogue/reviews"))).toHaveLength(0);
    for (const button of screen.getAllByRole("button")) {
      const text = (button.textContent ?? "").toLowerCase();
      expect(text).not.toContain("apply");
      expect(text).not.toContain("verify");
    }
  });

  it("case 7: a response that arrives after the row changed is ignored", async () => {
    let resolveCompare: (response: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => { resolveCompare = resolve; });
    const fetchMock = stubFetch({ compare: () => pending });
    const { rerender } = render(<BatteryComparisonPanel batteryId="7180001" />);
    await waitFor(() => expect(screen.getByLabelText("Datasheet")).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText("Extraction id"), { target: { value: "77" } });
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    await waitFor(() => expect(compareUrls(fetchMock)).toHaveLength(1));

    rerender(<BatteryComparisonPanel batteryId="7180002" />);
    await act(async () => {
      resolveCompare(jsonResponse({ success: true, result: comparisonFixture() }));
      await pending;
    });

    expect(screen.queryByText(MACHINE_READ_LABEL)).toBeNull();
    expect(screen.queryByText(/could not be read/)).toBeNull();
  });

  it("case 7b: an in-flight prepare that resolves after the row changed writes nothing and clears busy", async () => {
    let resolvePrepare: (response: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => { resolvePrepare = resolve; });
    const fetchMock = stubFetch({ prepare: () => pending });
    const { rerender } = render(<BatteryComparisonPanel batteryId="7180001" />);
    const select = screen.getByLabelText("Datasheet") as HTMLSelectElement;
    await waitFor(() => expect(select.options).toHaveLength(2));

    fireEvent.change(select, { target: { value: DATASHEET.id } });
    fireEvent.click(screen.getByRole("button", { name: "Use an existing reading" }));
    await waitFor(() => expect(prepareCalls(fetchMock)).toHaveLength(1));

    rerender(<BatteryComparisonPanel batteryId="7180002" />);
    await act(async () => {
      resolvePrepare(jsonResponse({ success: false, error: { message: NOT_FOUND } }, false, 404));
      await pending;
    });

    expect(screen.queryByText(NOT_FOUND)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Read this datasheet/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Use an existing reading" })).toBeEnabled();
    fireEvent.change(screen.getByLabelText("Extraction id"), { target: { value: "77" } });
    expect(screen.getByRole("button", { name: "Compare" })).toBeEnabled();
  });
});
