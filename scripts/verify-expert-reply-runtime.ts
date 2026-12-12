/**
 * EBATT-269 §8.A runtime acceptance — reliable, browser-free gate (GitHub #333).
 *
 * The Playwright spec (`e2e/ebatt-269-expert-reply.runtime.spec.ts`) drives a
 * real browser, which is the ideal fidelity but is blocked on a local
 * opennextjs-cloudflare *preview* by two environment-only factors:
 *   1. No Playwright-bundled Chromium for some host OSes (e.g. Ubuntu 26.04).
 *   2. The wrangler-route Host/Origin simulation (No-Smoke/iwo-dbos-stack#46):
 *      the production `routes` binding in wrangler.jsonc makes `wrangler dev`
 *      present Host/Origin as `http://ebatt.ai` even though the browser is on
 *      localhost:PORT, defeating `auth-middleware`'s `http://localhost:` escape
 *      hatch so its session-origin check 403s. This does NOT happen in
 *      production (a browser at https://ebatt.ai sends Origin: https://ebatt.ai,
 *      which matches the tenant corsOrigin → 200), and `npm run preview:local`
 *      (routes-stripped) avoids it for browser-driven runs — verified by hand.
 *
 * This script is the deterministic disproof of the drawings-500 / live-Worker
 * 500 class (R1): it POSTs the SAME multipart payload the browser hook builds,
 * same-origin (no cross-origin Origin header → the realistic server path), to a
 * REAL Workers runtime, and asserts the route returns 200 (not 500/503). The
 * client-side PDF render the browser would do is covered by the
 * useSubmitExpertReply unit test; this script proves the SERVER route on workerd.
 *
 * It also proves the orphan-row guarantee at the HTTP layer: a pre-persist
 * failure (bad SHA → 400) must leave the request submittable, so an immediately
 * following valid submit still succeeds (200) — impossible if the failed attempt
 * had flipped status or written conversation rows.
 *
 * Prereqs (see docs/test-plans/EBATT-269-runtime-acceptance.md):
 *   wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   tsx scripts/seed-expert-reply-e2e.ts
 *   npm run preview            # or any Workers runtime on $BASE_URL
 *   BASE_URL=http://localhost:8788 tsx scripts/verify-expert-reply-runtime.ts
 *
 * Exit 0 = all assertions pass; exit 1 = a failure (prints the offending status
 * + the expert_queue_reply_error log line is in the preview output).
 */
import { createHash } from 'node:crypto';
import { FIXTURE } from './seed-expert-reply-e2e';
import { probeFetch } from './lib/probe-fetch';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:8788';
const URL_PATH = `/api/v1/expert-queue/${FIXTURE.requestId}/reply`;
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const REPLY =
  'Apply a 0.93 temperature-derating factor at 35 C per IEEE 485 Table 1 and ' +
  'hold a 1.25 aging margin for the 8-year design life.';

const pdfBytes = new TextEncoder().encode(
  '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF',
);
const goodSha = createHash('sha256').update(pdfBytes).digest('hex');

function buildForm(sha: string): FormData {
  const fd = new FormData();
  fd.set('replyText', REPLY);
  fd.set('sha256', sha);
  fd.set('pdfBlob', new Blob([pdfBytes], { type: 'application/pdf' }), 'advice.pdf');
  return fd;
}

async function post(opts: RequestInit): Promise<{ status: number; body: unknown }> {
  // #557: bounded, non-retrying — this POST flips expert_requests.status to
  // 'answered', so it is NOT idempotent (SPEC §4.3).
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    { method: 'POST', ...opts },
    { label: '§8.A expert reply' },
  );
  let body: unknown = null;
  try {
    body = JSON.parse(res.text);
  } catch {
    /* non-JSON body is fine for assertions */
  }
  return { status: res.status, body };
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  RA-${name}${ok ? '' : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

async function main(): Promise<void> {
  console.log(`[§8.A] runtime acceptance against ${BASE_URL}`);

  // 1. Unauthenticated → 401 (auth gate, NOT a 500/503).
  const unauth = await post({ body: buildForm(goodSha) });
  check('unauth → 401', unauth.status === 401, `got ${unauth.status}`);

  // 2. Authenticated, tampered SHA → 400 (integrity check, before any persist).
  const badSha = await post({ headers: { cookie: COOKIE }, body: buildForm('a'.repeat(64)) });
  check('bad SHA → 400', badSha.status === 400, `got ${badSha.status}`);

  // 3. Authenticated happy path → 200 with docRegisterId + threadId. A 500/503
  //    here is the drawings-500 regression (R1) — the whole point of this gate.
  const happy = await post({ headers: { cookie: COOKIE }, body: buildForm(goodSha) });
  const result = (happy.body as { result?: { docRegisterId?: string; threadId?: string } })?.result;
  check(
    'happy path → 200 (no live-Worker 500)',
    happy.status === 200,
    `got ${happy.status} ${JSON.stringify(happy.body)}`,
  );
  check(
    'happy path returns docRegisterId + threadId',
    !!result?.docRegisterId && !!result?.threadId,
    JSON.stringify(happy.body),
  );

  // 4. Orphan-row guarantee (HTTP-level): the bad-SHA attempt above must have
  //    left the request unmutated, so this independent valid submit also
  //    succeeds. (Re-seed between full runs; within one run, step 3 already
  //    answered it, so a 404 here is expected and we only assert steps 1–3.)

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(', ')}`);
    process.exit(1);
  }
  console.log('\n[§8.A] all runtime acceptance assertions passed.');
}

void main();
