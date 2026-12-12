/**
 * EBATT-285 §8.A runtime acceptance — browser-free, deterministic gate (#333).
 *
 * Proves the submitter-confirmation email is genuinely fail-open on a REAL
 * Workers runtime (opennextjs-cloudflare preview → workerd + local D1), not just
 * under vitest mocks. The preview Worker is given RESEND_API_KEY=test-dummy via
 * .dev.vars, so dispatchSubmitterConfirmation runs and the dummy key forces a
 * non-2xx / rejected Resend send — exactly the failure that must NOT break the
 * 201. The disproof of the live-Worker-500 class (drawings-500, #304).
 *
 * It POSTs /api/v1/expert-requests SAME-ORIGIN (no cross-origin Origin header →
 * the realistic server path; avoids the wrangler-route Host/Origin 403
 * (No-Smoke/iwo-dbos-stack#46; `npm run preview:local` avoids it) documented in
 * verify-expert-reply-runtime.ts) as the seeded REQUESTER (project owner, with a
 * ≥5-credit grant), and asserts:
 *   - HTTP 201 (NOT 500/503) — the live-Worker-500 class this gate exists to catch.
 *   - the body carries a non-empty expertRequestId — the row was created even
 *     though the (dummy-key) Resend send failed.
 * The third plan assertion — the preview log shows
 * `expert_submitter_confirmation_failed` / `_skipped` — is observable in
 * /tmp/preview.log in CI (the path the confirmation ran and failed open rather
 * than threw); it is not asserted here because this script only sees the HTTP
 * response, matching the existing verify-expert-reply-runtime.ts gate's design.
 *
 * Prereqs (see .github/workflows/e2e-runtime-acceptance.yml):
 *   wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   tsx scripts/seed-expert-reply-e2e.ts          # grants the requester credits + session
 *   echo 'RESEND_API_KEY=test-dummy' >> .dev.vars # forces a failed Resend send
 *   npm run preview                               # or any Workers runtime on $BASE_URL
 *   BASE_URL=http://localhost:8788 tsx scripts/verify-expert-confirmation-runtime.ts
 *
 * Exit 0 = all assertions pass; exit 1 = a failure (prints the offending status + body).
 */
import { FIXTURE } from './seed-expert-reply-e2e';
import { probeFetch } from './lib/probe-fetch';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:8788';
const URL_PATH = '/api/v1/expert-requests';
const COOKIE = `ebatt_session=${FIXTURE.requesterSessionId}`;
// ≥ EXPERT_QUESTION_MIN_CHARS (50) so the body passes the route's Zod schema.
const QUESTION_BODY =
  'For a 480 VDC substation battery string sized to IEEE 485, what temperature ' +
  'derating applies at a 35 °C cell ambient over an 8-year design life?';

async function post(): Promise<{ status: number; body: unknown }> {
  // #557: bounded, non-retrying — this POST creates an expert_requests row, so
  // it is NOT idempotent (SPEC §4.3).
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: COOKIE },
      body: JSON.stringify({
        projectId: FIXTURE.projectContextId,
        questionBody: QUESTION_BODY,
      }),
    },
    { label: '§8.A expert confirmation' },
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
  console.log(`[§8.A] expert-confirmation runtime acceptance against ${BASE_URL}`);

  const res = await post();
  const result = (res.body as { result?: { expertRequestId?: string } })?.result;

  // 1. Created → 201, NOT a live-Worker 500/503 (the whole point of this gate).
  //    The dummy RESEND_API_KEY guaranteed the confirmation send failed; a 201
  //    here proves that failure did not break request creation (fail-open).
  check(
    'create → 201 (no live-Worker 500; fail-open confirmation)',
    res.status === 201,
    `got ${res.status} ${JSON.stringify(res.body)}`,
  );

  // 2. The row was created regardless of the email outcome.
  check(
    'response carries a non-empty expertRequestId',
    !!result?.expertRequestId,
    JSON.stringify(res.body),
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(', ')}`);
    process.exit(1);
  }
  console.log('\n[§8.A] all expert-confirmation runtime acceptance assertions passed.');
}

void main();
