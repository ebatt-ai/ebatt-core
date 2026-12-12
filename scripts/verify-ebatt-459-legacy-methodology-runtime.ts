/**
 * EBATT-459 §8.A runtime acceptance — the BROWSER-FREE half.
 *
 * ─── WHAT THIS PROBE ASSERTS ────────────────────────────────────────────────
 *
 *   RA-1: GET /tools/ieee-485-battery-sizing with `Cookie: ui=legacy` returns
 *         2xx/3xx — NOT 500 — and the served HTML's <html> tag carries
 *         data-ui="legacy" (`src/app/layout.tsx:119`).
 *   RA-2: the same path with NO cookie returns 2xx/3xx and data-ui="cosmic".
 *
 * That is the whole of it: the page serves, and the `ui` cookie routes to the
 * right variant. RA-1 is the Playwright file's A1; RA-2 is its A4.
 *
 * ─── WHAT THIS PROBE DOES **NOT** ASSERT — read this before citing it ───────
 *
 * **It does not see the methodology copy, and it physically cannot.**
 * `LegacyIEEE485SizingCalculator` is imported via `dynamic(..., { ssr: false })`,
 * so NONE of the accordion text — not the corrected
 * `Correction = 1 / [1 - 0.01 × (25 - T)]`, not the one-sidedness sentence, and
 * not the ABSENCE of `0.0043` / `TRF` / `Adjusted Peukert` / `Effective
 * Peukert` — is in the HTML this script fetches. Spec §3 step 2: a
 * `curl | grep` for that copy proves nothing in EITHER direction, so this probe
 * deliberately does not attempt it. A green run here says the route is healthy
 * and the variant flag works. It says NOTHING about whether the false claims
 * were retired.
 *
 * Cases A2, A3 and A5 are covered by
 * `e2e/ebatt-459-legacy-methodology-claims.runtime.spec.ts` (a real browser, on
 * a real preview) and by NOTHING ELSE. Do not report this probe as covering
 * them — a claim with no matching effect is precisely the defect class
 * EBATT-459 exists to fix.
 *
 * Prereqs:
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-legacy-methodology
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed.
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PAGE_PATH = "/tools/ieee-485-battery-sizing";

/**
 * Read the `data-ui` attribute off the <html> open tag. Anchored on `<html`
 * rather than a bare `data-ui="…"` scan so a stray occurrence anywhere in the
 * flight data cannot be mistaken for the variant flag.
 */
function readUiVariant(html: string): string | null {
  const openTag = html.match(/<html[^>]*>/i);
  if (!openTag) return null;
  const attr = openTag[0].match(/data-ui="([^"]*)"/i);
  return attr ? attr[1] : null;
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

interface PageProbe {
  status: number;
  variant: string | null;
  bytes: number;
}

async function get(cookie: string | null, label: string): Promise<PageProbe> {
  const res = await probeFetch(
    `${BASE_URL}${PAGE_PATH}`,
    { headers: cookie ? { cookie } : {} },
    { label: `§8.A EBATT-459 legacy-methodology GET ${label}` },
  );
  return {
    status: res.status,
    variant: readUiVariant(res.text),
    bytes: res.bytes,
  };
}

function dump(p: PageProbe): string {
  return `status=${p.status} data-ui=${JSON.stringify(p.variant)} bytes=${p.bytes}`;
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-459 Legacy methodology — route health + ui-variant routing ` +
      `against ${BASE_URL}. This probe does NOT inspect the accordion copy ` +
      `(ssr: false — see the file header).`,
  );

  // ---- RA-1: the Legacy variant serves ----
  console.log("\n--- RA-1: Cookie: ui=legacy — the page serves and routes to Legacy ---");
  const legacy = await get("ui=legacy", "ui=legacy");
  check(
    "RA-1a status is 2xx/3xx (not 500)",
    legacy.status >= 200 && legacy.status < 400,
    dump(legacy),
  );
  check(
    'RA-1b <html> carries data-ui="legacy"',
    legacy.variant === "legacy",
    dump(legacy),
  );

  // ---- RA-2: the cookie-free default is still Cosmic ----
  console.log("\n--- RA-2: no cookie — the default variant is still Cosmic ---");
  const cosmic = await get(null, "no cookie");
  check(
    "RA-2a status is 2xx/3xx (not 500)",
    cosmic.status >= 200 && cosmic.status < 400,
    dump(cosmic),
  );
  check(
    'RA-2b <html> carries data-ui="cosmic"',
    cosmic.variant === "cosmic",
    dump(cosmic),
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] EBATT-459 route-health and variant-routing assertions passed. " +
      "The methodology COPY is NOT covered here — see " +
      "e2e/ebatt-459-legacy-methodology-claims.runtime.spec.ts.",
  );
}

// An unreachable preview makes probeFetch THROW rather than return a status.
// Catch it so the failure is a labelled [§8.A] line and a deterministic exit 1,
// not an unhandled rejection.
void main().catch((err: unknown) => {
  console.error(
    `\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`,
  );
  process.exit(1);
});
