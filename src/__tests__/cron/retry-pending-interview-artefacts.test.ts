/**
 * EBATT-846 Sprint 3 (SPEC §5 cases 2–9, plan §15.4/§15.5): `retryPendingInterviewArtefacts` over
 * real SQLite.
 *
 * Migrations 0100 + 0101 are applied to `:memory:` with `PRAGMA foreign_keys = ON`, and the shared
 * `node:sqlite` D1 adapter runs the scan and the `UPDATE … RETURNING` as real statements. The scan
 * does not join `interview_respondents`, so 0111 (`closed_at`) is not applied: no case reads a
 * close time. Fixtures are synthetic (`ra846-s3-` ids, `@e2e.invalid` addresses). The fake bucket
 * records each delete, so object deletion is observed rather than inferred; it is copied from the
 * Sprint 2 suite's shape and not imported (plan §15.4).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type {
  D1Database, R2Bucket, R2Object, R2ObjectBody, R2Objects,
} from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql } from "../interviews/helpers/sqlite-d1";
import {
  retryPendingInterviewArtefacts,
  PENDING_ARTEFACT_BATCH,
} from "@/lib/cron/retry-pending-interview-artefacts";

const COHORT = "ra846-s3-cohort";
const R1 = "ra846-s3-rsp-1";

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

function seedCohort(id = COHORT, status = "open"): void {
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by, status)
    VALUES (${lit(id)}, 'invited', 'A4', 'RA846 synthetic cohort', 'ra846-s3-operator',
            ${lit(status)});
  `);
}

function seedRespondent(id = R1, status = "active"): void {
  db.exec(`
    INSERT INTO interview_respondents (id, cohort_id, source, status, email)
    VALUES (${lit(id)}, ${lit(COHORT)}, 'invitation', ${lit(status)}, ${lit(`${id}@e2e.invalid`)});
  `);
}

/** The key shape the storage guard accepts, unless `r2Key` overrides it (case 9). */
const artefactKey = (respondentId: string, id: string): string =>
  `interview-artefacts/${respondentId}/${id}`;

interface SeedArtefact {
  id: string;
  respondentId?: string;
  responseId?: string | null;
  status?: string;
  r2Key?: string;
}

function seedArtefact(input: SeedArtefact): void {
  const respondentId = input.respondentId ?? R1;
  db.exec(`
    INSERT INTO interview_artefacts
      (id, respondent_id, response_id, r2_key, file_name, content_type, size_bytes, sha256, status)
    VALUES (${lit(input.id)}, ${lit(respondentId)}, ${lit(input.responseId ?? null)},
            ${lit(input.r2Key ?? artefactKey(respondentId, input.id))},
            'ra846-s3-synthetic.txt', 'text/plain', 42, '${"a".repeat(64)}',
            ${lit(input.status ?? "stored")});
  `);
}

interface FakeBucket {
  bucket: R2Bucket;
  deletes: string[];
}

/** A bucket that records each delete; `reject` keys reject. */
function fakeArtefactBucket(input: { reject?: readonly string[] } = {}): FakeBucket {
  const deletes: string[] = [];
  const bucket: R2Bucket = {
    put: async (key: string): Promise<R2Object> => ({ key, size: 0, etag: "", uploaded: new Date(0) }),
    get: async (): Promise<R2ObjectBody | null> => null,
    delete: (key: string | string[]): Promise<void> => {
      const keys = Array.isArray(key) ? key : [key];
      deletes.push(...keys);
      if (keys.some((one) => (input.reject ?? []).includes(one))) {
        return Promise.reject(new Error("r2 refused the delete"));
      }
      return Promise.resolve();
    },
    head: async (): Promise<R2Object | null> => null,
    list: async (): Promise<R2Objects> => ({ objects: [], truncated: false }),
  };
  return { bucket, deletes };
}

const statusOf = async (id: string): Promise<string | null> => {
  const row = await d1.prepare("SELECT status FROM interview_artefacts WHERE id = ?1")
    .bind(id).first<{ status: string }>();
  return row?.status ?? null;
};

const artefactCount = async (): Promise<number> => {
  const row = await d1.prepare("SELECT COUNT(*) AS n FROM interview_artefacts")
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
};

/** A cohort and an active R1; every case starts from this. */
function seedBase(): void {
  seedCohort();
  seedRespondent();
}

