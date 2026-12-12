/**
 * EBATT-727 Sprint 2 cases 1-10 and 9a (SPEC §5, plan S2.3 Phase 3): `artefact-queries.ts` over real
 * SQLite with `PRAGMA foreign_keys = ON` and BOTH interview migrations, through the shared
 * `node:sqlite` D1 adapter. Every guard is asserted by reading the table back, and each count comes
 * from the adapter's `RETURNING` rows. Fixtures are synthetic (`ra727-` ids; A5).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql } from "./helpers/sqlite-d1";
import { INTERVIEW_ARTEFACT_MAX_FILES } from "@/lib/interviews/artefact-files";
import {
  deleteOwnArtefactRow,
  findOwnArtefact,
  findStoredArtefact,
  insertArtefact,
  listOwnArtefacts,
  markOwnArtefactPending,
  type NewArtefact,
} from "@/lib/interviews/artefact-queries";

const COHORT = "ra727-cohort";
const R1 = "ra727-rsp-1";
const R2 = "ra727-rsp-2";
const RESP = "ra727-resp-1";
const RESP_OTHER = "ra727-resp-2";
const RESP_COMPLETE = "ra727-resp-complete";

let db: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(migrationSql("interview-capture-core"));
  db.exec(migrationSql("interview-capture-transcript-artefacts"));
  ({ db: d1 } = createSqliteD1(db));
});

afterEach(() => {
  db.close();
});

/** SQL literal for the synthetic fixture values only (never a request value). */
const lit = (value: string | number | null): string =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : `'${value.replace(/'/g, "''")}'`;

