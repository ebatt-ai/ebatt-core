/**
 * EBATT-647 Sprint 3: admin-route census.
 *
 * Every `src/app` entry file (route.ts / page.tsx) that calls
 * `requireRole(…, "admin")` or holds a `requirePlatformRole` site must be
 * classified here as either:
 *
 *  - operator_only — reads every tenant's rows or writes the global catalogue;
 *    the guard MUST be `requirePlatformRole` (operator staff only), or
 *  - tenant_scoped — every read/write is bound to the request tenant; a
 *    tenant's own admin may use it, so it keeps `requireRole`.
 *
 * A new admin route that is not added here fails test 1, so it cannot ship
 * without a recorded decision (spec §1.2, §5 Sprint 3).
 *
 * LIMIT (plan S3-R2): the regexes are deliberately narrow. A route written
 * `requireRole(auth.context, "admin" as const)` or split across several lines
 * escapes the population entirely. Test 5's exact-count tripwire catches a
 * regex that stops matching routes it used to match, not a new oddly formatted
 * one. Do not widen the regexes without re-deriving the population — test 5
 * pinned it at 28/16/12 before EBATT-657, 38/26/12 after EBATT-658,
 * 39/27/12 after EBATT-671's operator review-queue route, 40/28/12 after
 * EBATT-701's interview cohorts route, 41/29/12 after EBATT-705's cohort
 * gate route, 42/30/12 after EBATT-705's single-cohort route, and 43/31/12 after
 * EBATT-707's cohort invitations route.
 *
 * EBATT-707 Sprint 3 adds the send and revoke routes: 45/33/12.
 *
 * EBATT-710 Sprint 5 adds the question-bank route: 46/34/12.
 *
 * EBATT-711 Sprint 4 adds the catalogue reviewer action route: 47/35/12.
 *
 * EBATT-714 Sprint 2 adds the catalogue evidence store and file routes: 49/37/12.
 *
 * EBATT-714 Sprint 3 adds the catalogue review queue route: 50/38/12.
 *
 * EBATT-714 Sprint 4 adds the catalogue review console page: 51/39/12.
 *
 * EBATT-718 Sprint 2 adds the battery-vs-datasheet comparison route: 52/40/12.
 * EBATT-717 Sprint 2 adds the operator custodian export route: 53/41/12 (both landed; recounted on the merged tree).
 *
 * EBATT-718 Sprint 4 adds the battery comparison's prepare route: 54/42/12.
 *
 * EBATT-720 Sprint 2 adds the operator respondent-withdraw route: 55/43/12.
 *
 * EBATT-721 Sprint 1 adds the operator interview response list route: 56/44/12 (recounted on the merged tree).
 *
 * EBATT-721 Sprint 2 adds the operator interview response detail route: 57/45/12 (recounted on the merged tree).
 *
 * EBATT-721 Sprint 3 adds the operator interview review write route: 58/46/12 (recounted on the merged tree).
 *
 * EBATT-721 Sprint 4 adds the operator interview verdicts write route: 59/47/12 (recounted on the merged tree).
 *
 * EBATT-721 Sprint 5 adds the operator interview evidence board route: 60/48/12 (recounted on the merged tree).
 *
 * EBATT-726 Sprint 4 adds the operator interview export route: 61/49/12 (recounted on the merged tree).
 *
 * EBATT-728 Sprint 1 adds the interview operator console page: 62/50/12.
 *
 * EBATT-727 Sprint 4 adds the operator interview artefact download route: 63/51/12 (recounted on
 * the merged tree).
 *
 * EBATT-861 Sprint 1 adds the feedback screenshot stream route: 64/52/12.
 *
 * EBATT-882 Sprint 4 adds the reviewed-design orders route: 65/53/12.
 *
 * EBATT-884 Sprint 5 adds the operator vendor-statements route: 67/55/12.
 *
 * EBATT-889 Sprint 4 adds the operator account-deletion preview and log routes: 69/57/12.
 *
 * EBATT-898 Sprint 3 adds the operator account-deletion execute route: 70/58/12.
 *
 * EBATT-900 Sprint 3 adds the operator account-deletion sweep route: 71/59/12.
 *
 * EBATT-918 Sprint 2 adds the credits diagnostics route: 72/60/12.
 *
 * EBATT-928 Sprint 1 adds the operator AI model-config route: 73/61/12.
 *
 * EBATT-924 Sprint 3 adds the operator reply-check route: 74/62/12.
 *
 * EBATT-936 Sprint 1 adds the operator tool dry-run route: 75/63/12.
 *
 * EBATT-934 Sprint 3 adds the operator public-issues sync route: 76/64/12 (recounted on the merged tree).
 *
 * EBATT-951 Sprint 2 adds the operator public-issues list route: 77/65/12 (recounted on the merged tree).
 *
 * EBATT-951 Sprint 3 adds the operator public-issues row PATCH and hide routes: 79/67/12 (recounted on the merged tree).
 *
 * EBATT-951 Sprint 4 adds the operator public-issues terms and sources routes: 81/69/12 (recounted on the merged tree).
 *
 * EBATT-965 Sprint 3 adds the battery current-map read-back/save route: 82/70/12.
 *
 * EBATT-967 Sprint 1 adds the operator testimonials list route: 83/71/12 (recounted on the merged tree).
 *
 * EBATT-967 Sprint 2 adds the operator testimonials decision route: 84/72/12.
 *
 * EBATT-967 Sprint 4 adds the operator testimonials tally route: 85/73/12.
 *
 * Static-source only: `readdirSync` + `readFileSync` + regex, no compiler API.
 * Runs under Vitest only; no Node builtin reaches a Worker module.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const REPO_ROOT = join(__dirname, "..", "..");
const APP_DIR = join(REPO_ROOT, "src", "app");
const ENTRY_FILE = /^(route\.ts|page\.tsx)$/;
const ADMIN_FLOOR = /requireRole\(\s*[^,()]+,\s*["']admin["']\s*\)/;
const ANY_ADMIN_ROLE = /requireRole\(\s*[^,()]+,\s*["'](admin|super_admin)["']\s*\)/;
const PLATFORM_GUARD = /requirePlatformRole\(\s*[^,()]+,\s*["'](admin|super_admin)["']\s*\)/;
const TENANT_BINDING = /context\.tenantId|requestTenant\(|resolveTenant(FromHost)?\(/;

/**
 * A `src/app` entry file that keeps a `requireRole(…, "super_admin")` role check must be
 * named here with the reason it is not operator-only. D5 (ebatt-bugfix-2026-11d) asserts the
 * list EMPTY: every super_admin-floor surface calls requirePlatformRole, which reads the
 * operator-org fact. A file matching SUPER_ADMIN_FLOOR and not listed here fails test 6.
 */
