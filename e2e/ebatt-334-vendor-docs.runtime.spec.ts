/**
 * EBATT-334 §8.A runtime acceptance (Sprint 4 FINAL) — the cross-stage artifact
 * that proves, on a REAL Workers preview, that the vendor→buyer document loop and
 * the buyer-facing Quotes Project filter work on the live edge, not just under
 * vitest mocks (cf. drawings-500, #304). It drives the exact user-observable flow
 * EBATT-334 shipped across Sprints 1–4:
 *
 *   §8.A#1 (vendor upload): targeted-vendor POST /api/v1/manufacturer/rfqs/{rfqId}/documents
 *          (small PDF, docCategory=VENDOR_CALC_IEEE485) against a PROJECT-LINKED RFQ
 *          → 201 (not 500); body has document.docRegisterId + document.projectId.
 *   §8.A#2 (orphan refused): the same POST against an RFQ whose quote has
 *          project_id=NULL → 422 with code:"no_project" (never 500).
 *   §8.A#3 (quotes list carries project): buyer GET /api/v1/quotes?projectId={id}
 *          → 200; every returned quote has that projectId and a project-linked
 *          row exposes a non-null projectName.
 *
 * This spec drives REAL API calls against a REAL Workers runtime (opennextjs
 * preview / wrangler dev, or an external preview via E2E_PREVIEW_BASE_URL) using
 * the browser-free `request` fixture (no page render). It MUST NOT run against
 * the default `next dev` config; it self-skips unless the Workers-runtime config
 * ran it (E2E_RUNTIME_CONFIG, set by playwright.preview.config.ts) or an
 * external preview URL is provided.
 *
 * It is ENV-SEEDED: each assertion additionally self-skips unless its required
 * credentials + seeded RFQs are supplied, so a human/CI can run the full §8.A and
 * the file never false-greens otherwise.
 *
 * Prerequisites (human/CI — OUT-OF-DISPATCH; the heavyweight build must NOT run
 * inside an iwo-dbos agent dispatch, ebatt #333 / iwo-dbos #35):
 *   npx playwright install chromium --with-deps
 *   # Forge a buyer session + a vendor session matched to a project-linked RFQ,
 *   # plus an orphan (project_id NULL) RFQ matched to the same vendor, against a
 *   # --local D1 (paired with `npm run preview:local`), then export the ids:
 *   export E2E_OWNER_SESSION=…            # ebatt_session value (RFQ owner / buyer)
 *   export E2E_MFR_SESSION=…              # ebatt_mfr_session value (matched vendor)
 *   export E2E_RFQ_ID=<quote_requests.id, project-linked & matched>
 *   export E2E_PROJECT_ID=<project_contexts.id>
 *   export E2E_ORPHAN_RFQ_ID=<quote_requests.id, project_id NULL, matched>  # §8.A#2 only
 *   npm run test:e2e:runtime              # uses playwright.preview.config.ts
 *
 * playwright.preview.config.ts globs **\/*.runtime.spec.ts, so this file is
 * auto-discovered — no config edit.
 */
import { test, expect } from "@playwright/test";
// Relative (not "@/") imports: Playwright does not honor the tsconfig path alias
// here, matching the ebatt-333 runtime spec idiom. Both are type-erased leaf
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
const RFQ_ID = process.env.E2E_RFQ_ID;
const PROJECT_ID = process.env.E2E_PROJECT_ID;
const ORPHAN_RFQ_ID = process.env.E2E_ORPHAN_RFQ_ID;

const MISSING_SEED =
  "Needs a seeded buyer session + a vendor session matched to a project-linked " +
  "RFQ (E2E_OWNER_SESSION, E2E_MFR_SESSION, E2E_RFQ_ID, E2E_PROJECT_ID).";

const ownerCookie = (): string =>
  `${SESSION_CONFIG.COOKIE_NAME}=${OWNER_SESSION}`;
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

interface QuoteListItem {
  id: string;
  projectId: string | null;
  projectName: string | null;
}

function quotesOf(body: unknown): QuoteListItem[] {
  const result = (body as { result?: { quotes?: QuoteListItem[] } })?.result;
  return result?.quotes ?? [];
}

test.describe("EBATT-334 §8.A vendor-docs + quotes-project round-trip", () => {
  test("[§8.A#1] targeted vendor uploads a doc into the buyer's project → 201 with docRegisterId + projectId", async ({
    request,
  }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
    test.skip(!MFR_SESSION || !RFQ_ID || !PROJECT_ID, MISSING_SEED);
    test.setTimeout(120_000);

    const upload = await request.post(
      `/api/v1/manufacturer/rfqs/${RFQ_ID}/documents`,
      {
        headers: { cookie: mfrCookie(MFR_SESSION!) },
        multipart: {
          file: pdfFile("ieee485-calc.pdf"),
          docCategory: "VENDOR_CALC_IEEE485",
        },
      },
    );
    expect(
      upload.status(),
      `vendor doc upload returned ${upload.status()} (expected 201, not 500 — drawings-500 class)`,
    ).toBe(201);
    const doc = (await upload.json())?.result?.document;
    expect(doc?.docRegisterId, "response carries docRegisterId").toBeTruthy();
    expect(doc?.projectId, "filed into the RFQ's project").toBe(PROJECT_ID);
  });

  test("[§8.A#2] orphan quote upload is refused cleanly → 422 code=no_project (never 500)", async ({
    request,
  }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
    test.skip(
      !MFR_SESSION || !ORPHAN_RFQ_ID,
      "Needs a vendor session + an orphan (project_id NULL) RFQ matched to it (E2E_ORPHAN_RFQ_ID).",
    );
    test.setTimeout(120_000);

    const upload = await request.post(
      `/api/v1/manufacturer/rfqs/${ORPHAN_RFQ_ID}/documents`,
      {
        headers: { cookie: mfrCookie(MFR_SESSION!) },
        multipart: {
          file: pdfFile("orphan.pdf"),
          docCategory: "VENDOR_CALC_IEEE485",
        },
      },
    );
    expect(
      upload.status(),
      `orphan upload returned ${upload.status()} (expected 422, never 500)`,
    ).toBe(422);
    expect((await upload.json())?.error?.details?.code).toBe("no_project");
  });

  test("[§8.A#3] quotes list carries the project and narrows to it", async ({
    request,
  }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
    test.skip(!OWNER_SESSION || !PROJECT_ID, MISSING_SEED);
    test.setTimeout(120_000);

    const list = await request.get(
      `/api/v1/quotes?projectId=${PROJECT_ID}`,
      { headers: { cookie: ownerCookie() } },
    );
    expect(list.status()).toBe(200);
    const quotes = quotesOf(await list.json());
    expect(quotes.length, "filter returns the project's quotes").toBeGreaterThan(0);
    expect(
      quotes.every((q) => q.projectId === PROJECT_ID),
      "every returned quote belongs to the filtered project",
    ).toBe(true);
    expect(
      quotes.some((q) => !!q.projectName),
      "a project-linked quote exposes a non-null project name",
    ).toBe(true);
  });
});
