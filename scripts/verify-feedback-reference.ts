/**
 * EBATT-920 §8.A Runtime Acceptance — browser-free, same-origin, against a real Workers preview.
 *
 * WHAT THIS PROVES.
 *   RA-4960a  GET / answers 200 and at least one built client chunk contains the panel-unique
 *             marker "What went wrong?" (the title placeholder in src/components/feedback/FeedbackIssueForm.tsx).
 *   RA-4960b  Every such marker chunk fetches 200 from the preview, and its served bytes contain
 *             "Your reference is #" and neither "View on GitHub" nor the private-issue needle
 *             "github.com/ebatt-ai/ebatt/issues" (operator amendment A1 — not a blanket github.com ban).
 *   RA-4960c  With the shared fixture session (E2E_SESSION_COOKIE) and no GITHUB_PAT (guarded per A2
 *             before any POST), POST /api/v1/feedback with the fixed body answers 200, success: true,
 *             result.githubIssue: null. The preview has no token, so the route's no-number success
 *             path is what the panel consumes.
 *
 * WHAT THIS DOES NOT PROVE. The browser rendering of "Your reference is #4321." from a number-bearing
 * response — the RA job has no browser. That branch is proven by
 * src/__tests__/components/feedback/feedback-panel-reference.test.tsx case 1 (jsdom, real panel).
 *
 * NEVER SELF-SKIPS: a missing build dir, zero marker chunks, a non-200 chunk, an unreachable preview,
 * a non-loopback BASE_URL, a GITHUB_PAT assignment or an unset E2E_SESSION_COOKIE FAILS the leg and
 * exits 1. This probe must never point at production.
 *
 * Writes: one feedback POST (no D1 row in this preview: it has no source row for the feedback
 * repository). The route's in-memory rate limit is 3/hour per preview process, so a rerun against
 * the same preview can answer 429 — restart the preview; do not edit this probe or the route.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);

const BUILD_DIRS = [".open-next/assets/_next/static/chunks", ".next/static/chunks"];
/** Title placeholder unique to FeedbackIssueForm.tsx (a bug-report panel marker). */
const MARKER = "What went wrong?";
/** COPY.md:224 success sentence prefix; the number follows. */
const REFERENCE = "Your reference is #";
/** COPY.md:227 — deleted in every case. */
const DEAD_LINK_TEXT = "View on GitHub";
/** The private repository the dead anchor pointed at; asserted absent per A1. */
const PRIVATE_ISSUE_URL = "github.com/ebatt-ai/ebatt/issues";

const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;

const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "::1", "[::1]"];

/** Fixed valid body from SPEC §8.A, RA-4960c. */
const BODY = {
  type: "bug",
  title: "EBATT-920 runtime reference probe",
  description: "Browser-free runtime acceptance for the feedback panel reference line.",
  priority: "low",
  category: "other",
  pageUrl: "https://ebatt.ai/",
  publicNoticeAccepted: true,
};

const probe = createProbe("EBATT-920");

/**
 * Relative paths (forward-slash separated) of built chunks carrying MARKER, from the first build dir
 * that exists. `null` means no build dir exists at all — a leg failure, never a skip.
 */
function markerChunks(): string[] | null {
  for (const dir of BUILD_DIRS) {
    if (!fs.existsSync(dir)) continue;
    return fs
      .readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".js"))
      .filter((f) => fs.readFileSync(path.join(dir, f), "utf8").includes(MARKER))
      .map((f) => f.split(path.sep).join("/"));
  }
  return null;
}

function noBuildReason(): string {
  return `no build dir among ${BUILD_DIRS.join(", ")} — build the preview first`;
}

function noMarkerReason(): string {
  return `0 built chunks contain "${MARKER}" — refusing to pass vacuously`;
}

function legA(): Promise<LegVerdict> {
  return probeFetch(`${BASE_URL}/`, {}, { timeoutMs: TIMEOUT_MS, retries: 0, label: "RA-4960a GET /" }).then(
    (res) => {
      if (res.status !== 200) return `GET / -> ${res.status} (expected 200)`;
      const chunks = markerChunks();
      if (chunks === null) return noBuildReason();
      if (chunks.length === 0) return noMarkerReason();
      return null;
    },
  );
}

