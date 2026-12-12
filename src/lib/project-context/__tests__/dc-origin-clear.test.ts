/**
 * EBATT-684 Sprint 2 — a DCSC save clears the escalation origin (spec §4.5, case 13). Recorder
 * D1 (the dc-origin.test.ts pattern): it records the prepared SQL and binds of the one UPDATE.
 */
import { describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import { patchProjectContext } from "../queries";
import type { ProjectContextPatch } from "../types";

interface RecordedStatement {
  sql: string;
  binds: unknown[];
}

function createRecorderDb(): { db: D1Database; prepared: RecordedStatement[] } {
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
          return null;
        },
        async run() {
          // No row matched: patchProjectContext returns null without a re-read.
          return { results: [], success: true, meta: { changes: 0 } };
        },
      };
      return stmt;
    },
  };
  return { db: db as unknown as D1Database, prepared };
}

const ORG_SCOPE = { kind: "org", orgId: "org-1", userId: "u-1", role: "owner", projectAccess: "all" } as const;
const CLEAR_ID = "dc_origin_standard_system_id = NULL";
const CLEAR_VERSION = "dc_origin_standard_system_version = NULL";

function updateOf(prepared: RecordedStatement[]): RecordedStatement {
  const update = prepared.find((p) => p.sql.startsWith("UPDATE project_contexts"));
  if (!update) throw new Error("no UPDATE prepared");
  return update;
}

describe("EBATT-684 patchProjectContext origin clear", () => {
  it("13: should null both origin columns when the patch names dcSystemResult, beside stage", async () => {
    const { db, prepared } = createRecorderDb();
    const patch = { dcSystemResult: { candidateCount: 1 }, stage: 3 } as unknown as ProjectContextPatch;
    await patchProjectContext(db, "pc-1", ORG_SCOPE, patch);
    const update = updateOf(prepared);
    expect(update.sql).toContain(CLEAR_ID);
    expect(update.sql).toContain(CLEAR_VERSION);
    // The fragments bind nothing: stage and the JSON value, then id + org params.
    expect(update.binds.slice(0, 3)).toEqual([JSON.stringify({ candidateCount: 1 }), 3, "pc-1"]);
  });

  it("13b: should null both origin columns when dcSystemResult is cleared to null", async () => {
    const { db, prepared } = createRecorderDb();
    await patchProjectContext(db, "pc-1", ORG_SCOPE, { dcSystemResult: null } as unknown as ProjectContextPatch);
    expect(updateOf(prepared).sql).toContain(CLEAR_ID);
  });

  it("13c: should leave the origin untouched on a patch that does not name dcSystemResult", async () => {
    const { db, prepared } = createRecorderDb();
    await patchProjectContext(db, "pc-1", ORG_SCOPE, { stage: 3, name: "Renamed" } as unknown as ProjectContextPatch);
    const update = updateOf(prepared);
    expect(update.sql).not.toContain("dc_origin_standard_system_id");
    expect(update.sql).not.toContain("dc_origin_standard_system_version");
  });
});
