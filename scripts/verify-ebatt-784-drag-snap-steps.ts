/**
 * EBATT-784 §8.A Runtime Acceptance — a cabinet drag does one frame's work per 50 mm snap step,
 * not per pointer move (PRD D4). Against a routes-stripped Workers preview (the optimize POST is
 * refused under a plain `npm run preview`, drag-edit.runtime.spec.ts:22-26) whose local D1 holds the
 * design-studio fixture:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-784-drag-snap-steps
 * Browser-free leg (CI):
 *   RA-784a GET /design-studio?projectId=<FIXTURE.projectId> with the FIXTURE cookie -> 200 text/html
 *           whose body contains "Design Studio" (the page serving the changed bundle still renders).
 * Browser legs RA-784B0, B2, B1 (DRAG_SNAP_BROWSER=1, Playwright Chromium with WebGL) live in
 * scripts/lib/ebatt-784-browser-legs.ts and are Tester-run: Studio drags do not complete on GPU-less
 * runners (EBATT-390). Without the variable this probe prints one NOTE line for them.
 * Seeds nothing: it reads the FIXTURE of scripts/seed-design-studio-e2e.ts. Local-only: a non-local
 * BASE_URL is one FAIL before any request. No model call, no email. A FAIL prints statuses, never a body.
 */
import { createProbe, errorText, type LegVerdict, type Probe } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runBrowserLegs } from "./lib/ebatt-784-browser-legs";
import { FIXTURE } from "./seed-design-studio-e2e";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const LABEL = "EBATT-784";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const STUDIO_PATH = `/design-studio?projectId=${FIXTURE.projectId}`;
const PAGE_MARKER = "Design Studio";

/** RA-784a: the Studio page renders for the fixture session. */
async function studioPageLeg(baseUrl: string, timeoutMs: number): Promise<LegVerdict> {
  const r = await probeFetch(
    `${baseUrl}${STUDIO_PATH}`,
    { method: "GET", headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${FIXTURE.sessionId}` } },
    { timeoutMs, label: `${LABEL} GET ${STUDIO_PATH}` },
  );
  const type = r.headers.get("content-type") ?? "";
  const ok = r.status === 200 && type.includes("text/html") && r.text.includes(PAGE_MARKER);
  return ok
    ? null
    : `GET ${STUDIO_PATH}: HTTP ${r.status}, content-type "${type}", body contains "${PAGE_MARKER}"=${String(r.text.includes(PAGE_MARKER))} (expected 200, text/html, true)`;
}

async function runLegs(probe: Probe, baseUrl: string, timeoutMs: number): Promise<void> {
  await probe.leg("784a", () => studioPageLeg(baseUrl, timeoutMs));
  if (process.env.DRAG_SNAP_BROWSER === "1") {
    await runBrowserLegs(probe, {
      baseUrl,
      projectId: FIXTURE.projectId,
      session: FIXTURE.sessionId,
      cookieName: SESSION_CONFIG.COOKIE_NAME,
    });
  } else {
    console.log("NOTE  RA-784B0..B2 skipped: set DRAG_SNAP_BROWSER=1 (Playwright Chromium, WebGL) to run them");
  }
}

async function main(): Promise<void> {
  const baseUrl = process.env.BASE_URL ?? "http://localhost:8788";
  const timeoutMs = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
  const probe = createProbe(LABEL);
  console.log(`${LABEL} §8.A drag snap-step probe against ${baseUrl}`);
  const host = new URL(baseUrl).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    probe.fail("784-setup", `refusing non-local target ${host}: this probe drives the local fixture project`);
  } else {
    try {
      await runLegs(probe, baseUrl, timeoutMs);
    } catch (error) {
      probe.fail("784-setup", errorText(error));
    }
  }
  probe.finish();
}

if (process.argv[1] && /verify-ebatt-784-drag-snap-steps(\.ts)?$/.test(process.argv[1])) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-784 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
