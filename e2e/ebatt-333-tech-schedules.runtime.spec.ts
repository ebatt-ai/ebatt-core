/**
 * EBATT-333 §8.A runtime acceptance (Sprint 6 FINAL) — the cross-stage artifact
 * that proves, on a REAL Workers preview, that the Technical Schedules v1
 * buyer↔vendor round-trip works on the live edge, not just under vitest mocks
 * (cf. drawings-500, #304). It drives the exact user-observable flow Sprints 1–5
 * shipped:
 *
 *   §8.A#1 (buyer attach): owner POST /api/v1/quotes/{rfqId}/schedules (small PDF)
 *          → 201 (not 500); GET list then shows it with direction='blank'.
 *   §8.A#2 (vendor read): targeted-vendor GET /api/v1/manufacturer/rfqs/{rfqId}/schedules
 *          lists that blank; .../schedules/{scheduleId}/download → 200 PDF bytes.
 *   §8.A#3 (vendor write): targeted-vendor POST /api/v1/manufacturer/rfqs/{rfqId}/schedules
 *          (completed PDF, allowlisted application/pdf) → 201 (not 500, not 415).
 *   §8.A#4 (buyer sees completion): owner GET list includes a direction='completed'
 *          entry tagged with the vendor name; its docId downloads via the buyer
 *          route GET /api/v1/doc-register/{docId}/download?projectId={projectId} → 200.
 *   §8.A#5 (negative): a NON-targeted vendor session gets 404 from the blank
 *          download (never 200, never 500).
 *
 * This spec drives REAL API calls against a REAL Workers runtime (opennextjs
 * preview / wrangler dev, or an external preview via E2E_PREVIEW_BASE_URL) using
 * the browser-free `request` fixture (no page render). It MUST NOT run against
 * the default `next dev` config; it self-skips unless the Workers-runtime config
 * ran it (E2E_RUNTIME_CONFIG, set by playwright.preview.config.ts) or an
 * external preview URL is provided.
 *
 * It is ENV-SEEDED: each assertion additionally self-skips unless its required
 * two-principal credentials + a seeded project-linked RFQ are supplied, so a
 * human/CI can run the full §8.A and the file never false-greens otherwise.
 *
 * Prerequisites (human/CI — OUT-OF-DISPATCH; the heavyweight build must NOT run
 * inside an iwo-dbos agent dispatch, ebatt #333 / iwo-dbos #35):
 *   npx playwright install chromium --with-deps
 *   # Forge both sessions + a project-linked RFQ + one targeted vendor against a
 *   # --local D1 (paired with `npm run preview:local`):
 *   tsx scripts/seed-ebatt-333-schedules-e2e.ts
 *   # then export the ids it prints:
 *   export E2E_OWNER_SESSION=…            # ebatt_session value (RFQ owner)
 *   export E2E_MFR_SESSION=…              # ebatt_mfr_session value (targeted vendor)
 *   export E2E_NONTARGET_MFR_SESSION=…    # ebatt_mfr_session value (non-targeted) — §8.A#5 only
 *   export E2E_RFQ_ID=<quote_requests.id, project-linked>
 *   export E2E_PROJECT_ID=<project_contexts.id>
 *   npm run test:e2e:runtime              # uses playwright.preview.config.ts
 *
 * playwright.preview.config.ts globs **\/*.runtime.spec.ts, so this file is
 * auto-discovered — no config edit.
 */
import { test, expect } from "@playwright/test";
// Relative (not "@/") imports: Playwright does not honor the tsconfig path alias
// here, matching the ebatt-332 runtime spec idiom. Both are type-erased leaf
// constants (COOKIE_NAME), so the value import pulls in no server-only runtime.
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { MFR_SESSION_CONFIG } from "../src/lib/manufacturer-auth/session";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run does not exercise the live edge and proves nothing.";

const OWNER_SESSION = process.env.E2E_OWNER_SESSION;
const MFR_SESSION = process.env.E2E_MFR_SESSION;
const NONTARGET_MFR_SESSION = process.env.E2E_NONTARGET_MFR_SESSION;
const RFQ_ID = process.env.E2E_RFQ_ID;
const PROJECT_ID = process.env.E2E_PROJECT_ID;

const MISSING_SEED =
  "Needs a seeded owner session + targeted-vendor session + a project-linked " +
  "RFQ (E2E_OWNER_SESSION, E2E_MFR_SESSION, E2E_RFQ_ID, E2E_PROJECT_ID). " +
  "Produce with scripts/seed-ebatt-333-schedules-e2e.ts.";

const ownerCookie = (): string => `${SESSION_CONFIG.COOKIE_NAME}=${OWNER_SESSION}`;
const mfrCookie = (session: string): string =>
  `${MFR_SESSION_CONFIG.COOKIE_NAME}=${session}`;

/** A minimal, valid single-page PDF as a Playwright multipart file descriptor. */
function pdfFile(name: string): {
  name: string;
  mimeType: string;
  buffer: Buffer;
} {
  return {
    name,
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"),
  };
}

interface ScheduleRow {
  linkId: string;
  direction: string;
  docId: string;
  manufacturerName: string | null;
}

function schedulesOf(body: unknown): ScheduleRow[] {
  const result = (body as { result?: { schedules?: ScheduleRow[] } })?.result;
  return result?.schedules ?? [];
}