const SUPER_ADMIN_TENANT_SCOPED: ReadonlyArray<string> = [];
const SUPER_ADMIN_FLOOR = /requireRole\(\s*[^,()]+,\s*["']super_admin["']\s*\)/;

/** The D5 predicate, extracted so test 7 can exercise it on fixture source text. */
function superAdminFloorLeaks(
  file: string,
  text: string,
  allow: ReadonlyArray<string> = SUPER_ADMIN_TENANT_SCOPED,
): boolean {
  return SUPER_ADMIN_FLOOR.test(text) && !allow.includes(file);
}

type AdminRouteClass = "operator_only" | "tenant_scoped";

/** Repo-relative path → decision. Every admin site must appear. */
const ADMIN_ROUTE_CENSUS: Readonly<Record<string, AdminRouteClass>> = {
  "src/app/api/v1/admin/quotes/route.ts": "operator_only",
  "src/app/api/v1/admin/review-queue/route.ts": "operator_only",
  // EBATT-671 Sprint 5 — platform-operator review of publisher publications.
  "src/app/api/v1/admin/dc-systems/review-queue/route.ts": "operator_only",
  // EBATT-711 Sprint 4 — the catalogue reviewer action (operator staff only, session only).
  "src/app/api/v1/admin/catalogue/reviews/route.ts": "operator_only",
  // EBATT-714 Sprint 2 — the catalogue evidence store and file routes (operator staff only, session only).
  "src/app/api/v1/admin/catalogue/evidence/route.ts": "operator_only",
  "src/app/api/v1/admin/catalogue/evidence/[id]/route.ts": "operator_only",
  // EBATT-714 Sprint 3 — the catalogue review queue route (operator staff only, session only).
  "src/app/api/v1/admin/catalogue/queue/route.ts": "operator_only",
  // EBATT-714 Sprint 4 — the catalogue review console page (operator staff only).
  "src/app/admin-catalogue-review/page.tsx": "operator_only",
  // EBATT-718 Sprint 2 — the battery-vs-datasheet comparison route (operator staff only, session only).
  "src/app/api/v1/admin/catalogue/battery-compare/route.ts": "operator_only",
  // EBATT-718 Sprint 4 — the battery comparison's prepare route (operator staff only, session only).
  "src/app/api/v1/admin/catalogue/battery-compare/prepare/route.ts": "operator_only",
  // EBATT-701 Sprint 5 — interview cohorts (operator staff only).
  "src/app/api/v1/admin/interviews/cohorts/route.ts": "operator_only",
  // EBATT-705 Sprint 3 — interview cohort gate (operator staff only).
  "src/app/api/v1/admin/interviews/cohorts/[id]/gate/route.ts": "operator_only",
  // EBATT-705 Sprint 4 — single interview cohort read/patch (operator staff only).
  "src/app/api/v1/admin/interviews/cohorts/[id]/route.ts": "operator_only",
  // EBATT-707 Sprint 1 — cohort invitations (operator staff only).
  "src/app/api/v1/admin/interviews/cohorts/[id]/invitations/route.ts": "operator_only",
  // EBATT-707 Sprint 3 — send and revoke an interview invitation (operator staff only).
  "src/app/api/v1/admin/interviews/invitations/[id]/send/route.ts": "operator_only",
  "src/app/api/v1/admin/interviews/invitations/[id]/route.ts": "operator_only",
  // EBATT-710 Sprint 5 — interview question bank (operator staff only).
  "src/app/api/v1/admin/interviews/bank/route.ts": "operator_only",
  // EBATT-720 Sprint 2 — the operator withdraw/erase-contact route (operator staff only, session only).
  "src/app/api/v1/admin/interviews/respondents/[id]/withdraw/route.ts": "operator_only",
  // EBATT-721 Sprint 1 — the operator interview response list (operator staff only, session only).
  "src/app/api/v1/admin/interviews/responses/route.ts": "operator_only",
  // EBATT-721 Sprint 2 — the operator interview response detail (operator staff only, session only).
  "src/app/api/v1/admin/interviews/responses/[id]/route.ts": "operator_only",
  // EBATT-721 Sprint 3 — the operator interview review write (operator staff only, session only).
  "src/app/api/v1/admin/interviews/responses/[id]/review/route.ts": "operator_only",
  // EBATT-721 Sprint 4 — the operator interview verdict write (operator staff only, session only).
  "src/app/api/v1/admin/interviews/responses/[id]/verdicts/route.ts": "operator_only",
  // EBATT-721 Sprint 5 — the operator interview evidence board (operator staff only, session only).
  "src/app/api/v1/admin/interviews/evidence/route.ts": "operator_only",
  // EBATT-726 Sprint 4 — the operator interview answer export (operator staff only, session only).
  "src/app/api/v1/admin/interviews/export/route.ts": "operator_only",
  // EBATT-728 Sprint 1 — the interview operator console page (operator staff only, admin floor).
  "src/app/admin-interviews/page.tsx": "operator_only",
  // EBATT-727 Sprint 4 — the operator interview artefact download (operator staff only, session only).
  "src/app/api/v1/admin/interviews/artefacts/[id]/download/route.ts": "operator_only",
  "src/app/api/v1/dc-systems/import/route.ts": "operator_only",
  // EBATT-717 Sprint 2 — operator custodian export (the file carries prices; operator staff only).
  "src/app/api/v1/dc-systems/export/route.ts": "operator_only",
  "src/app/api/v1/batteries/import/route.ts": "operator_only",
  // EBATT-965 Sprint 3 — the current-map read-back and operator save (read: signed-in; write: operator).
  "src/app/api/v1/batteries/[id]/current-map/route.ts": "operator_only",
  "src/app/api/v1/cabinets/import/route.ts": "operator_only",
  "src/app/api/v1/admin/batteries/[id]/deactivate/route.ts": "operator_only",
  "src/app/api/v1/admin/batteries/[id]/reactivate/route.ts": "operator_only",
  "src/app/api/v1/admin/cabinets/approve/route.ts": "operator_only",
  "src/app/api/v1/admin/extractions/route.ts": "operator_only",
  "src/app/api/v1/admin/manufacturers/route.ts": "operator_only",
  "src/app/api/v1/admin/manufacturers/[id]/route.ts": "operator_only",
  "src/app/api/v1/admin/manufacturers/[id]/approve/route.ts": "operator_only",
  "src/app/api/v1/admin/manufacturers/[id]/reject/route.ts": "operator_only",
  "src/app/api/v1/admin/vendor-listings/route.ts": "operator_only",
  "src/app/api/v1/admin/vendor-listings/[id]/route.ts": "operator_only",
  "src/app/api/v1/admin/vendor-services/[id]/route.ts": "operator_only",
  // EBATT-657 Sprint 1 — swapped to requirePlatformRole (operator-org membership).
  "src/app/api/v1/admin/atlas/products/[productId]/curation/route.ts": "operator_only",
  "src/app/api/v1/admin/atlas/products/[productId]/discharge-rates/route.ts": "operator_only",
  "src/app/api/v1/admin/atlas/review/[manufacturerId]/route.ts": "operator_only",

  // EBATT-657 Sprint 2 — swapped to requirePlatformRole (operator-org membership).
  "src/app/api/v1/admin/atlas/manufacturers/[manufacturerId]/tier/route.ts": "operator_only",
  "src/app/api/v1/admin/atlas/review/[manufacturerId]/decision/route.ts": "operator_only",
  "src/app/api/v1/admin/migrate-legacy-uploads/route.ts": "operator_only",

  // EBATT-657 Sprint 3 — swapped to requirePlatformRole (operator-org membership).
  "src/app/admin-atlas-7/page.tsx": "operator_only",
  "src/app/api/v1/admin/atlas/review/route.ts": "operator_only",
  "src/app/api/v1/admin/users/[id]/role/route.ts": "operator_only",

  // User-facing route: any signed-in user may read their own workflow. The platform guard
  // gates ONLY the payment bypass (EBATT-658 D3), not access — so "operator_only" here means
  // "holds a platform guard", not "operator-staff-only surface".
  "src/app/api/v1/design-package/data/route.ts": "operator_only",

  // EBATT-861 Sprint 1 — feedback screenshots, operator staff only (#2793, PRD P2 / OD-2).
  "src/app/api/v1/admin/feedback/screenshots/[feedbackId]/route.ts": "operator_only",

  // EBATT-918 Sprint 2 — the operator credit diagnostics route (operator staff only, session only).
  "src/app/api/credits/debug/route.ts": "operator_only",

  // EBATT-882 Sprint 4 — the operator Reviewed-design Orders list and status change.
  "src/app/api/v1/admin/design-reviews/route.ts": "operator_only",
  // EBATT-883 Sprint 5 — the operator monthly usage report (operator staff only).
  "src/app/api/v1/admin/usage/route.ts": "operator_only",
  // EBATT-884 Sprint 5 — the operator vendor-statements report (operator staff only).
  "src/app/api/v1/admin/statements/route.ts": "operator_only",
  // EBATT-928 Sprint 1 — the operator AI model-config report (operator staff only).
  "src/app/api/v1/admin/ai/model-config/route.ts": "operator_only",
  // EBATT-924 Sprint 3 — the operator reply check (operator staff only).
  "src/app/api/v1/admin/ai/reply-check/route.ts": "operator_only",
  // EBATT-936 Sprint 1 — the operator model-free tool dry-run (operator staff only).
  "src/app/api/v1/admin/ai/tool-dry-run/route.ts": "operator_only",
  // EBATT-934 Sprint 3 — the operator public-issues sync (operator staff only, session-bearing admin).
  "src/app/api/v1/admin/public-issues/sync/route.ts": "operator_only",
  // EBATT-951 Sprint 2 — the operator public-issues list (operator staff only, session-bearing admin).
  "src/app/api/v1/admin/public-issues/route.ts": "operator_only",
  // EBATT-951 Sprint 3 — the operator public-issues row PATCH (operator staff only, session-bearing admin).
  "src/app/api/v1/admin/public-issues/[ref]/route.ts": "operator_only",
  // EBATT-951 Sprint 3 — the operator public-issues hide link (operator staff only, session-bearing admin).
  "src/app/api/v1/admin/public-issues/[ref]/hide/route.ts": "operator_only",
  // EBATT-951 Sprint 4 — the operator public-issues terms route (operator staff only).
  "src/app/api/v1/admin/public-issues/terms/route.ts": "operator_only",
  // EBATT-951 Sprint 4 — the operator public-issues sources route (operator staff only).
  "src/app/api/v1/admin/public-issues/sources/route.ts": "operator_only",
  // EBATT-889 Sprint 4 — the operator account-deletion preview and log routes (operator staff only).
  "src/app/api/v1/admin/account-deletions/route.ts": "operator_only",
  "src/app/api/v1/admin/account-deletions/preview/route.ts": "operator_only",
  // EBATT-898 Sprint 3 — the operator account-deletion execute route (operator staff only).
  "src/app/api/v1/admin/account-deletions/[id]/execute/route.ts": "operator_only",
  // EBATT-900 Sprint 3 — the operator account-deletion sweep route (operator staff only).
  "src/app/api/v1/admin/account-deletions/[id]/sweep/route.ts": "operator_only",
  // EBATT-967 Sprint 1 — the operator testimonials list (operator staff only, session-bearing admin).
  "src/app/api/v1/admin/testimonials/route.ts": "operator_only",
  // EBATT-967 Sprint 2 — the operator approve/decline/take-down (operator staff only, session-bearing admin).
  "src/app/api/v1/admin/testimonials/[id]/decision/route.ts": "operator_only",
  // EBATT-967 Sprint 4 — the operator feature tally (operator staff only, session-bearing admin).
  "src/app/api/v1/admin/testimonials/tally/route.ts": "operator_only",

  // Host tenant → getSession(…, tenant.id), :44-48
  "src/app/admin-13/page.tsx": "tenant_scoped",
  // auth.context.tenantId, :69
  "src/app/api/v1/admin/ai-feedback/route.ts": "tenant_scoped",
  // :59
  "src/app/api/v1/admin/ai-feedback/aggregate/route.ts": "tenant_scoped",
  // :122
  "src/app/api/v1/admin/ai-feedback/export/route.ts": "tenant_scoped",
  // :69-73, canWriteComponent
  "src/app/api/v1/admin/components/[id]/route.ts": "tenant_scoped",
  // :66
  "src/app/api/v1/admin/expert-requests/route.ts": "tenant_scoped",
  // resolveTenant, :102-106
  "src/app/api/v1/admin/extract-datasheet/route.ts": "tenant_scoped",
  // resolveTenant, :107-117
  "src/app/api/v1/admin/extract-datasheet/[id]/approve/route.ts": "tenant_scoped",
  // :65
  "src/app/api/v1/admin/users/route.ts": "tenant_scoped",
  // :53
  "src/app/api/v1/admin/users/[id]/route.ts": "tenant_scoped",
  // :42
  "src/app/api/v1/components/export/route.ts": "tenant_scoped",
  // :67
  "src/app/api/v1/components/import/route.ts": "tenant_scoped",
};

/** Every route.ts / page.tsx under src/app, as repo-relative POSIX paths. */
function appEntryFiles(dir: string = APP_DIR): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return appEntryFiles(full);
    return ENTRY_FILE.test(name) ? [relative(REPO_ROOT, full).split(sep).join("/")] : [];
  });
}

