/**
 * EBATT-317 Sprint 5 §8.A runtime acceptance — browser-free, same-origin probe.
 *
 * Disproves the live-Worker-500 class for POST /api/v1/admin/atlas/promote-product
 * against a REAL Workers runtime. Two legs:
 *
 *   1. ALWAYS (the load-bearing live-edge gate): an UNAUTHENTICATED POST to the
 *      route must return 401 — never a 500/503. This is the leg the deployer runs
 *      against the live edge when `preview:local` hangs (iwo-dbos-stack#43).
 *   2. FULL SEEDED JOURNEY (only when a fixture super_admin cookie + the local
 *      `/kb` HMAC secret are supplied): seed mfr+product+cert via signed `/kb`,
 *      PUT curation + 3 discharge rows (EBATT-316 routes), promote (link_only) →
 *      2xx and visible in `GET /api/v1/batteries`; re-promote without overwrite →
 *      409; a mirror-mode doc pointed at a private IP → 422 naming the ref (zero
 *      writes); retry as link_only with overwrite → 2xx.
 *
 * Reuses verify-atlas-promotion-foundation.ts's `/kb` HMAC harness (sign
 * `${ts}\n${rawBody}`, headers x-atlas-signature + x-atlas-timestamp; the secret is
 * a TESTER-generated local value, NEVER production). Env-gated self-skip; exit 0 =
 * pass/skip, exit 1 = fail.
 *
 * Run (tester):
 *   wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   tsx scripts/seed-admin-role-update-e2e.ts        # or any super_admin session
 *     (required even for the always-run page leg: without E2E_SUPER_ADMIN_COOKIE
 *     it falls back to the super_admin session this seed creates — EBATT-566)
 *   npm run preview:local
 *   E2E_PREVIEW_BASE_URL=http://localhost:8788 ATLAS_INGEST_SECRET=<local> \
 *     E2E_SUPER_ADMIN_COOKIE='ebatt_session=<id>' \
 *     tsx scripts/verify-atlas-promotion.ts
 */
export {};

import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE as ROLE_FIXTURE } from "./seed-admin-role-update-e2e";

const BASE_URL = process.env.E2E_PREVIEW_BASE_URL ?? "http://localhost:8788";
const SECRET = process.env.ATLAS_INGEST_SECRET;
const COOKIE = process.env.E2E_SUPER_ADMIN_COOKIE;
/**
 * EBATT-566: /admin-atlas-7 is gated server-side to super_admin, so the always-run
 * page-serve leg needs a super_admin session. E2E_SUPER_ADMIN_COOKIE when set,
 * otherwise the one leg 0140 seeds (scripts/seed-admin-role-update-e2e.ts). The
 * full journey below still keys on SECRET && COOKIE, so this fallback un-skips nothing.
 */
const PAGE_COOKIE = COOKIE || `ebatt_session=${ROLE_FIXTURE.superAdminSessionId}`;
const KB_PATH = "/api/v1/admin/atlas-ingest/kb";
const PROMOTE_PATH = "/api/v1/admin/atlas/promote-product";
const ISO = "2026-07-16T00:00:00Z";
const RUN = "ebatt317-ra";
const PRODUCT_ID = `${RUN}-prod`;
const MODEL = "EBATT317-RA-MODEL";
const encoder = new TextEncoder();

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

