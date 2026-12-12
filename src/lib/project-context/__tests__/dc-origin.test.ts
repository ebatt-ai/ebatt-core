/**
 * EBATT-684 Sprint 1: the origin query module (spec §4.3, cases 5–10) plus plan case 11 — the
 * origin pair is not client-writable. Recorder D1 (the publisher-queries.test.ts pattern): it
 * records SQL and binds; the real column shape is proved by the 0096 migration test.
 */
import { describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { DcEscalatedSnapshot } from "@/lib/dc-systems/escalation";
import {
  readProjectDcOrigin,
  resolvePublishedDcSystemVersion,
  toDcOrigin,
  writeDcEscalation,
} from "../dc-origin";
import { hydrate, type ProjectContextRow } from "../hydrate";
import { patchProjectContext } from "../queries";
import { ProjectContextPatchSchema, type StudioSelection } from "../schemas";
import type { ProjectContextPatch } from "../types";

interface RecordedStatement {
  sql: string;
  binds: unknown[];
}

function createRecorderDb(
  opts: { firstResult?: Record<string, unknown> | null; changes?: number } = {},
): { db: D1Database; prepared: RecordedStatement[] } {
  const prepared: RecordedStatement[] = [];
  const db = {
    prepare(sql: string) {
      const record: RecordedStatement = { sql, binds: [] };
      prepared.push(record);
      const stmt = {
        bind(...args: unknown[]) {
          record.binds = args;
          return stmt;
        },
        async first() {
          return opts.firstResult ?? null;
        },
        async run() {
          return { results: [], success: true, meta: { changes: opts.changes ?? 0 } };
        },
      };
      return stmt;
    },
  };
  return { db: db as unknown as D1Database, prepared };
}

const ORG_SCOPE = { kind: "org", orgId: "org-1", userId: "u-1", role: "owner", projectAccess: "all" } as const;

const SNAPSHOT: DcEscalatedSnapshot = {
  requirement: {} as DcEscalatedSnapshot["requirement"],
  cheapest: null,
  smallest: null,
  candidateCount: 1,
  input: null,
  savedAt: "2026-11-10T08:00:00.000Z",
  choice: "cheapest",
  escalatedAt: "2026-11-10T08:00:00.000Z",
};

const SELECTION = { designMode: "dc" } as unknown as StudioSelection;

describe("EBATT-684 resolvePublishedDcSystemVersion", () => {
  it("5: should read the published row at the exact version under an active publisher", async () => {
    const { db, prepared } = createRecorderDb({
      firstResult: {
        id: 684001, version: 2, publisher_org_id: "org-pub", manufacturer_id: null,
        charger_model: "CHG-110", battery_model: null,
      },
    });
    const row = await resolvePublishedDcSystemVersion(db, 684001, 2);
    expect(prepared[0].sql).toContain("d.status = 'published'");
    expect(prepared[0].sql).toContain("o.status = 'active'");
    expect(prepared[0].sql).toContain("d.version = ?2");
    expect(prepared[0].binds).toEqual([684001, 2]);
    expect(row).toEqual({
      id: 684001, version: 2, publisherOrgId: "org-pub", manufacturerId: null,
      chargerModel: "CHG-110", batteryModel: null,
    });
  });

  it("5b: should return null when no published row matches", async () => {
    const { db } = createRecorderDb({ firstResult: null });
    expect(await resolvePublishedDcSystemVersion(db, 684001, 9)).toBeNull();
  });
});

describe("EBATT-684 toDcOrigin", () => {
  it("6: should build the pair only when both values are integers", () => {
    expect(toDcOrigin(7, 2)).toEqual({ standardSystemId: 7, version: 2 });
    expect(toDcOrigin(null, 2)).toBeNull();
    expect(toDcOrigin(7, null)).toBeNull();
    expect(toDcOrigin(undefined, undefined)).toBeNull();
    expect(toDcOrigin(7.5, 2)).toBeNull();
  });
});

describe("EBATT-684 writeDcEscalation", () => {
  it("7: should bind snapshot, origin pair, stage 3, selection, id, then the write-scope params", async () => {
    const { db, prepared } = createRecorderDb({ changes: 1 });
    const ok = await writeDcEscalation(db, "p-1", "u-1", {
      snapshot: SNAPSHOT, origin: { standardSystemId: 684001, version: 2 }, studioSelection: SELECTION,
    });
    expect(ok).toBe(true);
    expect(prepared[0].sql).toMatch(/^\s*UPDATE project_contexts/);
    expect(prepared[0].sql).toContain("stage = MAX(stage, ?)");
    expect(prepared[0].sql).toContain("studio_selection_json = COALESCE(?, studio_selection_json)");
    expect(prepared[0].sql).toContain("(project_contexts.user_id = ?)");
    expect(prepared[0].binds).toEqual([
      JSON.stringify(SNAPSHOT), 684001, 2, 3, JSON.stringify(SELECTION), "p-1", "u-1",
    ]);
  });

  it("7b: should use the org write predicate and return false when no row changes", async () => {
    const { db, prepared } = createRecorderDb({ changes: 0 });
    const ok = await writeDcEscalation(db, "p-1", ORG_SCOPE, {
      snapshot: SNAPSHOT, origin: { standardSystemId: 684001, version: 2 }, studioSelection: null,
    });
    expect(ok).toBe(false);
    expect(prepared[0].sql).toContain("psm.role IN (");
    expect(prepared[0].binds.slice(5)).toEqual(["p-1", "org-1", "u-1", "u-1"]);
  });

  it("8: should bind SQL NULL into the COALESCE when studioSelection is null", async () => {
    const { db, prepared } = createRecorderDb({ changes: 1 });
    await writeDcEscalation(db, "p-1", "u-1", {
      snapshot: SNAPSHOT, origin: { standardSystemId: 684001, version: 2 }, studioSelection: null,
    });
    expect(prepared[0].binds[4]).toBeNull();
  });
});

describe("EBATT-684 readProjectDcOrigin", () => {
  it("9: should read under the read scope and return the pair", async () => {
    const { db, prepared } = createRecorderDb({
      firstResult: { dc_origin_standard_system_id: 684001, dc_origin_standard_system_version: 2 },
    });
    expect(await readProjectDcOrigin(db, "p-1", ORG_SCOPE)).toEqual({ standardSystemId: 684001, version: 2 });
    expect(prepared[0].sql).toContain("project_contexts.org_id = ?");
    expect(prepared[0].sql).not.toContain("psm.role IN (");
    expect(prepared[0].binds).toEqual(["p-1", "org-1", "u-1", "u-1"]);
  });

  it("9b: should return null for a NULL pair and for no row", async () => {
    const nullPair = createRecorderDb({
      firstResult: { dc_origin_standard_system_id: null, dc_origin_standard_system_version: null },
    });
    expect(await readProjectDcOrigin(nullPair.db, "p-1", "u-1")).toBeNull();
    expect(await readProjectDcOrigin(createRecorderDb().db, "p-1", "u-1")).toBeNull();
  });
});

function makeRow(overrides: Record<string, unknown> = {}): ProjectContextRow {
  return {
    id: "p-1", user_id: "u-1", name: "Test", stage: 1, project_type: "battery",
    dc_system_result_json: null, ...overrides,
  } as ProjectContextRow;
}

describe("EBATT-684 hydrate dcOrigin", () => {
  it("10: should set dcOrigin from both columns, and null when the columns are absent", () => {
    const escalated = hydrate(makeRow({
      dc_origin_standard_system_id: 684001, dc_origin_standard_system_version: 2,
    }));
    expect(escalated.dcOrigin).toEqual({ standardSystemId: 684001, version: 2 });
    expect(hydrate(makeRow()).dcOrigin).toBeNull();
    expect(hydrate(makeRow({
      dc_origin_standard_system_id: null, dc_origin_standard_system_version: null,
    })).dcOrigin).toBeNull();
  });
});

describe("EBATT-684 dcOrigin is not client-writable", () => {
  const dcOrigin = { standardSystemId: 684001, version: 2 };

  it("11: should reject dcOrigin in the strict PATCH schema", () => {
    expect(ProjectContextPatchSchema.safeParse({ dcOrigin }).success).toBe(false);
  });

  it("11b: should prepare no UPDATE when a library patch names dcOrigin", async () => {
    const { db, prepared } = createRecorderDb({ changes: 1 });
    const patch: ProjectContextPatch = { dcOrigin };
    await patchProjectContext(db, "p-1", "u-1", patch);
    expect(prepared.length).toBeGreaterThan(0);
    expect(prepared.some((s) => /^\s*UPDATE/i.test(s.sql))).toBe(false);
  });
});