/** The census population: files with an admin-floor requireRole or any platform guard. */
function adminRouteFiles(): string[] {
  return appEntryFiles().filter((file) => {
    const text = readFileSync(join(REPO_ROOT, file), "utf8");
    return ADMIN_FLOOR.test(text) || PLATFORM_GUARD.test(text);
  });
}

function readRoute(file: string): string {
  return readFileSync(join(REPO_ROOT, file), "utf8");
}

const censusEntries = Object.entries(ADMIN_ROUTE_CENSUS);
const operatorOnly = censusEntries.filter(([, c]) => c === "operator_only");
const tenantScoped = censusEntries.filter(([, c]) => c === "tenant_scoped");

describe("admin-route census (EBATT-647)", () => {
  it("should classify every admin route", () => {
    const files = adminRouteFiles();
    const unclassified = files.filter((file) => !(file in ADMIN_ROUTE_CENSUS));
    expect(
      unclassified,
      `Unclassified admin route(s): ${unclassified.join(", ")}. Add each to ADMIN_ROUTE_CENSUS as "operator_only" or "tenant_scoped".`,
    ).toEqual([]);
  });

  it("should hold no stale census entries", () => {
    const files = new Set(adminRouteFiles());
    const stale = Object.keys(ADMIN_ROUTE_CENSUS).filter((file) => !files.has(file));
    expect(stale, `Stale census entries (route removed or renamed): ${stale.join(", ")}`).toEqual([]);
  });

  it("should guard every operator-only route with requirePlatformRole", () => {
    const unguarded = operatorOnly
      .filter(([file]) => {
        const text = readRoute(file);
        return !PLATFORM_GUARD.test(text) || ANY_ADMIN_ROLE.test(text);
      })
      .map(([file]) => file);
    expect(
      unguarded,
      `operator_only route(s) not guarded by requirePlatformRole (or still calling requireRole): ${unguarded.join(", ")}`,
    ).toEqual([]);
  });

  it("should bind the request tenant in every tenant-scoped route", () => {
    const unbound = tenantScoped
      .filter(([file]) => {
        const text = readRoute(file);
        return !TENANT_BINDING.test(text) || PLATFORM_GUARD.test(text);
      })
      .map(([file]) => file);
    expect(
      unbound,
      `tenant_scoped route(s) with no tenant binding or holding a platform guard: ${unbound.join(", ")}`,
    ).toEqual([]);
  });

  it("should find the known population", () => {
    expect(adminRouteFiles().length).toBe(85);
    expect(operatorOnly.length).toBe(73);
    expect(tenantScoped.length).toBe(12);
  });

  it("should route every remaining super_admin floor through requirePlatformRole", () => {
    const leaking = appEntryFiles().filter((file) =>
      superAdminFloorLeaks(file, readRoute(file)),
    );
    expect(
      leaking,
      `super_admin-floor file(s) not calling requirePlatformRole: ${leaking.join(", ")}. Swap the call, or record the exception in SUPER_ADMIN_TENANT_SCOPED.`,
    ).toEqual([]);
  });

  it("should hold no permanent super_admin-floor exception", () => {
    expect(SUPER_ADMIN_TENANT_SCOPED).toEqual([]);
  });

  // A6: the rule must catch both real call shapes, and must yield to an allow-listed file.
  it("should match both super_admin requireRole forms and honour the allow-list", () => {
    expect(superAdminFloorLeaks("fixture-route.ts", 'const a = requireRole(auth.context, "super_admin");')).toBe(true);
    expect(superAdminFloorLeaks("fixture-page.tsx", 'if (!requireRole({ role: authResult.user.role }, "super_admin").authorized) {')).toBe(true);
    expect(superAdminFloorLeaks("fixture-ok.ts", 'const a = requirePlatformRole(auth.context, "super_admin");')).toBe(false);
    expect(superAdminFloorLeaks("allow-listed.ts", 'requireRole(auth.context, "super_admin");', ["allow-listed.ts"])).toBe(false);
  });
});