async function sign(body: string, ts: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(SECRET as string), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const buf = await crypto.subtle.sign("HMAC", key, encoder.encode(`${ts}\n${body}`));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function seedKb(certs: object[]): Promise<number> {
  const raw = JSON.stringify({
    run_id: RUN,
    manufacturers: [{
      manufacturer_id: `${RUN}-mfr`, name: "EBATT-317 RA vendor", crm_stage: "lead",
      atlas_stage: "under_review", created_at: ISO, updated_at: ISO,
    }],
    products: [{
      product_id: PRODUCT_ID, manufacturer_id: `${RUN}-mfr`, chemistry: "lifepo4",
      application_type: "telecom_dc", model_number: MODEL,
      source_url: "https://example.com/ds.pdf", created_at: ISO, updated_at: ISO,
    }],
    certificates: certs,
  });
  const ts = Math.floor(Date.now() / 1000);
  // #557: bounded. retries stays at the SPEC §4.3 default of 0 — this seeds
  // manufacturer/product/certificate rows, so a replay would double-write the
  // fixtures the seeded journey below then asserts against.
  const res = await probeFetch(
    `${BASE_URL}${KB_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-atlas-signature": await sign(raw, ts), "x-atlas-timestamp": String(ts) },
      body: raw,
    },
    { label: "§8.A atlas /kb seed" },
  );
  return res.status;
}

async function admin(method: string, path: string, body?: unknown): Promise<{ status: number; text: string }> {
  // #557: bounded, non-retrying — callers use this for PUT curation and POST
  // promote-product, which mutate; the 409 re-promote leg depends on the first
  // call having happened exactly once (SPEC §4.3).
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {
      method,
      headers: { cookie: COOKIE as string, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    },
    { label: `§8.A atlas admin ${method} ${path}` },
  );
  return { status: res.status, text: res.text };
}

async function main(): Promise<void> {
  console.log(`[§8.A] promote-product runtime acceptance against ${BASE_URL}`);

  // Leg 1 (always): unauth POST → 401, never 500.
  // #557: bounded. Rejected at auth before any write, but retries stays 0 — a
  // POST that starts returning 2xx would be the very regression this leg exists
  // to catch, and a retry would then write twice (SPEC §4.3).
  const unauth = await probeFetch(
    `${BASE_URL}${PROMOTE_PATH}`,
    {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ atlasProductId: PRODUCT_ID, documents: [] }),
    },
    { label: "§8.A atlas unauth promote" },
  );
  check("unauth POST → 401 (not 500)", unauth.status === 401, `got ${unauth.status}`);

  // Page-serve (always, EBATT-318 Sprint 4): GET /admin-atlas-7 → 200 HTML
  // titled "Atlas Review" (the <title> carries it); this proves the list-badge
  // code did not break SSR. The page is gated server-side to super_admin
  // (EBATT-566), so this leg sends PAGE_COOKIE — leg 0140's super_admin session
  // unless E2E_SUPER_ADMIN_COOKIE is set — and runs even in the skip-early path.
  // redirect: "manual" makes a login redirect fail the leg visibly (non-200)
  // instead of being followed to /auth/login.
  // #557: bounded. Read-only, but retries stays at the default 0 on purpose —
  // a silent retry would paper over the preview stall this spec exists to
  // surface, and this is the leg that runs even in the skip-early path.
  const page = await probeFetch(
    `${BASE_URL}/admin-atlas-7`,
    { redirect: "manual", headers: { cookie: PAGE_COOKIE } },
    { label: "§8.A atlas admin page serve" },
  );
  const pageHtml = page.text;
  check(
    "GET /admin-atlas-7 → 200 HTML (not 500)",
    page.status === 200 && /Atlas Review/.test(pageHtml),
    `got ${page.status}`,
  );

  if (!SECRET || !COOKIE) {
    console.log("skipped: set ATLAS_INGEST_SECRET + E2E_SUPER_ADMIN_COOKIE to run the full seeded journey");
    return finish();
  }

  const goodCert = { certificate_id: `${RUN}-cert`, manufacturer_id: `${RUN}-mfr`, product_id: PRODUCT_ID, cert_type: "iec_62619", issuer: "TUV", document_url: "https://example.com/cert.pdf", created_at: ISO };
  check("seed /kb (good cert)", (await seedKb([goodCert])) < 300);

  const curation = await admin("PUT", `/api/v1/admin/atlas/products/${PRODUCT_ID}/curation`, {
    cell_count: 15, length_mm: 500, width_mm: 200, height_mm: 300,
    corrected_nominal_voltage: 48, corrected_capacity_ah: 190,
    chemistry_mapped: "LiFePO4", chemistry_confirmed: true,
  });
  check("PUT curation → 200", curation.status === 200, `got ${curation.status} ${curation.text}`);

  const discharge = await admin("PUT", `/api/v1/admin/atlas/products/${PRODUCT_ID}/discharge-rates`, {
    rates: [
      { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100 },
      { end_voltage_vpc: 1.8, duration_minutes: 120, amps: 80 },
      { end_voltage_vpc: 1.85, duration_minutes: 240, amps: 50 },
    ],
  });
  check("PUT 3 discharge rates → 200", discharge.status === 200, `got ${discharge.status} ${discharge.text}`);

  // Step 2: promote link_only → 2xx.
  const promo = await admin("POST", PROMOTE_PATH, {
    atlasProductId: PRODUCT_ID, overrideSourceBalance: true,
    documents: [{ ref: `${RUN}-cert`, mode: "link_only" }],
  });
  check("promote link_only → 2xx", promo.status >= 200 && promo.status < 300, `got ${promo.status} ${promo.text}`);

  const list = await admin("GET", "/api/v1/batteries");
  check("GET /api/v1/batteries → 200 containing the promoted model", list.status === 200 && list.text.includes(MODEL), `got ${list.status}`);

  // EBATT-318 Sprint 4 — the reviewer-UI surfaces the promoted product drives:
  // (a) review detail marks the product promoted:true (stage-independent), and
  // (b) the review list's promoted_product_count for the manufacturer is >= 1.
  // The seeded manufacturer stays under_review in eBatt D1 after promote — the
  // stage flip goes through the remote Atlas API (promote-client.ts), never a
  // direct eBatt-D1 atlas_stage write — so the stage=under_review list filter is
  // safe (R2 resolved). `found=` keeps a genuine miss distinct from count 0.
  const detail = await admin("GET", `/api/v1/admin/atlas/review/${RUN}-mfr`);
  const detailJson = JSON.parse(detail.text);
  const prod = detailJson?.result?.products?.find(
    (p: { product_id: string; promoted: boolean }) => p.product_id === PRODUCT_ID,
  );
  check(
    "review detail → product promoted:true",
    detail.status === 200 && prod?.promoted === true,
    `got ${detail.status}, promoted=${prod?.promoted}`,
  );

  const listReview = await admin(
    "GET",
    `/api/v1/admin/atlas/review?stage=under_review&sort=created_at&page=1&pageSize=20&q=${encodeURIComponent("EBATT-317 RA vendor")}`,
  );
  const listJson = JSON.parse(listReview.text);
  const mfr = listJson?.result?.items?.find(
    (i: { manufacturer_id: string; promoted_product_count: number }) =>
      i.manufacturer_id === `${RUN}-mfr`,
  );
  check(
    "review list → promoted_product_count >= 1",
    listReview.status === 200 && (mfr?.promoted_product_count ?? 0) >= 1,
    `got ${listReview.status}, count=${mfr?.promoted_product_count}, found=${!!mfr}`,
  );

  // Step 4a: re-promote without overwriteExisting → 409.
  const dup = await admin("POST", PROMOTE_PATH, { atlasProductId: PRODUCT_ID, overrideSourceBalance: true, documents: [] });
  check("re-promote without overwrite → 409", dup.status === 409, `got ${dup.status} ${dup.text}`);

  // Step 3: a mirror-mode doc pointed at a private IP → 422 naming the ref, zero writes.
  const badCert = { certificate_id: `${RUN}-cert-bad`, manufacturer_id: `${RUN}-mfr`, product_id: PRODUCT_ID, cert_type: "iec_62620", issuer: "TUV", document_url: "https://127.0.0.1/evil.pdf", created_at: ISO };
  check("seed /kb (private-IP cert)", (await seedKb([badCert])) < 300);
  const mirror = await admin("POST", PROMOTE_PATH, {
    atlasProductId: PRODUCT_ID, overwriteExisting: true, overrideSourceBalance: true,
    documents: [{ ref: `${RUN}-cert-bad`, mode: "mirror" }],
  });
  check("mirror private-IP doc → 422 naming the ref", mirror.status === 422 && mirror.text.includes(`${RUN}-cert-bad`), `got ${mirror.status} ${mirror.text}`);

  // Step 4b: retry as link_only with overwrite → 2xx.
  const retry = await admin("POST", PROMOTE_PATH, {
    atlasProductId: PRODUCT_ID, overwriteExisting: true, overrideSourceBalance: true,
    documents: [{ ref: `${RUN}-cert`, mode: "link_only" }],
  });
  check("retry link_only with overwrite → 2xx", retry.status >= 200 && retry.status < 300, `got ${retry.status} ${retry.text}`);

  finish();
}

function finish(): void {
  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] promote-product runtime acceptance passed (or skipped cleanly).");
  process.exit(0);
}

main().catch((err) => {
  console.error(`FAIL: probe errored: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
