/**
 * EBATT-668 Sprint 2 — the blank equipment Technical Schedule and its browser filer.
 *
 * Proves: the rendered document carries the 15 headings, one row per stored line in `lineNo`
 * order with model/quantity/review status verbatim, the envelope note always and the rectifier
 * design-aid note only with a rectifier line, and no price; and the filer uploads exactly the PDF
 * rendered from the GET body's STORED source, skips non-equipment RFQs without logging, and turns
 * every failure into one logged `failed` outcome instead of throwing.
 * Does NOT prove: the default browser `renderInBrowser` path (node injects `renderPdf`), page
 * pagination of a long rack, or the DCSC registry itself — case 5 is the separate guard suite
 * `src/__tests__/scripts/dcsc-standard-attribution-guard.test.ts`, which this file does not rerun.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import type { DocumentProps } from "@react-pdf/renderer";
import EquipmentSchedulePDF, {
  SCHEDULE_BUYER_COLUMNS,
  SCHEDULE_ENVELOPE_NOTE,
  SCHEDULE_VENDOR_COLUMNS,
  type EquipmentSchedulePDFProps,
} from "@/components/quotes/EquipmentSchedulePDF";
import { fileEquipmentSchedule } from "@/components/quotes/fileEquipmentSchedule";
import {
  parseEquipmentRfqSourceData,
  type EquipmentRfqLine,
  type EquipmentRfqSourceData,
} from "@/lib/quotes/equipment-rfq";
import { RECTIFIER_DESIGN_AID_NOTE } from "@/lib/calculations/shared/reference-only-parameters";
import { RENDER_TIMEOUT_MS, renderText } from "../reports/pdf-render-harness";

const RFQ_ID = "q_668";
const TITLE = "RA668 equipment rack schedule";
const PROJECT_ID = "11111111-2222-4333-8444-555555555555";
const RENDERED_AT = "2026-11-08T00:00:00.000Z";

function makeLine(
  overrides: Partial<EquipmentRfqLine> &
    Pick<EquipmentRfqLine, "lineNo" | "componentType" | "modelNumber">,
): EquipmentRfqLine {
  return {
    componentId: `component-${overrides.lineNo}`,
    label: null,
    quantity: 1,
    envelope: { ruHeight: null, widthMm: null, depthMm: null, weightKg: null },
    indicative: { unitPriceMinor: null, currency: null },
    reviewStatus: "unreviewed",
    provenance: "catalog",
    ...overrides,
  };
}

/**
 * Deliberately stored out of `lineNo` order (3, 1, 2): the parser preserves stored order and the
 * document must sort a copy, so a straight map would print the models in the wrong sequence.
 */
const RECT_SOURCE: EquipmentRfqSourceData = {
  version: 1,
  projectId: PROJECT_ID,
  sceneRackId: "elevation-668",
  profileId: "wall-12u-600",
  lines: [
    makeLine({
      lineNo: 3,
      componentType: "dc_distribution",
      modelNumber: "RA668-D",
      label: null,
      reviewStatus: "flagged",
    }),
    makeLine({
      lineNo: 1,
      componentType: "rectifier_module",
      modelNumber: "RA668-R",
      label: "Rectifier module",
      quantity: 4,
      reviewStatus: "unreviewed",
    }),
    makeLine({
      lineNo: 2,
      componentType: "subrack",
      modelNumber: "RA668-S",
      label: "Subrack",
      quantity: 1,
      envelope: { ruHeight: 6, widthMm: 483, depthMm: 300, weightKg: 12.5 },
      reviewStatus: "verified",
    }),
  ],
};

const NO_RECT_SOURCE: EquipmentRfqSourceData = {
  ...RECT_SOURCE,
  lines: RECT_SOURCE.lines.filter((line) => line.componentType !== "rectifier_module"),
};

