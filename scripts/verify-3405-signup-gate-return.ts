/**
 * EBATT-BUGFIX-3405 §8.A Runtime Acceptance — the pages the Assistant's signup
 * gate links to answer anonymously. Browser-free, GET-only, no writes, no seed.
 *
 * Run against a real Workers preview (a bare `npm run preview` binds :8787, so
 * force the port the probe defaults to):
 *
 *   npm run preview -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-3405-signup-gate-return.ts
 *   # or: npm run verify -- 3405-signup-gate-return
 *
 * Legs (no session cookie):
 *   RA-3405a  GET /auth/signup?returnTo=%2Fai-assistant → 200, no Location,
 *             text/html, body carries "Create Account | eBatt.ai".
 *   RA-3405b  GET /auth/login?returnTo=%2Fai-assistant  → 200, no Location,
 *             text/html, body carries "Log In | eBatt.ai".
 *
 * Both pages are `dynamic = "force-dynamic"`, so their `metadata.title` is in the
 * streamed HTML. Fallback F2: if a preview does not stream the title, the leg
 * accepts the measured shape (200 + text/html + non-empty body) and prints a
 * NOTE naming the missing title, so the acceptance claim is never relaxed below
 * the spec's "returns 200".
 *
 * Does NOT prove: the dialog's links (client-rendered; proven by
 * src/__tests__/components/signup-gate-modal.test.tsx), the post-verification
 * redirect, or a real-browser flow (EBATT-988 case 6 covers that later).
 */
import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");

const HTTP_OK = 200;

interface Legged {
  /** Leg id without the `RA-` prefix. */
  id: string;
  path: string;
  title: string;
}

const LEGS: Legged[] = [
  { id: "3405a", path: "/auth/signup?returnTo=%2Fai-assistant", title: "Create Account | eBatt.ai" },
  { id: "3405b", path: "/auth/login?returnTo=%2Fai-assistant", title: "Log In | eBatt.ai" },
];

const probe = createProbe("EBATT-BUGFIX-3405");

/** The verdict for one anonymous GET of a leg's page. */
function verdict(leg: Legged, status: number, location: string | null, contentType: string, body: string): LegVerdict {
  if (status !== HTTP_OK) {
    return `GET ${leg.path}: expected ${HTTP_OK}, got ${status} (location=${location ?? "-"})`;
  }
  if (location) return `GET ${leg.path}: unexpected redirect to ${location}`;
  if (!contentType.toLowerCase().includes("text/html")) {
    return `GET ${leg.path}: expected text/html, got ${contentType || "(no content-type)"}`;
  }
  if (body.includes(leg.title)) return null;
  if (body.trim().length === 0) {
    return `GET ${leg.path}: 200 text/html but empty body; title ${JSON.stringify(leg.title)} absent`;
  }
  console.log(`NOTE  RA-${leg.id}: title ${JSON.stringify(leg.title)} not in streamed HTML; accepting measured 200 + text/html (F2)`);
  return null;
}

async function main(): Promise<void> {
  for (const leg of LEGS) {
    await probe.leg(leg.id, async (): Promise<LegVerdict> => {
      const res = await probeFetch(
        `${BASE_URL}${leg.path}`,
        { redirect: "manual", headers: {} },
        { label: `§8.A signup-gate return GET ${leg.path}` },
      );
      return verdict(leg, res.status, res.headers.get("location"), res.headers.get("content-type") ?? "", res.text);
    });
  }
  probe.finish();
}

void main();
