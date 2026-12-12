/**
 * EBATT-961 §8.A Runtime Acceptance — the preview's migrated local D1 has the T1 testimonials
 * shape and the home page is unchanged. Browser-free; one local-D1 read plus one GET.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- testimonials-store
 *
 * Legs (each prints `PASS  RA-TS-…` / `FAIL  RA-TS-…`; exit 1 on any FAIL or zero legs):
 *   RA-TS-home  GET / returns 200 and carries the eBatt title (the testimonials work changed
 *               nothing observable on the home page yet).
 *   RA-TS-col   PRAGMA table_info(testimonials) lists the 17 T1 columns in order; `id` is the
 *               only primary-key column; the seven §6 NOT NULL columns report notnull = 1 and the
 *               nine nullable columns report notnull = 0; no column name contains `email`.
 *   RA-TS-idx   PRAGMA index_info is tenant_id,status,decided_at for
 *               idx_testimonials_tenant_status_decided and user_id for idx_testimonials_user.
 *   RA-TS-null  a withdrawn-shaped row inserted with the five blankable columns omitted reads back
 *               all five as NULL.
 *   RA-TS-cleanup  no `ra961-` row remains after the probe.
 *
 * Never self-skips: a missing local D1 file, table, column or index and a non-200 home are recorded
 * FAILs. Every seed literal is built by `sqlLit` (plan §2.2 ruling 4), never interpolated raw.
 */
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const HTTP_OK = 200;
const HOME_TITLE = "<title>eBatt.ai";

const COLUMNS = [
  "id", "tenant_id", "user_id", "body", "byline", "name_style", "company_permission",
  "features_ticked", "features_proven", "content_sha256", "consent_version", "status",
  "submitted_at", "decided_at", "decided_by", "withdrawn_at", "github_issue_number",
];

const NOT_NULL_COLUMNS = [
  "tenant_id", "user_id", "name_style", "company_permission", "consent_version", "status",
  "submitted_at",
];

const NULLABLE_COLUMNS = [
  "body", "byline", "features_ticked", "features_proven", "content_sha256", "decided_at",
  "decided_by", "withdrawn_at", "github_issue_number",
];

const BLANKABLE_COLUMNS = [
  "body", "byline", "features_ticked", "features_proven", "content_sha256",
];

const ID = "ra961-null";
const PROBE_ROW_PREFIX = "ra961-%";

const probe = createProbe("EBATT-961");

const rows = (sql: string): Record<string, unknown>[] => runSqlite(sql);

async function main(): Promise<void> {
  const ready = await probeFetch(`${BASE_URL}/`, { method: "GET" }, { label: "EBATT-961 preview" });
  probe.check(
    "TS-home",
    ready.status === HTTP_OK && ready.text.includes(HOME_TITLE),
    `GET / returned HTTP ${ready.status}`,
  );

  await probe.leg("TS-col", async () => {
    const table = rows("PRAGMA table_info(testimonials)");
    if (table.length === 0) return "testimonials is absent from the preview's local D1";
    const names = table.map((row) => String(row.name));
    if (JSON.stringify(names) !== JSON.stringify(COLUMNS)) {
      return `columns ${names.join(",")} do not equal the T1 list`;
    }
    if (names.some((name) => name.toLowerCase().includes("email"))) {
      return "a column name contains email";
    }
    const byName = new Map(table.map((row) => [String(row.name), row]));
    const primaryKeys = table.filter((row) => row.pk === 1).map((row) => String(row.name));
    if (JSON.stringify(primaryKeys) !== JSON.stringify(["id"])) {
      return `primary key columns are ${primaryKeys.join(",") || "none"}, expected id`;
    }
    for (const name of NOT_NULL_COLUMNS) {
      if (byName.get(name)?.notnull !== 1) return `${name} is not NOT NULL`;
    }
    for (const name of NULLABLE_COLUMNS) {
      if (byName.get(name)?.notnull !== 0) return `${name} is not nullable`;
    }
    return null;
  });

  await probe.leg("TS-idx", async () => {
    const index = (name: string): string =>
      rows(`PRAGMA index_info(${name})`).map((row) => String(row.name)).join(",");
    const composite = index("idx_testimonials_tenant_status_decided");
    const user = index("idx_testimonials_user");
    if (composite !== "tenant_id,status,decided_at") {
      return `composite index is ${composite || "absent"}`;
    }
    if (user !== "user_id") return `user index is ${user || "absent"}`;
    return null;
  });

  try {
    runSqlite(
      `DELETE FROM testimonials WHERE id = ${sqlLit(ID)};
INSERT INTO testimonials (id, tenant_id, user_id, name_style, consent_version, status)
VALUES (${sqlLit(ID)}, ${sqlLit("ebatt")}, ${sqlLit("ra961-probe")}, ${sqlLit("initial")}, ${sqlLit("testimonial-consent@1")}, ${sqlLit("withdrawn")});`,
    );
    const written = rows(
      `SELECT ${BLANKABLE_COLUMNS.join(", ")} FROM testimonials WHERE id = ${sqlLit(ID)}`,
    )[0];
    await probe.leg("TS-null", async () =>
      written && BLANKABLE_COLUMNS.every((column) => written[column] === null)
        ? null
        : "the withdrawn-shaped row did not store all five blankable columns as NULL",
    );
  } finally {
    let cleanup: string | null = null;
    try {
      runSqlite(`DELETE FROM testimonials WHERE id LIKE ${sqlLit(PROBE_ROW_PREFIX)};`);
      const remaining = Number(
        rows(`SELECT COUNT(*) AS n FROM testimonials WHERE id LIKE ${sqlLit(PROBE_ROW_PREFIX)}`)[0]
          ?.n ?? -1,
      );
      cleanup = remaining === 0 ? null : `${remaining} ra961- row(s) remain`;
    } catch (err) {
      cleanup = `cleanup threw: ${errorText(err)}`;
    }
    probe.check("TS-cleanup", cleanup === null, cleanup ?? "probe rows remain");
  }
}

main()
  .catch((error) => probe.fail("TS-setup", errorText(error)))
  .finally(() => probe.finish());