async function legB(): Promise<LegVerdict> {
  const chunks = markerChunks();
  if (chunks === null) return noBuildReason();
  if (chunks.length === 0) return noMarkerReason();

  const nonOk: string[] = [];
  const missingReference: string[] = [];
  const deadLinks: string[] = [];

  for (const rel of chunks) {
    const res = await probeFetch(`${BASE_URL}/_next/static/chunks/${rel}`, {}, {
      timeoutMs: TIMEOUT_MS,
      retries: 1,
      label: `RA-4960b GET ${rel}`,
    });
    if (res.status !== 200) {
      nonOk.push(`${rel} -> ${res.status}`);
      continue;
    }
    if (!res.text.includes(REFERENCE)) missingReference.push(rel);
    if (res.text.includes(DEAD_LINK_TEXT)) deadLinks.push(`${rel} still has "${DEAD_LINK_TEXT}"`);
    if (res.text.includes(PRIVATE_ISSUE_URL)) deadLinks.push(`${rel} still has "${PRIVATE_ISSUE_URL}"`);
  }

  if (nonOk.length > 0) {
    return `${nonOk.length} marker chunk(s) answered non-200: ${nonOk.slice(0, 3).join(", ")}`;
  }
  if (missingReference.length > 0) {
    return `${missingReference.length} marker chunk(s) lack "${REFERENCE}": ${missingReference.slice(0, 3).join(", ")}`;
  }
  if (deadLinks.length > 0) {
    return `${deadLinks.length} dead link(s) in served chunks: ${deadLinks.slice(0, 3).join("; ")}`;
  }
  return null;
}

/** Files at the repo root that could carry a real GITHUB_PAT assignment (A2). */
const TOKEN_FILES = [".dev.vars", ".env", ".env.local"];
/** A real assignment only; CI's .dev.vars exists with dummy keys and must not trip this. */
const TOKEN_ASSIGNMENT = /^\s*(?:export\s+)?GITHUB_PAT\s*=/m;

function tokenRisk(): string | null {
  if ((process.env.GITHUB_PAT ?? "").trim() !== "") {
    return "GITHUB_PAT is set in the probe environment";
  }
  const hits = TOKEN_FILES.filter((file) => {
    if (!fs.existsSync(file)) return false;
    return TOKEN_ASSIGNMENT.test(fs.readFileSync(file, "utf8"));
  });
  if (hits.length > 0) return `${hits.join(", ")} assigns GITHUB_PAT`;
  return null;
}

async function legC(): Promise<LegVerdict> {
  const risk = tokenRisk();
  if (risk !== null) return `refusing to POST — ${risk}`;

  const host = new URL(BASE_URL).hostname;
  if (!LOOPBACK_HOSTS.includes(host)) {
    return `refusing to POST — BASE_URL host ${host} is not loopback (never point this probe at production)`;
  }
  if (SESSION === "") {
    return "E2E_SESSION_COOKIE is unset — the shared fixture session is required (never skip)";
  }

  const res = await probeFetch(
    `${BASE_URL}/api/v1/feedback`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie: COOKIE },
      body: JSON.stringify(BODY),
    },
    { timeoutMs: TIMEOUT_MS, retries: 0, label: "RA-4960c POST /api/v1/feedback" },
  );

  if (res.status !== 200) {
    return `status=${res.status} (401 = bad fixture session, 429 = rerun rate limit) body=${res.text.slice(0, 300)}`;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    return `non-JSON body: ${res.text.slice(0, 200)}`;
  }
  const body = parsed as { success?: unknown; result?: { githubIssue?: unknown } };
  if (body.success !== true) {
    return `success=${String(body.success)} body=${res.text.slice(0, 300)}`;
  }
  if (!body.result || body.result.githubIssue !== null) {
    return `result.githubIssue is not null: body=${res.text.slice(0, 300)}`;
  }
  return null;
}

async function main(): Promise<void> {
  await probe.leg("4960a", legA);
  await probe.leg("4960b", legB);
  await probe.leg("4960c", legC);
  probe.finish();
}

void main().catch((err) => {
  probe.fail("4960x", `probe crashed: ${errorText(err)}`);
  probe.finish();
});
