/**
 * EBATT-315 Sprint 2 §8.A runtime acceptance — browser-free, same-origin probe.
 *
 * Disproves the live-Worker-500 class for the widened Atlas `/kb` receiver: POSTs
 * HMAC-signed dumps to a REAL Workers runtime and asserts the widened cert_type
 * taxonomy + product provenance are ACCEPTED (2xx, not a stale-enum 400, not 500),
 * and that a legacy-shape dump still parses (R9). Signs `${ts}\n${rawBody}` with
 * HMAC-SHA256 hex (mirrors src/lib/api/hmac-webhook.ts).
 *
 * Tester runs (PRODUCTION secret is NEVER used for this gate):
 *   wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npm run preview:local                      # any Workers runtime on the base URL
 *   E2E_PREVIEW_BASE_URL=http://localhost:8788 ATLAS_INGEST_SECRET=<local-secret> \
 *     tsx scripts/verify-atlas-promotion-foundation.ts
 * Then optionally confirm persistence via `wrangler d1 execute --local`:
 *   SELECT cert_type FROM atlas_certificates WHERE certificate_id='ebatt315-cert-1';
 *   SELECT source_url, source_pdf_sha256 FROM atlas_products WHERE product_id='ebatt315-prod-1';
 *
 * Self-skips (exit 0) when env is absent. Exit 0 = pass/skip; exit 1 = failure.
 */
import { probeFetch } from "./lib/probe-fetch";

export {}; // module scope — keeps BASE_URL/main out of the global tsx script namespace

const BASE_URL = process.env.E2E_PREVIEW_BASE_URL ?? "http://localhost:8788";
const SECRET = process.env.ATLAS_INGEST_SECRET;
const KB_PATH = "/api/v1/admin/atlas-ingest/kb";
const ISO = "2026-07-16T00:00:00Z";
const encoder = new TextEncoder();

async function sign(body: string, ts: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(SECRET as string),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const buf = await crypto.subtle.sign("HMAC", key, encoder.encode(`${ts}\n${body}`));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Manufacturer included so cert/product FKs to atlas_manufacturers are satisfiable
// on a real round-trip (writer inserts in FK-declaration order).
const mfr = {
  manufacturer_id: "ebatt315-mfr-1", name: "EBATT-315 RA probe vendor",
  crm_stage: "lead", atlas_stage: "under_review", created_at: ISO, updated_at: ISO,
};

/** A dump with one product + one certificate, optionally carrying provenance/new type. */
function dump(runId: string, prod: Record<string, unknown>, certType: string) {
  return {
    run_id: runId,
    manufacturers: [mfr],
    products: [{
      product_id: `${runId}-prod`, manufacturer_id: mfr.manufacturer_id,
      chemistry: "lifepo4", application_type: "telecom_dc", model_number: "SBS-190F",
      created_at: ISO, updated_at: ISO, ...prod,
    }],
    certificates: [{
      certificate_id: `${runId}-cert`, manufacturer_id: mfr.manufacturer_id,
      cert_type: certType, issuer: "TUV Rheinland", created_at: ISO,
    }],
  };
}

async function post(body: object): Promise<{ status: number; text: string }> {
  const raw = JSON.stringify(body);
  const ts = Math.floor(Date.now() / 1000);
  // #557: bounded; retries default 0 (a retry would re-INSERT the fixed ids).
  const res = await probeFetch(`${BASE_URL}${KB_PATH}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-atlas-signature": await sign(raw, ts),
      "x-atlas-timestamp": String(ts),
    },
    body: raw,
  });
  return { status: res.status, text: res.text };
}

async function main(): Promise<void> {
  if (!SECRET) {
    console.log("skipped: set E2E_PREVIEW_BASE_URL + ATLAS_INGEST_SECRET to run the /kb round-trip");
    process.exit(0);
  }
  const failures: string[] = [];
  const cases: Array<[string, object]> = [
    // widened: new cert_type + product provenance
    ["ebatt315-ra-widened", dump("ebatt315-ra-widened",
      { product_id: "ebatt315-prod-1", source_url: "https://example.com/datasheet.pdf", source_pdf_sha256: "a".repeat(64) },
      "type_test_report")],
    // legacy: old cert_type, no provenance (R9)
    ["ebatt315-ra-legacy", dump("ebatt315-ra-legacy", {}, "iec_62619")],
  ];
  for (const [label, body] of cases) {
    const { status, text } = await post(body);
    if (status < 200 || status >= 300) {
      failures.push(`${label}: expected 2xx, got ${status}: ${text}`);
    } else {
      console.log(`ok: ${label} accepted (${status})`);
    }
  }
  if (failures.length > 0) {
    for (const f of failures) console.error(`FAIL: ${f}`);
    process.exit(1);
  }
  console.log("PASS: widened /kb accepts new taxonomy + provenance and legacy dumps");
  process.exit(0);
}

main().catch((err) => {
  console.error(`FAIL: probe errored: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