function seedCohort(): void {
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
    VALUES (${lit(COHORT)}, 'invited', 'A4', 'RA727 cohort', 'ra727-operator');
  `);
}

function seedRespondent(id = R1, status = "active"): void {
  db.exec(`
    INSERT INTO interview_respondents
      (id, cohort_id, source, email, person_name, organisation_name, status)
    VALUES (${lit(id)}, ${lit(COHORT)}, 'invitation', ${lit(`${id}@e2e.invalid`)},
            'RA synthetic person', 'RA synthetic firm', ${lit(status)});
  `);
}

function seedResponse(respondentId: string, id: string, guideId = "A4", status = "in_progress"): void {
  db.exec(`
    INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version, mode, status)
    VALUES (${lit(id)}, ${lit(respondentId)}, ${lit(guideId)}, ${lit(`${guideId}@2`)}, 'form', ${lit(status)});
  `);
}

/** A row ready for `insertArtefact`; `input` overrides any field, `r2Key` follows the id otherwise. */
function newRow(input: Partial<NewArtefact> = {}): NewArtefact {
  const id = input.id ?? "ra727-art-1";
  const respondentId = input.respondentId ?? R1;
  return {
    id, respondentId, responseId: RESP, questionId: null, r2Key: `interview-artefacts/${respondentId}/${id}`,
    fileName: "ra727-synthetic.pdf", contentType: "application/pdf", sizeBytes: 42,
    sha256: "a".repeat(64), description: null, uploadedBy: "ra727-user-1", ...input,
  };
}

/** A stored row written straight to the table, for a case that needs many or a given status. */
function seedArtefact(id: string, respondentId = R1, status = "stored"): void {
  db.exec(`
    INSERT INTO interview_artefacts
      (id, respondent_id, response_id, r2_key, file_name, content_type, size_bytes, sha256, status)
    VALUES (${lit(id)}, ${lit(respondentId)}, ${lit(RESP)},
            ${lit(`interview-artefacts/${respondentId}/${id}`)}, 'ra727-synthetic.pdf',
            'application/pdf', 42, '${"a".repeat(64)}', ${lit(status)});
  `);
}

const rowById = async (id: string): Promise<Record<string, unknown> | null> =>
  d1.prepare("SELECT * FROM interview_artefacts WHERE id = ?1").bind(id).first<Record<string, unknown>>();

/** A fresh fixture: cohort, R1 with its in-progress response, R2 with its own response. */
function seedBothRespondents(): void {
  seedCohort();
  seedRespondent();
  seedResponse(R1, RESP);
  seedRespondent(R2);
  seedResponse(R2, RESP_OTHER);
}

describe("EBATT-727 Sprint 2 — artefact queries", () => {
  it("case 1: inserts for an active respondent with a linked in-progress response", async () => {
    seedBothRespondents();

    await expect(insertArtefact(d1, newRow())).resolves.toBe(true);
    expect((await rowById("ra727-art-1"))?.status).toBe("stored");
  });

  it("case 2: writes nothing for a withdrawn respondent", async () => {
    seedCohort();
    seedRespondent(R1, "withdrawn");
    seedResponse(R1, RESP);

    await expect(insertArtefact(d1, newRow())).resolves.toBe(false);
    expect(await rowById("ra727-art-1")).toBeNull();
  });

  it("case 3: refuses another respondent's response and a complete one", async () => {
    seedBothRespondents();
    seedResponse(R1, RESP_COMPLETE, "A5", "complete");

    await expect(insertArtefact(d1, newRow({ responseId: RESP_OTHER }))).resolves.toBe(false);
    await expect(insertArtefact(d1, newRow({ responseId: RESP_COMPLETE }))).resolves.toBe(false);
    expect(await rowById("ra727-art-1")).toBeNull();
  });

  it("case 4: refuses at the file cap and accepts one below it", async () => {
    seedBothRespondents();
    for (let n = 0; n < INTERVIEW_ARTEFACT_MAX_FILES - 1; n += 1) seedArtefact(`ra727-cap-${n}`);

    await expect(insertArtefact(d1, newRow({ id: "ra727-art-at" }))).resolves.toBe(true);
    await expect(insertArtefact(d1, newRow({ id: "ra727-art-over" }))).resolves.toBe(false);
  });

  it("case 5: accepts a NULL response id", async () => {
    seedBothRespondents();

    await expect(insertArtefact(d1, newRow({ responseId: null }))).resolves.toBe(true);
    expect((await rowById("ra727-art-1"))?.response_id).toBeNull();
  });

  it("case 6: a second row with the same r2_key throws", async () => {
    seedBothRespondents();
    await insertArtefact(d1, newRow({ id: "ra727-art-a" }));

    await expect(
      insertArtefact(d1, newRow({ id: "ra727-art-b", r2Key: `interview-artefacts/${R1}/ra727-art-a` })),
    ).rejects.toThrow();
  });

  it("case 7: lists only own rows, oldest first, with exactly the eight view keys", async () => {
    seedBothRespondents();
    seedArtefact("ra727-art-1");
    seedArtefact("ra727-art-2");
    seedArtefact("ra727-art-other", R2);

    const views = await listOwnArtefacts(d1, R1);

    expect(views.map((view) => view.id)).toEqual(["ra727-art-1", "ra727-art-2"]);
    expect(Object.keys(views[0]).sort()).toEqual([
      "contentType", "createdAt", "description", "fileName", "id", "questionId", "sizeBytes", "status",
    ]);
    expect(typeof views[0].sizeBytes).toBe("number");
  });

  it("case 8: findOwnArtefact refuses another respondent's id", async () => {
    seedBothRespondents();
    seedArtefact("ra727-art-other", R2);

    await expect(findOwnArtefact(d1, R1, "ra727-art-other")).resolves.toBeNull();
    await expect(findOwnArtefact(d1, R2, "ra727-art-other"))
      .resolves.toEqual({ id: "ra727-art-other", r2Key: `interview-artefacts/${R2}/ra727-art-other` });
  });

  it("case 9: delete and mark-pending refuse another respondent's row and leave it unchanged", async () => {
    seedBothRespondents();
    seedArtefact("ra727-art-other", R2);
    seedArtefact("ra727-art-mine");

    await expect(deleteOwnArtefactRow(d1, R1, "ra727-art-other")).resolves.toBe(false);
    await expect(markOwnArtefactPending(d1, R1, "ra727-art-other")).resolves.toBe(false);
    expect((await rowById("ra727-art-other"))?.status).toBe("stored");

    await expect(deleteOwnArtefactRow(d1, R1, "ra727-art-mine")).resolves.toBe(true);
    expect(await rowById("ra727-art-mine")).toBeNull();

    seedArtefact("ra727-art-mine-2");
    await expect(markOwnArtefactPending(d1, R1, "ra727-art-mine-2")).resolves.toBe(true);
    expect((await rowById("ra727-art-mine-2"))?.status).toBe("delete_pending");
  });

  it("case 9a: a pending row is never served by findStoredArtefact", async () => {
    seedBothRespondents();
    seedArtefact("ra727-art-mine");

    await expect(markOwnArtefactPending(d1, R1, "ra727-art-mine")).resolves.toBe(true);
    await expect(findStoredArtefact(d1, "ra727-art-mine")).resolves.toBeNull();
  });

  it("case 10: findStoredArtefact serves a stored row of an active respondent only", async () => {
    seedBothRespondents();
    seedRespondent("ra727-rsp-withdrawn", "withdrawn");
    seedArtefact("ra727-art-stored");
    seedArtefact("ra727-art-pending", R1, "delete_pending");
    seedArtefact("ra727-art-withdrawn", "ra727-rsp-withdrawn");

    await expect(findStoredArtefact(d1, "ra727-art-stored")).resolves.toEqual({
      id: "ra727-art-stored", r2Key: `interview-artefacts/${R1}/ra727-art-stored`,
      contentType: "application/pdf", sizeBytes: 42,
    });
    await expect(findStoredArtefact(d1, "ra727-art-pending")).resolves.toBeNull();
    await expect(findStoredArtefact(d1, "ra727-art-withdrawn")).resolves.toBeNull();
  });

  it("C10 (EBATT-846): the own list and own-row lookup hide a deleted row", async () => {
    seedBothRespondents();
    seedArtefact("ra727-art-stored");
    seedArtefact("ra727-art-pending", R1, "delete_pending");
    seedArtefact("ra727-art-deleted", R1, "deleted");

    const views = await listOwnArtefacts(d1, R1);
    expect(views.map((view) => view.id)).toEqual(["ra727-art-stored", "ra727-art-pending"]);
    await expect(findOwnArtefact(d1, R1, "ra727-art-deleted")).resolves.toBeNull();
    await expect(findOwnArtefact(d1, R1, "ra727-art-pending")).resolves.toEqual({
      id: "ra727-art-pending", r2Key: `interview-artefacts/${R1}/ra727-art-pending`,
    });
  });

  it("C11 (EBATT-846): the upload cap ignores deleted rows", async () => {
    seedBothRespondents();
    for (let n = 0; n < INTERVIEW_ARTEFACT_MAX_FILES; n += 1) {
      seedArtefact(`ra727-del-${n}`, R1, "deleted");
    }

    await expect(insertArtefact(d1, newRow({ id: "ra727-art-first" }))).resolves.toBe(true);
    for (let n = 0; n < INTERVIEW_ARTEFACT_MAX_FILES - 1; n += 1) seedArtefact(`ra727-live-${n}`);
    await expect(insertArtefact(d1, newRow({ id: "ra727-art-over" }))).resolves.toBe(false);
  });

  it("C13 (EBATT-846): mark-pending refuses a deleted row and leaves it unchanged", async () => {
    seedBothRespondents();
    seedArtefact("ra727-art-deleted", R1, "deleted");
    const before = await rowById("ra727-art-deleted");

    await expect(markOwnArtefactPending(d1, R1, "ra727-art-deleted")).resolves.toBe(false);
    expect(await rowById("ra727-art-deleted")).toEqual(before);
    expect((await rowById("ra727-art-deleted"))?.status).toBe("deleted");
  });
});