describe("EBATT-846 Sprint 3 — retryPendingInterviewArtefacts", () => {
  it("case 2: a stored row is not scanned and is untouched", async () => {
    seedBase();
    seedArtefact({ id: "ra846-s3-stored", status: "stored" });
    const fake = fakeArtefactBucket();

    await expect(retryPendingInterviewArtefacts(d1, fake.bucket)).resolves.toEqual({
      scanned: 0, deleted: 0, stillPending: 0, failed: 0,
    });
    expect(await statusOf("ra846-s3-stored")).toBe("stored");
    expect(fake.deletes).toEqual([]);
  });

  it("case 3: a pending row whose object R2 deletes becomes deleted", async () => {
    seedBase();
    seedArtefact({ id: "ra846-s3-pending", status: "delete_pending" });
    const fake = fakeArtefactBucket();

    await expect(retryPendingInterviewArtefacts(d1, fake.bucket)).resolves.toEqual({
      scanned: 1, deleted: 1, stillPending: 0, failed: 0,
    });
    expect(await statusOf("ra846-s3-pending")).toBe("deleted");
    expect(fake.deletes).toEqual([artefactKey(R1, "ra846-s3-pending")]);
  });

  it("case 4: a refused delete stays pending and counts as failed", async () => {
    seedBase();
    seedArtefact({ id: "ra846-s3-refused", status: "delete_pending" });
    const fake = fakeArtefactBucket({ reject: [artefactKey(R1, "ra846-s3-refused")] });

    await expect(retryPendingInterviewArtefacts(d1, fake.bucket)).resolves.toEqual({
      scanned: 1, deleted: 0, stillPending: 1, failed: 1,
    });
    expect(await statusOf("ra846-s3-refused")).toBe("delete_pending");
  });

  it("case 5: a null bucket leaves every row pending", async () => {
    seedBase();
    seedArtefact({ id: "ra846-s3-null-a", status: "delete_pending" });
    seedArtefact({ id: "ra846-s3-null-b", status: "delete_pending" });

    await expect(retryPendingInterviewArtefacts(d1, null)).resolves.toEqual({
      scanned: 2, deleted: 0, stillPending: 2, failed: 2,
    });
    expect(await statusOf("ra846-s3-null-a")).toBe("delete_pending");
    expect(await statusOf("ra846-s3-null-b")).toBe("delete_pending");
  });

  it("case 6: honours the bound, then scans the remaining row on the next run", async () => {
    seedBase();
    for (const id of ["ra846-s3-bound-a", "ra846-s3-bound-b", "ra846-s3-bound-c"]) {
      seedArtefact({ id, status: "delete_pending" });
    }
    const fake = fakeArtefactBucket();

    await expect(retryPendingInterviewArtefacts(d1, fake.bucket, { limit: 2 })).resolves.toEqual({
      scanned: 2, deleted: 2, stillPending: 0, failed: 0,
    });
    expect(await statusOf("ra846-s3-bound-a")).toBe("deleted");
    expect(await statusOf("ra846-s3-bound-b")).toBe("deleted");
    expect(await statusOf("ra846-s3-bound-c")).toBe("delete_pending");

    await expect(retryPendingInterviewArtefacts(d1, fake.bucket, { limit: 2 })).resolves.toEqual({
      scanned: 1, deleted: 1, stillPending: 0, failed: 0,
    });
    expect(await statusOf("ra846-s3-bound-c")).toBe("deleted");
  });

  it("case 7: a second run after everything is deleted scans 0 rows", async () => {
    seedBase();
    seedArtefact({ id: "ra846-s3-idem", status: "delete_pending" });
    const fake = fakeArtefactBucket();

    await retryPendingInterviewArtefacts(d1, fake.bucket);
    const countAfterFirst = await artefactCount();
    await expect(retryPendingInterviewArtefacts(d1, fake.bucket)).resolves.toEqual({
      scanned: 0, deleted: 0, stillPending: 0, failed: 0,
    });
    expect(await statusOf("ra846-s3-idem")).toBe("deleted");
    expect(await artefactCount()).toBe(countAfterFirst);
  });

  it("case 8: a pending row with a NULL response id is selected without joining respondents", async () => {
    seedBase();
    seedArtefact({ id: "ra846-s3-null-response", responseId: null, status: "delete_pending" });
    const fake = fakeArtefactBucket();

    await expect(retryPendingInterviewArtefacts(d1, fake.bucket)).resolves.toEqual({
      scanned: 1, deleted: 1, stillPending: 0, failed: 0,
    });
    expect(await statusOf("ra846-s3-null-response")).toBe("deleted");
  });

  it("case 9: a key outside the artefact prefix stays pending", async () => {
    seedBase();
    seedArtefact({
      id: "ra846-s3-outside", status: "delete_pending", r2Key: "objects/ra846-s3-outside",
    });
    const fake = fakeArtefactBucket();

    await expect(retryPendingInterviewArtefacts(d1, fake.bucket)).resolves.toEqual({
      scanned: 1, deleted: 0, stillPending: 1, failed: 1,
    });
    expect(await statusOf("ra846-s3-outside")).toBe("delete_pending");
    expect(fake.deletes).toEqual([]);
  });

  it("case 9b: the default batch bound is 100", async () => {
    expect(PENDING_ARTEFACT_BATCH).toBe(100);
  });
});
