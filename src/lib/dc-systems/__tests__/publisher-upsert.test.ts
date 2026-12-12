/**
 * Publisher upsert orchestration tests (EBATT-671 Sprint 4, plan U1–U6): the
 * preview/confirm boundary, the hash gate, the plausibility warnings and the
 * mapping of Spring 3's apply outcomes. `server-only` and the D1 read/write
 * are mocked; the diff, the hash and the plausibility module run for real.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../publisher-queries", () => ({
  loadPublisherState: vi.fn(),
  applyPublisherDiff: vi.fn(),
}));

import type { D1Database } from "@/lib/cloudflare-types";
import {
  basisMissingMessage,
  runPublisherUpsert,
  type BasisFieldError,
} from "../publisher-upsert";
import {
  applyPublisherDiff,
  loadPublisherState,
  type PublisherApplyOutcome,
  type PublisherApplyResult,
} from "../publisher-queries";
import type { PublisherState } from "../publisher-diff";
import type { DcSystemRow } from "../types";
import { parsePublisherDcSystemRow, type PublisherDcSystemRow } from "../publisher-rows";

const BASE_ROW = {
  system_code: "PB-1",
  battery_voltage: 48,
  charger_amps: 100,
  battery_capacity_amp_hours: 200,
  charger_enclosure_height_mm: 2100,
  charger_enclosure_width_mm: 800,
  charger_enclosure_depth_mm: 800,
  charger_enclosure_description: "Floor-standing",
  battery_enclosure_height_mm: 2100,
  battery_enclosure_width_mm: 1200,
  battery_enclosure_depth_mm: 800,
  battery_enclosure_description: "Battery cabinet",
  charger_input_supply: 3,
  charger_input_mcb_poles_count: 3,
  charger_input_mcb_poles_rating: 32,
  vendor_description: "Kereru Power",
  country_of_origin: "New Zealand",
  origin_lat_lng: "1.342051, 103.942513",
  total_price: 1000,
  currency_type: "AUD",
  capacity_rate_hours: 8,
  end_cell_voltage: 1.8,
  capacity_ref_temp_c: 25,
};

const parsedRow = (overrides: Record<string, unknown> = {}): PublisherDcSystemRow => {
  const result = parsePublisherDcSystemRow({ ...BASE_ROW, ...overrides });
  if (result.errors.length > 0) throw new Error(JSON.stringify(result.errors));
  return result.rows[0];
};

const DB = {} as D1Database;
const ORG_ID = "org_kereru";
const USER_ID = "u-publisher-admin";

const emptyState = (hasPublication = false): PublisherState => ({
  live: [],
  maxVersionByCode: new Map(),
  hasPublication,
});

const APPLIED: PublisherApplyResult = {
  inserted: 3,
  rewritten: 0,
  superseded: 0,
  withdrawn: 0,
  writtenStatus: "pending_review",
  complete: true,
};

const mockLoad = vi.mocked(loadPublisherState);
const mockApply = vi.mocked(applyPublisherDiff);

const input = (
  rows: PublisherDcSystemRow[],
  overrides: Partial<Parameters<typeof runPublisherUpsert>[1]> = {},
) => ({
  orgId: ORG_ID,
  userId: USER_ID,
  rows,
  scope: "rows" as const,
  dataVintage: "2026",
  mode: "preview" as const,
  ...overrides,
});

async function previewHashOf(rows: PublisherDcSystemRow[]): Promise<string> {
  const outcome = await runPublisherUpsert(DB, input(rows));
  if (!outcome.ok) throw new Error(`preview refused: ${outcome.kind}`);
  return outcome.result.previewHash;
}

/** A parsed row with the three OD-39 basis fields absent (`undefined` is a
 *  parse error, so the keys are stripped). */
const noBasis = (overrides: Record<string, unknown> = {}): PublisherDcSystemRow => {
  const rest: Record<string, unknown> = { ...BASE_ROW, ...overrides };
  for (const field of ["capacity_rate_hours", "end_cell_voltage", "capacity_ref_temp_c"]) {
    if (!(field in overrides)) delete rest[field];
  }
  const result = parsePublisherDcSystemRow(rest);
  if (result.errors.length > 0) throw new Error(JSON.stringify(result.errors));
  return result.rows[0];
};

/** A live D1 row for the diff: NULL basis and no market countries unless overridden. */
const liveOf = (
  row: PublisherDcSystemRow,
  overrides: Record<string, unknown> = {},
): DcSystemRow =>
  ({
    ...row,
    market_countries: null,
    capacity_rate_hours: null,
    end_cell_voltage: null,
    capacity_ref_temp_c: null,
    id: 9,
    status: "published",
    version: 1,
    data_vintage: "2026",
    ...overrides,
  }) as unknown as DcSystemRow;

const stateWith = (live: DcSystemRow[]): PublisherState => ({
  live,
  maxVersionByCode: new Map(live.map((row) => [row.system_code!, row.version])),
  hasPublication: true,
});

beforeEach(() => {
  vi.clearAllMocks();
  mockLoad.mockResolvedValue(emptyState());
});

