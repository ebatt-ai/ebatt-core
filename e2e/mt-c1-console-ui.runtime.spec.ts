/**
 * EBATT-680 §8.A Sprint 3 (non-gating) — the withdraw CLICK itself, on a real
 * Workers preview build.
 *
 * The browser-free probe proves the screen's exact request init on workerd
 * (RA-680f): viewer 403, admin 200. It cannot click. This spec seeds a
 * localhost session whose acting org is org_kereru as an admin, opens the
 * console, presses Withdraw → Confirm withdraw and asserts both the rendered
 * "Withdrew 1 row of RA680-W." status line and the D1 row's status.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set
 * by playwright.preview.config.ts). It also skips when E2E_PREVIEW_BASE_URL
 * points at a non-localhost external preview; a localhost preview shares the
 * repo-root `.wrangler/state` D1 that runSqlite opens, so it is reachable.
 *
 * Non-gating: spec §8.A keeps this out of .github/workflows/e2e-runtime-browser.yml's
 * path allowlist. The gating proof of the click is T3.2 (jsdom, exactly one
 * POST) plus RA-680f (workerd). Cleanup is scoped to RA680-W and this fixture's
 * ids only, never `LIKE 'RA680-%'`, so a concurrently running probe is safe.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql
 *   npm run test:e2e:runtime -- e2e/mt-c1-console-ui.runtime.spec.ts
 */
import { test, expect } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { runSqlite } from "../scripts/lib/local-d1-sqlite";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
/** A preview on this machine shares the repo-root `.wrangler/state` D1 that runSqlite opens. */
const PREVIEW_HOST = process.env.E2E_PREVIEW_BASE_URL
  ? new URL(process.env.E2E_PREVIEW_BASE_URL).hostname
  : "";
const EXTERNAL_PREVIEW =
  PREVIEW_HOST !== "" && PREVIEW_HOST !== "localhost" && PREVIEW_HOST !== "127.0.0.1";

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL.";
const EXTERNAL_SKIP_REASON =
  "Needs the LOCAL D1 (runSqlite); a non-localhost external preview's database is unreachable.";

const PAGE_PATH = "/publisher/standard-systems";
const SYSTEM_CODE = "RA680-W";

/** A3: only regex-safe values are interpolated; every other value is a fixed literal. */
const FIXTURE = {
  userId: "680e0000-0000-4000-8000-000000000003",
  email: "ra680-e2e@e2e.invalid",
  sessionId: "680e0000-0000-4000-8000-000000000003e2e680wbcookie",
  tenantId: "ebatt",
  orgId: "org_kereru",
} as const;

function cleanup(): void {
  runSqlite(`DELETE FROM dc_systems WHERE system_code = '${SYSTEM_CODE}';
DELETE FROM memberships WHERE user_id = '${FIXTURE.userId}';
DELETE FROM user_sessions WHERE id = '${FIXTURE.sessionId}';
DELETE FROM users WHERE id = '${FIXTURE.userId}';`);
}

/** Clone one custodian-published row to org_kereru as RA680-W v1 published.
 *  The column list comes from PRAGMA table_info, like the probe's cloneRow. */
function seedRow(): void {
  const template = runSqlite(
    "SELECT id FROM dc_systems WHERE publisher_org_id = 'org_ebatt' AND status = 'published' ORDER BY id LIMIT 1",
  );
  if (template.length !== 1) {
    throw new Error(
      "local D1 has no published org_ebatt custodian row to clone — migrate and seed local D1 through 0064/0090",
    );
  }
  const columns = runSqlite("PRAGMA table_info(dc_systems)")
    .map((row) => String(row.name))
    .filter((column) => column !== "id");
  const overrides: Record<string, string> = {
    publisher_org_id: `'${FIXTURE.orgId}'`,
    system_code: `'${SYSTEM_CODE}'`,
    version: "1",
    status: "'published'",
    published_at: '"created_at"',
    superseded_by: "NULL",
  };
  const columnList = columns.map((column) => `"${column}"`).join(", ");
  const selectList = columns.map((column) => overrides[column] ?? `"${column}"`).join(", ");
  runSqlite(
    `INSERT INTO dc_systems (${columnList}) SELECT ${selectList} FROM dc_systems ` +
      "WHERE publisher_org_id = 'org_ebatt' AND status = 'published' ORDER BY id LIMIT 1",
  );
}

function seed(): void {
  cleanup();
  runSqlite(`INSERT OR REPLACE INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  ('${FIXTURE.userId}', '${FIXTURE.email}', 1, 'e2e.invalid', 'business',
   'RA', '680W', 'active', '${FIXTURE.tenantId}', 'user');
INSERT OR REPLACE INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  ('${FIXTURE.sessionId}', '${FIXTURE.userId}', '${FIXTURE.tenantId}',
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, '${FIXTURE.orgId}');
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES ('${FIXTURE.userId}', '${FIXTURE.orgId}', 'admin', 'operator');`);
  seedRow();
}

/** Every status of the fixture code, in SQL order (fixed-literal SQL). */
function statuses(): string[] {
  return runSqlite(
    `SELECT status FROM dc_systems WHERE system_code = '${SYSTEM_CODE}' ORDER BY version`,
  ).map((row) => String(row.status));
}

test("[680-S3] an org admin withdraws a code from the console and D1 shows it withdrawn", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
  test.setTimeout(120_000);

  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  seed();
  try {
    await context.addCookies([
      { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL },
    ]);

    await page.goto(`${baseURL}${PAGE_PATH}`);
    await page.getByRole("button", { name: `Withdraw ${SYSTEM_CODE}` }).click({
      timeout: 30_000,
    });
    await page.getByRole("button", { name: "Confirm withdraw" }).click();

    await expect(page.getByRole("status")).toContainText(
      `Withdrew 1 row of ${SYSTEM_CODE}.`,
      { timeout: 30_000 },
    );
    expect(statuses()).toEqual(["withdrawn"]);
  } finally {
    cleanup();
  }
});
