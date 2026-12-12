/**
 * EBATT-319 Sprint 4 §8.A runtime acceptance — browser-free, same-origin probe.
 *
 * Exercises the whole EBATT-319 Atlas→Catalog lifecycle surface against a REAL
 * Workers runtime (`npm run preview:local` / the live edge), NOT a vitest mock.
 * Structured as the donor `verify-atlas-promotion.ts`: env-gated self-skip, one
 * `check()` per assertion, `exit 0 = pass/skip`, `exit 1 = any real failure`.
 *
 *   Leg A (ALWAYS — the load-bearing live-edge gate, runs with no fixtures):
 *     - POST /api/v1/admin/atlas-ingest (any body) → 404  (§8.A #4, decommission proof)
 *     - unauth POST /api/v1/admin/batteries/{id}/deactivate → 401, never 500  (§8.A #5a)
 *     - GET /api/v1/batteries → 200 (authed) / 401 (unauth), NEVER 5xx  (list surface serves)
 *
 *   Leg B — LIFECYCLE (only when E2E_SUPER_ADMIN_COOKIE + ATLAS_INGEST_SECRET set):
 *     seed a promoted, rate-less battery via signed /kb + curation + promote
 *     (no discharge PUT → has_discharge_data:false), then:
 *     - GET /api/v1/batteries contains it with has_discharge_data:false  (§8.A #1)
 *     - super_admin deactivate → 2xx; absent from GET /api/v1/batteries and
 *       POST /api/v1/batteries/search; GET /api/v1/batteries/{id} still 200 with
 *       deactivated:true; reactivate → back in the list  (§8.A #2)
 *     - user-role deactivate → 403 (only when E2E_USER_COOKIE set)  (§8.A #5b)
 *
 *   Leg B — DOCUMENT ROUND-TRIP (only when a cookie + E2E_MIRROR_DOC_ID +
 *     E2E_LINKONLY_DOC_ID set — battery_documents.id is a random UUID with no
 *     HTTP enumeration route, so the operator supplies the ids they seeded):
 *     - mint token for the MIRRORED doc → GET download → 200 bytes; sha256 matches
 *       E2E_MIRROR_DOC_SHA256 when supplied  (§8.A #3a)
 *     - mint token for the LINK-ONLY doc → { source_url }, no token  (§8.A #3b)
 *
 * NOTE (route reconciliation vs SPEC §8.A prose):
 *   - The search surface is `POST /api/v1/batteries/search` with body { query }
 *     — NOT `GET .../search?q=` as the §8.A prose reads. This probe hits the real
 *     route.
 *   - `GET /api/v1/batteries` is unconditionally auth-gated (Sprint 1 disclosure):
 *     unauth → 401, authed → 200. Leg A scopes the check accordingly (200/401,
 *     never 5xx) rather than a literal unauth-200, per the Sprint-1 flag-forward.
 *   - The preview/live env must carry SECRET_DOWNLOAD_KEY (Sprint 3) for the mint/
 *     redeem routes to sign/verify; the probe passes the minted token through and
 *     computes no token itself. No new secret is introduced by this harness.
 *
 * Run (tester / operator):
 *   wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   tsx scripts/seed-admin-role-update-e2e.ts        # or any super_admin session
 *   npm run preview:local
 *   E2E_PREVIEW_BASE_URL=http://localhost:8788 ATLAS_INGEST_SECRET=<local> \
 *     E2E_SUPER_ADMIN_COOKIE='ebatt_session=<id>' [E2E_USER_COOKIE='ebatt_session=<id>'] \
 *     [E2E_MIRROR_DOC_ID=<uuid> E2E_LINKONLY_DOC_ID=<uuid> E2E_MIRROR_DOC_SHA256=<hex>] \
 *     npm run verify:runtime:atlas-lifecycle
 */
export {};