// Serial: the round-trip is stateful (attach → read → write → see → negative).
// workers:1 + fullyParallel:false (config) already serialize; describe.serial
// also makes a failed earlier step short-circuit the dependent later ones.
test.describe.serial("EBATT-333 §8.A technical-schedules round-trip", () => {
  let scheduleId: string | undefined;
  let completedDocId: string | undefined;

  test("[§8.A#1] buyer attaches a blank schedule → 201, then lists it (direction='blank')", async ({
    request,
  }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
    test.skip(!OWNER_SESSION || !RFQ_ID, MISSING_SEED);
    test.setTimeout(120_000);

    const attach = await request.post(`/api/v1/quotes/${RFQ_ID}/schedules`, {
      headers: { cookie: ownerCookie() },
      multipart: { file: pdfFile("blank-schedule.pdf") },
    });
    expect(
      attach.status(),
      `buyer attach returned ${attach.status()} (expected 201, not 500 — drawings-500 class)`,
    ).toBe(201);

    const list = await request.get(`/api/v1/quotes/${RFQ_ID}/schedules`, {
      headers: { cookie: ownerCookie() },
    });
    expect(list.status()).toBe(200);
    const blanks = schedulesOf(await list.json()).filter(
      (s) => s.direction === "blank",
    );
    expect(blanks.length, "buyer list must include the attached blank").toBeGreaterThan(0);
    scheduleId = blanks[0]?.linkId;
    expect(scheduleId, "captured a scheduleId for downstream steps").toBeTruthy();
  });

  test("[§8.A#2] targeted vendor sees + downloads the blank → 200 with PDF bytes", async ({
    request,
  }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
    test.skip(!MFR_SESSION || !RFQ_ID, MISSING_SEED);
    test.skip(!scheduleId, "depends on the §8.A#1 attach having produced a blank");
    test.setTimeout(120_000);

    const list = await request.get(
      `/api/v1/manufacturer/rfqs/${RFQ_ID}/schedules`,
      { headers: { cookie: mfrCookie(MFR_SESSION!) } },
    );
    expect(list.status()).toBe(200);
    expect(
      schedulesOf(await list.json()).some((s) => s.linkId === scheduleId),
      "targeted vendor's list must include the RFQ's blank",
    ).toBe(true);

    const download = await request.get(
      `/api/v1/manufacturer/rfqs/${RFQ_ID}/schedules/${scheduleId}/download`,
      { headers: { cookie: mfrCookie(MFR_SESSION!) } },
    );
    expect(
      download.status(),
      `vendor blank download returned ${download.status()} (expected 200, not 500)`,
    ).toBe(200);
    const ct = download.headers()["content-type"] ?? "";
    expect(ct.includes("pdf") || ct.includes("octet-stream")).toBe(true);
    expect((await download.body()).byteLength).toBeGreaterThan(0);
  });

  test("[§8.A#3] targeted vendor uploads a completed schedule → 201 (allowlisted type)", async ({
    request,
  }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
    test.skip(!MFR_SESSION || !RFQ_ID, MISSING_SEED);
    test.setTimeout(120_000);

    const upload = await request.post(
      `/api/v1/manufacturer/rfqs/${RFQ_ID}/schedules`,
      {
        headers: { cookie: mfrCookie(MFR_SESSION!) },
        multipart: { file: pdfFile("completed-schedule.pdf") },
      },
    );
    expect(
      upload.status(),
      `vendor completed upload returned ${upload.status()} (expected 201, not 500, not 415)`,
    ).toBe(201);
  });

  test("[§8.A#4] buyer sees the vendor-tagged completion and downloads it → 200", async ({
    request,
  }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
    test.skip(!OWNER_SESSION || !RFQ_ID || !PROJECT_ID, MISSING_SEED);
    test.setTimeout(120_000);

    const list = await request.get(`/api/v1/quotes/${RFQ_ID}/schedules`, {
      headers: { cookie: ownerCookie() },
    });
    expect(list.status()).toBe(200);
    const completed = schedulesOf(await list.json()).filter(
      (s) => s.direction === "completed",
    );
    expect(
      completed.some((s) => !!s.manufacturerName),
      "buyer list must include a completed schedule tagged with the vendor name",
    ).toBe(true);
    completedDocId = completed[0]?.docId;
    expect(completedDocId, "captured the completed docId").toBeTruthy();

    const download = await request.get(
      `/api/v1/doc-register/${completedDocId}/download?projectId=${PROJECT_ID}`,
      { headers: { cookie: ownerCookie() } },
    );
    expect(
      download.status(),
      `buyer completed download returned ${download.status()} (expected 200, not 500)`,
    ).toBe(200);
    expect((await download.body()).byteLength).toBeGreaterThan(0);
  });

  test("[§8.A#5] non-targeted vendor download of the blank → 404 (never 200, never 500)", async ({
    request,
  }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
    test.skip(
      !NONTARGET_MFR_SESSION || !RFQ_ID,
      "Needs a second, non-targeted vendor session (E2E_NONTARGET_MFR_SESSION) + the RFQ id.",
    );
    test.skip(!scheduleId, "depends on the §8.A#1 attach having produced a blank");
    test.setTimeout(120_000);

    const download = await request.get(
      `/api/v1/manufacturer/rfqs/${RFQ_ID}/schedules/${scheduleId}/download`,
      { headers: { cookie: mfrCookie(NONTARGET_MFR_SESSION!) } },
    );
    expect(
      download.status(),
      `non-targeted vendor download returned ${download.status()} (expected 404 — cross-vendor leak or 500 both fail)`,
    ).toBe(404);
  });
});
