/**
 * Booking-flag inlining guard (regression test for the EBATT-291 false-go-live).
 *
 * The cal.com "Book your call" step is gated on a CLIENT-side read:
 *   bookingEnabled = process.env.NEXT_PUBLIC_EXPERT_BOOKING_ENABLED === "true"
 * (src/components/expert/AskAnExpertModal.tsx). For a "use client" component that
 * value is INLINED at `next build`, NOT read at runtime — so wrangler.jsonc `vars`
 * (server-runtime only) never reach it. When the flag lived only in wrangler vars,
 * the deployed client bundle inlined `undefined === "true"` → false → the booking
 * step was dead-code-eliminated and never rendered (the exact bug a human hit live).
 *
 * This guard asserts, against the freshly built client bundle, that the flag was
 * inlined as "true" (so the booking step shipped). It is the deterministic, no-auth,
 * no-browser catch that a server-env check (the EBATT-291 deployer) cannot give.
 *
 * Run AFTER a production build:  npm run build && npm run verify:booking-flag
 * Exit 0 = booking step shipped; exit 1 = the flag did not inline (regression).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const STATIC_DIR = process.env.BOOKING_GUARD_DIR ?? ".next/static";
const BOOKING_URL = "book.ethospower.ai/vanya"; // NEXT_PUBLIC_CALCOM_BOOKING_URL value
const BOOK_CALL = "Book your call"; // the booking-step heading
const RAW_FLAG = "NEXT_PUBLIC_EXPERT_BOOKING_ENABLED"; // must be fully replaced by the literal

function* walkJs(dir: string): Generator<string> {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return; // dir absent → handled by the zero-hit assertions below
  }
  for (const e of entries) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) yield* walkJs(p);
    else if (p.endsWith(".js")) yield p;
  }
}

let urlHits = 0;
let bookCallHits = 0;
let rawFlagHits = 0;
for (const f of walkJs(STATIC_DIR)) {
  const js = readFileSync(f, "utf8");
  if (js.includes(BOOKING_URL)) urlHits++;
  if (js.includes(BOOK_CALL)) bookCallHits++;
  if (js.includes(RAW_FLAG)) rawFlagHits++;
}

const checks: Array<[string, boolean, string]> = [
  ["booking URL inlined in the client bundle", urlHits > 0, `${urlHits} chunk(s)`],
  [`"${BOOK_CALL}" step shipped (not tree-shaken)`, bookCallHits > 0, `${bookCallHits} chunk(s)`],
  [
    "flag fully inlined (no raw process.env reference left)",
    rawFlagHits === 0,
    `${rawFlagHits} chunk(s) still reference ${RAW_FLAG}`,
  ],
];

console.log(`[booking-flag guard] scanning ${STATIC_DIR}`);
let failed = false;
for (const [name, ok, detail] of checks) {
  console.log(`  ${ok ? "PASS" : "FAIL"}  RA-${name} — ${detail}`);
  if (!ok) failed = true;
}
if (failed) {
  console.error(
    "\n[booking-flag guard] FAIL: the booking step did NOT ship in the client bundle.\n" +
      "  Ensure NEXT_PUBLIC_EXPERT_BOOKING_ENABLED='true' is INLINED at build — it must be in\n" +
      "  next.config.ts `env` (committed, build-inlined), NOT only wrangler.jsonc `vars`.",
  );
  process.exit(1);
}
console.log("[booking-flag guard] OK — the cal.com booking step shipped.");