import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.E2E_PREVIEW_BASE_URL ?? "http://localhost:8788";
const SECRET = process.env.ATLAS_INGEST_SECRET;
const COOKIE = process.env.E2E_SUPER_ADMIN_COOKIE;
const USER_COOKIE = process.env.E2E_USER_COOKIE;
const MIRROR_DOC_ID = process.env.E2E_MIRROR_DOC_ID;
const LINKONLY_DOC_ID = process.env.E2E_LINKONLY_DOC_ID;
const MIRROR_DOC_SHA256 = process.env.E2E_MIRROR_DOC_SHA256;

const KB_PATH = "/api/v1/admin/atlas-ingest/kb";
const LEGACY_PATH = "/api/v1/admin/atlas-ingest";
const PROMOTE_PATH = "/api/v1/admin/atlas/promote-product";
const LIST_PATH = "/api/v1/batteries";
const SEARCH_PATH = "/api/v1/batteries/search";
const ISO = "2026-07-16T00:00:00Z";
const RUN = "ebatt319-ra";
const PRODUCT_ID = `${RUN}-prod`;
const MODEL = "EBATT319-RA-MODEL";
const encoder = new TextEncoder();

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

async function sign(body: string, ts: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(SECRET as string),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const buf = await crypto.subtle.sign("HMAC", key, encoder.encode(`${ts}\n${body}`));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function seedKb(certs: object[]): Promise<number> {
  const raw = JSON.stringify({
    run_id: RUN,
    manufacturers: [
      {
        manufacturer_id: `${RUN}-mfr`,
        name: "EBATT-319 RA vendor",
        crm_stage: "lead",
        atlas_stage: "under_review",
        created_at: ISO,
        updated_at: ISO,
      },
    ],
    products: [
      {
        product_id: PRODUCT_ID,
        manufacturer_id: `${RUN}-mfr`,
        chemistry: "lifepo4",
        application_type: "telecom_dc",
        model_number: MODEL,
        source_url: "https://example.com/ds.pdf",
        created_at: ISO,
        updated_at: ISO,
      },
    ],
    certificates: certs,
  });
  const ts = Math.floor(Date.now() / 1000);
  const res = await probeFetch(`${BASE_URL}${KB_PATH}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-atlas-signature": await sign(raw, ts),
      "x-atlas-timestamp": String(ts),
    },
    body: raw,
  });
  return res.status;
}

async function withCookie(
  cookie: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; text: string }> {
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      cookie,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, text: res.text };
}

const admin = (method: string, path: string, body?: unknown) =>
  withCookie(COOKIE as string, method, path, body);

/** Find a battery by model_name in a `{ result: { batteries: [...] } }` list body. */
function findBattery(
  listText: string,
): { id: number; has_discharge_data?: boolean } | undefined {
  try {
    const json = JSON.parse(listText);
    const rows = json?.result?.batteries ?? [];
    return rows.find((b: { model_name?: string }) => b.model_name === MODEL);
  } catch {
    return undefined;
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] atlas-lifecycle runtime acceptance against ${BASE_URL}`);

  // ---- Leg A (always) ---------------------------------------------------

  // §8.A #4 — the legacy ungated webhook is decommissioned: any POST → 404.
  const legacy = await probeFetch(`${BASE_URL}${LEGACY_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ run_id: "decommission-probe", manufacturers: [] }),
  });
  check(
    "legacy POST /api/v1/admin/atlas-ingest → 404 (decommissioned)",
    legacy.status === 404,
    `got ${legacy.status}`,
  );

  // §8.A #5a — unauth deactivate → 401, never 500.
  const unauth = await probeFetch(`${BASE_URL}/api/v1/admin/batteries/1/deactivate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  check(
    "unauth POST …/batteries/1/deactivate → 401 (not 500)",
    unauth.status === 401,
    `got ${unauth.status}`,
  );

  // List surface still serves: authed → 200, unauth → 401 (auth gate intact,
  // Sprint 1 disclosure), NEVER 5xx.
  const listCookie = USER_COOKIE ?? COOKIE;
  const legAList = await probeFetch(`${BASE_URL}${LIST_PATH}`, {
    headers: listCookie ? { cookie: listCookie } : {},
  });
  check(
    "GET /api/v1/batteries → 200 authed / 401 unauth (never 5xx)",
    legAList.status < 500 && legAList.status === (listCookie ? 200 : 401),
    `got ${legAList.status} (cookie=${!!listCookie})`,
  );

  if (!SECRET || !COOKIE) {
    console.log(
      "skipped: set ATLAS_INGEST_SECRET + E2E_SUPER_ADMIN_COOKIE to run the seeded lifecycle leg",
    );
    return finish();
  }

  // ---- Leg B — LIFECYCLE ------------------------------------------------

  const goodCert = {
    certificate_id: `${RUN}-cert`,
    manufacturer_id: `${RUN}-mfr`,
    product_id: PRODUCT_ID,
    cert_type: "iec_62619",
    issuer: "TUV",
    document_url: "https://example.com/cert.pdf",
    created_at: ISO,
  };
  check("seed /kb (good cert)", (await seedKb([goodCert])) < 300);

  const curation = await admin(
    "PUT",
    `/api/v1/admin/atlas/products/${PRODUCT_ID}/curation`,
    {
      cell_count: 15,
      length_mm: 500,
      width_mm: 200,
      height_mm: 300,
      corrected_nominal_voltage: 48,
      corrected_capacity_ah: 190,
      chemistry_mapped: "LiFePO4",
      chemistry_confirmed: true,
    },
  );
  check("PUT curation → 200", curation.status === 200, `got ${curation.status} ${curation.text}`);

  // Promote WITHOUT any discharge-rates PUT → the battery is rate-less
  // (has_discharge_data:false). link_only doc avoids the mirror fetch.
  const promo = await admin("POST", PROMOTE_PATH, {
    atlasProductId: PRODUCT_ID,
    overrideSourceBalance: true,
    documents: [{ ref: `${RUN}-cert`, mode: "link_only" }],
  });
  check(
    "promote (rate-less, link_only) → 2xx",
    promo.status >= 200 && promo.status < 300,
    `got ${promo.status} ${promo.text}`,
  );

  // §8.A #1 — present in the list with has_discharge_data:false.
  const list1 = await admin("GET", LIST_PATH);
  const seeded = findBattery(list1.text);
  check(
    "GET /api/v1/batteries contains promoted battery with has_discharge_data:false",
    list1.status === 200 && seeded !== undefined && seeded.has_discharge_data === false,
    `got ${list1.status}, found=${!!seeded}, has_discharge_data=${seeded?.has_discharge_data}`,
  );

  if (!seeded) {
    console.log("skipped: could not resolve the seeded battery id — remaining lifecycle checks skipped");
    return finish();
  }
  const batteryId = seeded.id;

  // §8.A #2 — deactivate → 2xx; absent from list + search; by-id still 200 with
  // deactivated:true; reactivate → back in list.
  const deact = await admin("POST", `/api/v1/admin/batteries/${batteryId}/deactivate`);
  check("super_admin deactivate → 2xx", deact.status >= 200 && deact.status < 300, `got ${deact.status} ${deact.text}`);

  const list2 = await admin("GET", LIST_PATH);
  check(
    "deactivated battery absent from GET /api/v1/batteries",
    list2.status === 200 && findBattery(list2.text) === undefined,
    `got ${list2.status}`,
  );

  const search = await admin("POST", SEARCH_PATH, { query: MODEL });
  check(
    "deactivated battery absent from POST /api/v1/batteries/search",
    search.status === 200 && !search.text.includes(MODEL),
    `got ${search.status}`,
  );

  const byId = await admin("GET", `/api/v1/batteries/${batteryId}`);
  let byIdDeactivated: boolean | undefined;
  try {
    byIdDeactivated = JSON.parse(byId.text)?.result?.battery?.deactivated;
  } catch {
    byIdDeactivated = undefined;
  }
  check(
    "GET /api/v1/batteries/{id} still 200 with deactivated:true",
    byId.status === 200 && byIdDeactivated === true,
    `got ${byId.status}, deactivated=${byIdDeactivated}`,
  );

  const react = await admin("POST", `/api/v1/admin/batteries/${batteryId}/reactivate`);
  check("super_admin reactivate → 2xx", react.status >= 200 && react.status < 300, `got ${react.status} ${react.text}`);

  const list3 = await admin("GET", LIST_PATH);
  check(
    "reactivated battery back in GET /api/v1/batteries",
    list3.status === 200 && findBattery(list3.text) !== undefined,
    `got ${list3.status}`,
  );

  // §8.A #5b — user-role deactivate → 403 (only when a user fixture is supplied).
  if (USER_COOKIE) {
    const userDeact = await withCookie(
      USER_COOKIE,
      "POST",
      `/api/v1/admin/batteries/${batteryId}/deactivate`,
    );
    check("user-role deactivate → 403 (never 500)", userDeact.status === 403, `got ${userDeact.status}`);
  } else {
    console.log("skipped: set E2E_USER_COOKIE to check user-role deactivate → 403");
  }

  // ---- Leg B — DOCUMENT ROUND-TRIP --------------------------------------
  // battery_documents.id is a random UUID with no HTTP enumeration route, so the
  // operator supplies the ids of a mirrored + a link-only doc they seeded.
  if (MIRROR_DOC_ID && LINKONLY_DOC_ID) {
    // §8.A #3a — mint for a MIRRORED doc → { token } → GET download → 200 bytes.
    const mint = await admin(
      "POST",
      `/api/v1/batteries/documents/${MIRROR_DOC_ID}/download-token`,
    );
    let token: string | undefined;
    try {
      token = JSON.parse(mint.text)?.result?.token;
    } catch {
      token = undefined;
    }
    check("mint token for mirrored doc → 200 { token }", mint.status === 200 && typeof token === "string", `got ${mint.status}`);

    if (token) {
      const dl = await probeFetch(`${BASE_URL}/api/v1/batteries/documents/download/${token}`, {
        headers: { cookie: COOKIE as string },
      });
      const bytes = new Uint8Array(dl.rawBody);
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const sha = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      const shaOk = MIRROR_DOC_SHA256 ? sha === MIRROR_DOC_SHA256 : bytes.length > 0;
      check(
        "redeem mirrored-doc token → 200 bytes match sha256",
        dl.status === 200 && shaOk,
        `got ${dl.status}, bytes=${bytes.length}${MIRROR_DOC_SHA256 ? `, sha=${sha}` : ""}`,
      );
    }

    // §8.A #3b — mint for a LINK-ONLY doc → { source_url }, no token.
    const linkMint = await admin(
      "POST",
      `/api/v1/batteries/documents/${LINKONLY_DOC_ID}/download-token`,
    );
    let linkBody: { source_url?: string; token?: string } = {};
    try {
      linkBody = JSON.parse(linkMint.text)?.result ?? {};
    } catch {
      linkBody = {};
    }
    check(
      "mint token for link-only doc → { source_url }, no token",
      linkMint.status === 200 && typeof linkBody.source_url === "string" && linkBody.token === undefined,
      `got ${linkMint.status}, source_url=${!!linkBody.source_url}, token=${!!linkBody.token}`,
    );
  } else {
    console.log(
      "skipped: set E2E_MIRROR_DOC_ID + E2E_LINKONLY_DOC_ID to run the document round-trip leg",
    );
  }

  finish();
}

function finish(): void {
  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] atlas-lifecycle runtime acceptance passed (or skipped cleanly).");
  process.exit(0);
}

main().catch((err) => {
  console.error(`FAIL: probe errored: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