function scheduleElement(source: EquipmentRfqSourceData): React.ReactElement<DocumentProps> {
  return React.createElement(EquipmentSchedulePDF, {
    rfqId: RFQ_ID,
    rfqTitle: TITLE,
    source,
    renderedAt: RENDERED_AT,
  }) as React.ReactElement<DocumentProps>;
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function readBody(
  overrides: Partial<{
    id: string;
    title: string;
    sourceType: string;
    sourceDataJson: string | null;
    projectId: string | null;
  }> = {},
): unknown {
  return {
    success: true,
    result: {
      quote: {
        id: RFQ_ID,
        title: TITLE,
        sourceType: "equipment_rack",
        sourceDataJson: JSON.stringify(RECT_SOURCE),
        projectId: PROJECT_ID,
        ...overrides,
      },
    },
  };
}

const renderedBlob = async (): Promise<Blob> =>
  new Blob(["%PDF-1.4 fixture"], { type: "application/pdf" });

/** Asserts the never-throwing contract: one `failed` outcome and exactly one structured log. */
async function expectFailed(
  fetchFn: typeof fetch,
  renderPdf: (element: React.ReactElement) => Promise<Blob>,
  expectedMessage?: string,
): Promise<void> {
  const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  const outcomePromise = fileEquipmentSchedule(RFQ_ID, {
    fetch: fetchFn,
    renderPdf,
    now: () => new Date(RENDERED_AT),
  });
  await expect(outcomePromise).resolves.toMatchObject({ kind: "failed" });
  const outcome = await outcomePromise;
  expect(outcome.kind).toBe("failed");
  if (outcome.kind !== "failed") return;
  expect(typeof outcome.message).toBe("string");
  if (expectedMessage !== undefined) expect(outcome.message).toBe(expectedMessage);
  expect(errorSpy).toHaveBeenCalledTimes(1);
  const logged = errorSpy.mock.calls[0]?.[0];
  expect(typeof logged).toBe("string");
  expect(JSON.parse(logged as string)).toEqual({
    event: "equipment_schedule_file_failed",
    rfqId: RFQ_ID,
    error: expect.any(String),
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EquipmentSchedulePDF", () => {
  it("should keep both fixtures inside the stored-source contract", () => {
    expect(parseEquipmentRfqSourceData(JSON.stringify(RECT_SOURCE))).not.toBeNull();
    expect(parseEquipmentRfqSourceData(JSON.stringify(NO_RECT_SOURCE))).not.toBeNull();
  });

  it(
    "should print every heading and one row per stored line in lineNo order",
    async () => {
      const text = await renderText(scheduleElement(RECT_SOURCE));

      for (const heading of [...SCHEDULE_BUYER_COLUMNS, ...SCHEDULE_VENDOR_COLUMNS]) {
        expect(text, `missing heading ${heading}`).toContain(heading);
      }
      for (const line of RECT_SOURCE.lines) {
        expect(text).toContain(line.modelNumber);
        expect(text).toContain(line.reviewStatus);
      }
      // Assert the count and the null-value dashes in FULL ROW CONTEXT. A bare toContain("4")
      // is satisfied by the subrack's widthMm 483, and a bare toContain("—") by the title and
      // RECTIFIER_DESIGN_AID_NOTE, so neither could fail on a wrong quantity or a printed null.
      // `renderText` collapses whitespace, so each row arrives space-joined in column order.
      expect(text).toContain(
        "1 rectifier_module RA668-R Rectifier module 4 — — — — unreviewed",
      );
      expect(text).toContain("3 dc_distribution RA668-D — 1 — — — — flagged");
      expect(text.indexOf("RA668-R")).toBeLessThan(text.indexOf("RA668-S"));
      expect(text.indexOf("RA668-S")).toBeLessThan(text.indexOf("RA668-D"));
      expect(text).toContain(SCHEDULE_ENVELOPE_NOTE);
      expect(text).toContain(RECTIFIER_DESIGN_AID_NOTE);
      expect(text).not.toContain("$");
      expect(text).not.toContain("AUD");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should print the envelope note but not the rectifier note without a rectifier line",
    async () => {
      const text = await renderText(scheduleElement(NO_RECT_SOURCE));

      expect(text).toContain(SCHEDULE_ENVELOPE_NOTE);
      expect(text).not.toContain(RECTIFIER_DESIGN_AID_NOTE);
    },
    RENDER_TIMEOUT_MS,
  );

  it("should never render on the server or read a price", () => {
    const source = readFileSync(
      join(process.cwd(), "src/components/quotes/EquipmentSchedulePDF.tsx"),
      "utf8",
    );
    for (const banned of ["server-only", "renderToBuffer", "renderToStream", "pdf("]) {
      expect(source, `EquipmentSchedulePDF.tsx contains banned token ${banned}`).not.toContain(
        banned,
      );
    }
  });
});

describe("fileEquipmentSchedule", () => {
  it("should file the PDF rendered from the stored source", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if ((init?.method ?? "GET") === "POST") {
        expect(url).toBe(`/api/v1/quotes/${RFQ_ID}/schedules`);
        return jsonResponse(
          { success: true, result: { scheduleId: "sched-1", docId: "doc-1" } },
          201,
        );
      }
      expect(url).toBe(`/api/v1/quotes/${RFQ_ID}`);
      return jsonResponse(readBody());
    });
    const renderPdf = vi.fn(async (_element: React.ReactElement) => renderedBlob());

    const outcome = await fileEquipmentSchedule(RFQ_ID, {
      fetch: fetchMock as unknown as typeof fetch,
      renderPdf,
      now: () => new Date(RENDERED_AT),
    });

    expect(outcome).toEqual({ kind: "filed", docId: "doc-1", scheduleId: "sched-1" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(1, `/api/v1/quotes/${RFQ_ID}`, {
      credentials: "include",
      cache: "no-store",
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      `/api/v1/quotes/${RFQ_ID}/schedules`,
      expect.objectContaining({ method: "POST", credentials: "include" }),
    );

    const postInit = fetchMock.mock.calls[1]?.[1] as RequestInit;
    const form = postInit.body as FormData;
    const file = form.get("file");
    expect(file).toBeInstanceOf(File);
    expect((file as File).name).toBe(`equipment-schedule-${RFQ_ID}.pdf`);

    expect(renderPdf).toHaveBeenCalledTimes(1);
    const element = renderPdf.mock.calls[0]?.[0] as React.ReactElement<EquipmentSchedulePDFProps>;
    expect(element.props.source).toEqual(
      parseEquipmentRfqSourceData(JSON.stringify(RECT_SOURCE)),
    );
    expect(element.props.renderedAt).toBe(RENDERED_AT);
  });

  it("should skip a non-equipment RFQ without posting, rendering or logging", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi.fn(async () => jsonResponse(readBody({ sourceType: "manual" })));
    const renderPdf = vi.fn(async () => renderedBlob());

    const outcome = await fileEquipmentSchedule(RFQ_ID, {
      fetch: fetchMock as unknown as typeof fetch,
      renderPdf,
      now: () => new Date(RENDERED_AT),
    });

    expect(outcome).toEqual({ kind: "skipped", reason: "not_equipment" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(renderPdf).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("should skip an equipment RFQ with no project without posting or logging", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi.fn(async () => jsonResponse(readBody({ projectId: null })));
    const renderPdf = vi.fn(async () => renderedBlob());

    const outcome = await fileEquipmentSchedule(RFQ_ID, {
      fetch: fetchMock as unknown as typeof fetch,
      renderPdf,
      now: () => new Date(RENDERED_AT),
    });

    expect(outcome).toEqual({ kind: "skipped", reason: "no_project" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(renderPdf).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("should fail, never throw, when the RFQ cannot be read", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse(
        { success: false, error: { type: "validation_error", message: "Quote request not found" } },
        404,
      ),
    );
    await expectFailed(fetchFn as unknown as typeof fetch, renderedBlob);
  });

  it("should fail, never throw, when the stored source is malformed", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(readBody({ sourceDataJson: "{not json" })));
    await expectFailed(fetchFn as unknown as typeof fetch, renderedBlob);
  });

  it("should fail, never throw, when the render rejects", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(readBody()));
    const renderPdf = vi.fn(async () => {
      throw new Error("boom");
    });
    await expectFailed(fetchFn as unknown as typeof fetch, renderPdf, "boom");
  });

  it("should return the schedules route's error message on a failed upload", async () => {
    const fetchFn = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      (init?.method ?? "GET") === "POST"
        ? jsonResponse(
            { success: false, error: { message: "Quote request not found" } },
            404,
          )
        : jsonResponse(readBody()),
    );
    await expectFailed(
      fetchFn as unknown as typeof fetch,
      renderedBlob,
      "Quote request not found",
    );
  });

  it("should fail, never throw, when the network rejects", async () => {
    const fetchFn = vi.fn(() => Promise.reject(new TypeError("Failed to fetch")));
    await expectFailed(fetchFn as unknown as typeof fetch, renderedBlob, "Failed to fetch");
  });

  it("should fail, never throw, when a non-Error value is rejected", async () => {
    const fetchFn = vi.fn(() => Promise.reject("x"));
    await expectFailed(fetchFn as unknown as typeof fetch, renderedBlob, "x");
  });
});