describe("runPublisherUpsert (EBATT-671 Sprint 4)", () => {
  it("U1: a preview diffs three new rows and writes nothing", async () => {
    const rows = [
      parsedRow({ system_code: "PB-A" }),
      parsedRow({ system_code: "PB-B" }),
      parsedRow({ system_code: "PB-C" }),
    ];
    const outcome = await runPublisherUpsert(DB, input(rows));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(mockApply).not.toHaveBeenCalled();
    expect(outcome.result.written).toBe(false);
    expect(outcome.result.applied).toBeNull();
    expect(outcome.result.counts).toEqual({ new: 3, changed: 0, unchanged: 0, withdrawn: 0 });
    expect(outcome.result.firstPublication).toBe(true);
    expect(outcome.result.previewHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("U2: a confirm with the preview hash applies once, publish false on a first publication", async () => {
    const rows = [parsedRow()];
    const previewHash = await previewHashOf(rows);
    mockApply.mockResolvedValueOnce({ kind: "applied", result: APPLIED });

    const outcome = await runPublisherUpsert(
      DB,
      input(rows, { mode: "confirm", previewHash }),
    );
    expect(mockApply).toHaveBeenCalledTimes(1);
    expect(mockApply).toHaveBeenCalledWith(
      DB,
      { orgId: ORG_ID, userId: USER_ID },
      expect.objectContaining({ new: expect.any(Array) }),
      { dataVintage: "2026", publish: false },
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.written).toBe(true);
    expect(outcome.result.applied).toEqual(APPLIED);
  });

  it("U2b: publish is true when the org has published before", async () => {
    mockLoad.mockResolvedValue(emptyState(true));
    const rows = [parsedRow()];
    const previewHash = await previewHashOf(rows);
    mockApply.mockResolvedValueOnce({ kind: "applied", result: APPLIED });

    await runPublisherUpsert(DB, input(rows, { mode: "confirm", previewHash }));
    expect(mockApply).toHaveBeenCalledWith(
      DB,
      { orgId: ORG_ID, userId: USER_ID },
      expect.anything(),
      { dataVintage: "2026", publish: true },
    );
  });

  it("U3: a confirm with a different hash is stale and never applies", async () => {
    const rows = [parsedRow()];
    const freshHash = await previewHashOf(rows);
    const outcome = await runPublisherUpsert(
      DB,
      input(rows, { mode: "confirm", previewHash: "0".repeat(64) }),
    );
    expect(outcome).toEqual({ ok: false, kind: "stale_preview", previewHash: freshHash });
    expect(mockApply).not.toHaveBeenCalled();
  });

  it("U4: a heat output above 3× the estimate warns on preview and confirm, and the confirm still applies", async () => {
    const rows = [parsedRow({ heat_output_w: 2000 })];
    const preview = await runPublisherUpsert(DB, input(rows));
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.result.warnings.map((warning) => warning.code)).toEqual([
      "heat_output_above_estimate",
    ]);

    mockApply.mockResolvedValueOnce({ kind: "applied", result: APPLIED });
    const confirm = await runPublisherUpsert(
      DB,
      input(rows, { mode: "confirm", previewHash: preview.result.previewHash }),
    );
    expect(confirm.ok).toBe(true);
    if (!confirm.ok) return;
    expect(confirm.result.warnings).toHaveLength(1);
    expect(confirm.result.warnings[0].code).toBe("heat_output_above_estimate");
    expect(confirm.result.written).toBe(true);
  });

  it("U5: maps forbidden, conflict and incomplete outcomes", async () => {
    const rows = [parsedRow()];
    const previewHash = await previewHashOf(rows);
    const confirm = (outcome: PublisherApplyOutcome) => {
      mockApply.mockResolvedValueOnce(outcome);
      return runPublisherUpsert(DB, input(rows, { mode: "confirm", previewHash }));
    };

    expect(await confirm({ kind: "forbidden" })).toEqual({ ok: false, kind: "forbidden" });
    expect(await confirm({ kind: "conflict", reason: "unique" })).toEqual({
      ok: false,
      kind: "conflict",
      reason: "unique",
    });
    const incomplete = { ...APPLIED, complete: false };
    expect(await confirm({ kind: "applied", result: incomplete })).toEqual({
      ok: false,
      kind: "incomplete",
      applied: incomplete,
    });
  });

  it("U6: scope rows never withdraw live rows absent from the input", async () => {
    const live = {
      id: 9,
      system_code: "PB-LIVE",
      status: "published",
      version: 1,
    } as unknown as DcSystemRow;
    mockLoad.mockResolvedValue({
      live: [live],
      maxVersionByCode: new Map([["PB-LIVE", 1]]),
      hasPublication: true,
    });
    const outcome = await runPublisherUpsert(DB, input([parsedRow({ system_code: "PB-NEW" })]));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.diff.withdrawn).toEqual([]);
  });
});

describe("OD-39 rating basis (EBATT-725 Sprint 6)", () => {
  it("B1: a new row without any basis field is refused on preview and confirm (spec 1)", async () => {
    const rows = [noBasis()];
    const preview = await runPublisherUpsert(DB, input(rows));
    expect(preview.ok).toBe(false);
    if (preview.ok || preview.kind !== "basis_missing") return;
    expect(preview.errors).toHaveLength(3);
    expect(preview.errors.map((error) => error.field)).toEqual([
      "capacity_rate_hours",
      "end_cell_voltage",
      "capacity_ref_temp_c",
    ]);
    for (const error of preview.errors) {
      expect(error.row).toBe(1);
      expect(error.systemCode).toBe("PB-1");
      expect(error.message).toContain(error.field);
      expect(error.message).toContain("(OD-39)");
    }

    const confirm = await runPublisherUpsert(
      DB,
      input(rows, { mode: "confirm", previewHash: "0".repeat(64) }),
    );
    expect(confirm).toMatchObject({ ok: false, kind: "basis_missing" });
    expect(mockApply).not.toHaveBeenCalled();
  });

  it("B2: two of the three fields names the missing one (spec 2)", async () => {
    const outcome = await runPublisherUpsert(
      DB,
      input([noBasis({ capacity_rate_hours: 8, end_cell_voltage: 1.8 })]),
    );
    expect(outcome.ok).toBe(false);
    if (outcome.ok || outcome.kind !== "basis_missing") return;
    expect(outcome.errors).toHaveLength(1);
    expect(outcome.errors[0].field).toBe("capacity_ref_temp_c");
  });

  it("B3: a changed live row with NULL basis needs the fields (spec 3)", async () => {
    mockLoad.mockResolvedValue(stateWith([liveOf(noBasis())]));
    const outcome = await runPublisherUpsert(DB, input([noBasis({ total_price: 1200 })]));
    expect(outcome.ok).toBe(false);
    if (outcome.ok || outcome.kind !== "basis_missing") return;
    expect(outcome.errors).toHaveLength(3);
    expect(outcome.errors[0].systemCode).toBe("PB-1");
    expect(mockApply).not.toHaveBeenCalled();
  });

  it("B4: an unchanged basis-less row passes beside a valid new row (spec 4)", async () => {
    mockLoad.mockResolvedValue(stateWith([liveOf(noBasis())]));
    const rows = [noBasis(), parsedRow({ system_code: "PB-NEW" })];
    const preview = await runPublisherUpsert(DB, input(rows));
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.result.counts).toEqual({ new: 1, changed: 0, unchanged: 1, withdrawn: 0 });

    mockApply.mockResolvedValueOnce({ kind: "applied", result: APPLIED });
    const confirm = await runPublisherUpsert(
      DB,
      input(rows, { mode: "confirm", previewHash: preview.result.previewHash }),
    );
    expect(mockApply).toHaveBeenCalledTimes(1);
    expect(confirm.ok).toBe(true);
    const appliedDiff = mockApply.mock.calls[0][2];
    expect(appliedDiff.new[0].systemCode).toBe("PB-NEW");
    expect(appliedDiff.changed).toEqual([]);
  });

  it("B5: a withdraw-only range upload has no basis error (spec 5)", async () => {
    mockLoad.mockResolvedValue(
      stateWith([liveOf(noBasis(), { id: 9 }), liveOf(noBasis({ system_code: "PB-2" }), { id: 10 })]),
    );
    const outcome = await runPublisherUpsert(DB, input([noBasis()], { scope: "range" }));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.counts).toEqual({ new: 0, changed: 0, unchanged: 1, withdrawn: 1 });
  });

  it("B6: the message names every field, five codes and the overflow (spec 6)", () => {
    const fields = ["capacity_rate_hours", "end_cell_voltage", "capacity_ref_temp_c"] as const;
    const errors: BasisFieldError[] = Array.from({ length: 7 }, (_, index) =>
      fields.map((field) => ({
        row: index + 1,
        systemCode: `PB-${index + 1}`,
        field,
        message: `${field} is required on a new or changed row (OD-39)`,
      })),
    ).flat();
    const message = basisMissingMessage(errors);
    for (const field of fields) {
      expect(message.split(field)).toHaveLength(2);
    }
    for (const code of ["PB-1", "PB-2", "PB-3", "PB-4", "PB-5"]) {
      expect(message).toContain(code);
    }
    expect(message).toContain("and 2 more");
    expect(message).not.toContain("PB-6");
    expect(message).toContain("nothing written");
  });

  it("B7 (A4): a data_vintage-only change needs the basis (spec 1)", async () => {
    mockLoad.mockResolvedValue(stateWith([liveOf(noBasis(), { data_vintage: "2025" })]));
    const refused = await runPublisherUpsert(DB, input([noBasis()]));
    expect(refused.ok).toBe(false);
    if (refused.ok || refused.kind !== "basis_missing") return;
    expect(refused.errors).toHaveLength(3);

    const accepted = await runPublisherUpsert(DB, input([parsedRow()]));
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(accepted.result.counts.changed).toBe(1);
  });
});
