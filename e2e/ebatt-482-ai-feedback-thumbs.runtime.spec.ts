/**
 * EBATT-482 §8.A Sprint 4 — the one leg this program has never exercised in a
 * REAL browser: an engineer clicking the actual `ThumbFeedback` control on a
 * REHYDRATED assistant turn, and the vote surviving a fresh page load.
 *
 * Sprints 2–3 assert the API/admin join and the offline-only invariant with
 * `fetch` from Node. They cannot see rendering. This file asserts the other
 * half — that `ThumbFeedback` actually MOUNTS on the rehydration path, that the
 * qualifier panel opens, and that `useMessageFeedback`'s mount-time GET
 * repaints the vote afterwards (green vitest ≠ working edge — cf.
 * drawings-500, #304).
 *
 *   T1 — the control renders on a rehydrated assistant turn, un-voted.
 *   T2 — 👎 opens the qualifier group and the comment field, and accepts input.
 *   T3 — the vote survives a fresh page load (FR-2 GET rehydration).
 *
 * WHAT T2 DOES AND DOES NOT PROVE. `submitVote` paints OPTIMISTICALLY, before
 * the await (`src/lib/ai/useMessageFeedback.ts:165-172`, whose own comment says
 * "Optimistic paint BEFORE the await, so it is observable"), reverting only on a
 * non-ok response. So `aria-pressed="true"` immediately after a click is NOT
 * evidence the vote was stored — it only proves the optimistic paint ran. T2 is
 * therefore titled and asserted as INTERACTION only. **T3 is the sole
 * persistence assertion in this file**: it re-navigates and asserts the state
 * repainted by the mount-time `GET /api/v1/ai/threads/{threadId}/feedback`,
 * which is green only if the server actually stored the vote. Do not retitle T2
 * as "saves"/"persists" — that is a Claim↔Effect Parity violation.
 *
 * `test.describe.serial` is load-bearing: T3 asserts the vote T2 casts. Serial
 * mode also ABORTS the block if T2 fails, rather than reporting a confusing
 * downstream T3 failure. (Playwright still gives each test a fresh
 * BrowserContext, which strengthens T3 — it reads back through a fresh cookie
 * jar with no client cache and no `sessionStorage`.)
 *
 * Fixture ids are IMPORTED from the seed, never re-declared, so the probe and
 * this spec cannot drift apart (SPEC §5 Sprint 1). Importing is safe: the seed's
 * invoked-directly guard (`seed-ebatt-482-ai-feedback-e2e.ts:235-240`) means
 * importing FIXTURE shells out to no wrangler call.
 *
 * This self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG,
 * set by playwright.preview.config.ts) or an external preview URL is provided,
 * and again unless a seeded session cookie is present. It is auto-discovered by
 * the `**\/*.runtime.spec.ts` glob and runs NON-BLOCKING in
 * e2e-runtime-browser.yml — it is NOT an in-dispatch gate (the local-preview
 * build cost, #333, exceeds the agent dispatch window).
 *
 * HONEST STATUS AT AUTHORING TIME: this file has never been executed on any
 * runtime. The render chain it depends on (provider mount → threadId →
 * serverMessageId → render gate) was verified by reading source, and the DOM
 * contract below was read off `ThumbFeedback.tsx` rather than guessed — but
 * "compiles and mirrors a working pattern" is not "passes". A SKIPPED run is a
 * failure, not a pass; never read "0 failures" as "the leg ran".
 */
import { test, expect, type Page } from "@playwright/test";
// Relative (not "@/") imports: Playwright does not honor the tsconfig path
// alias here, matching the ebatt-269/363/427 runtime spec idiom.
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE } from "../scripts/seed-ebatt-482-ai-feedback-e2e";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;

/** Full URL every time, never `page.reload()`: ProjectContextProvider activates
 *  from `?projectId=` then DELETES the param from the URL
 *  (`ProjectContextProvider.tsx:157-163`), so a reload would silently depend on
 *  `sessionStorage` instead of the fixture id. */
const ASSISTANT_PATH = `/ai-assistant?projectId=${FIXTURE.projectId}`;

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

const AUTH_SKIP_REASON =
  "requires a seeded session cookie — set E2E_SESSION_COOKIE to a valid opaque " +
  "ebatt_session value (printed by `npx tsx scripts/seed-runtime-acceptance-e2e.ts`). " +
  "ThumbFeedback is not merely disabled when anonymous: useMessageFeedback " +
  "gates on `enabled: threadId !== null`, so an unauthenticated visitor " +
  "resolves no thread, the control returns null at ThumbFeedback.tsx:82, and " +
  "it is NOT RENDERED AT ALL. Report this SKIPPED — never as passed.";

/** The accessible contract, read off `src/components/ai/ThumbFeedback.tsx`
 *  (:134, :144, :117-118, :164, :175, :193) rather than guessed. The submit
 *  button reads "Send", NOT "Submit". */
const UP_LABEL = "Helpful answer";
const DOWN_LABEL = "Unhelpful answer";
/** LOAD-BEARING — never drop this from a `getByRole(…, { name: UP_LABEL })`.
 *  Playwright matches `name` by case-insensitive SUBSTRING by default, and
 *  "Unhelpful answer" contains "Helpful answer", so the un-qualified up-vote
 *  locator resolves to BOTH thumb buttons and throws a strict-mode violation
 *  before any assertion runs (observed: run 34315056989, T1 failed at :161,
 *  T2/T3 then serial-skipped). Applied to the DOWN_LABEL call sites too: the
 *  reverse collision does not exist today ("Helpful answer" does not contain
 *  "Unhelpful answer", and the "unhelpful" qualifier chip is a shorter string,
 *  not a longer one), but pinning both directions makes the whole class of
 *  substring collision impossible as labels evolve. Both constants are the
 *  complete `aria-label` value, so exact matching is correct, not merely safe. */
const EXACT = { exact: true } as const;
const DOWN_PANEL_LABEL = "Why was this unhelpful?";
const COMMENT_LABEL = "Optional comment";
/** A member of FEEDBACK_QUALIFIERS minus "great" (ThumbFeedback.tsx:45). */
const QUALIFIER = "wrong_numbers";
const SEND_LABEL = "Send";
/** Well under FEEDBACK_COMMENT_MAX_CHARS (500); fixed, never randomised. */
const COMMENT_TEXT = "EBATT-482 runtime acceptance comment.";

/** The seeded turn-1 assistant text (`seed-…-e2e.ts:176-178`). Its presence is
 *  the proof the thread REHYDRATED, and is a far better wait anchor than a
 *  timeout. Built from FIXTURE so it cannot drift from the seed. */
const ASSISTANT_TEXT = `Recommended: a 40-cell string from ${FIXTURE.manufacturer}.`;

/** A real Workers edge cold-start plus a thread rehydration is slow; these only
 *  elapse on failure. */
const VISIBLE_TIMEOUT_MS = 60_000;

/** Navigate to the seeded project's assistant and wait for the thread to
 *  rehydrate. Asserts the route is not 5xx first — a route-2xx is itself part of
 *  the runtime-acceptance bar. */
async function gotoRehydratedAssistant(page: Page): Promise<void> {
  const resp = await page.goto(ASSISTANT_PATH);
  expect(resp, `GET ${ASSISTANT_PATH} returned no response`).not.toBeNull();
  const status = resp!.status();
  expect(
    status >= 200 && status < 400,
    `GET ${ASSISTANT_PATH} returned ${status} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);

  await expect(
    page.getByText(ASSISTANT_TEXT, { exact: false }),
    `the seeded assistant turn never rendered. The thread did not rehydrate: ` +
      `either the project failed to activate (stale/absent E2E_SESSION_COOKIE, ` +
      `or GET /api/v1/projects/${FIXTURE.projectId} refused owner ` +
      `${FIXTURE.userId}), or scripts/seed-ebatt-482-ai-feedback-e2e.ts did ` +
      `not run against this preview's local D1.`,
  ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
}

test.describe.serial("EBATT-482 §8.A — assistant feedback thumbs", () => {
  test.beforeEach(async ({ context, page, baseURL }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
    test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON);
    test.setTimeout(180_000);
    if (!baseURL) {
      throw new Error(
        "baseURL is required (set by playwright.preview.config.ts)",
      );
    }

    await context.addCookies([
      {
        name: SESSION_CONFIG.COOKIE_NAME,
        value: SESSION_COOKIE!,
        url: baseURL,
      },
    ]);

    await gotoRehydratedAssistant(page);
  });

  test("[§8.A T1] renders the thumb control on a rehydrated assistant turn", async ({
    page,
  }) => {
    const up = page.getByRole("button", { name: UP_LABEL, ...EXACT });

    await expect(
      up,
      `ThumbFeedback did not mount even though the seeded assistant turn IS ` +
        `visible. That means the turn rehydrated but feedback is disabled — ` +
        `i.e. threadId resolved null (useMessageFeedback.ts:244) or ` +
        `serverMessageId was never stamped (useActiveThread.ts:95-100). Do not ` +
        `paper over this with a longer timeout; capture the trace and escalate.`,
    ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });

    // Exactly one control: only assistant rows carry a serverMessageId, and the
    // fixture seeds exactly one assistant turn. More than one means the render
    // gate widened to user/tool rows.
    await expect(up).toHaveCount(1);

    // The seed's cleanup deletes any prior ai_message_feedback row
    // (`buildCleanupSql`, :115-116), so an un-voted baseline is the correct
    // expectation — and asserting it is what makes T3's flip to "true"
    // meaningful rather than vacuous.
    await expect(up).toHaveAttribute("aria-pressed", "false");
    await expect(
      page.getByRole("button", { name: DOWN_LABEL, ...EXACT }),
    ).toHaveAttribute("aria-pressed", "false");
  });

  // INTERACTION ONLY — see the header. The paint is optimistic, so nothing here
  // proves the vote reached the server. T3 owns that claim.
  test("[§8.A T2] a down-vote opens the qualifier group and the comment field, and accepts input", async ({
    page,
  }) => {
    await page.getByRole("button", { name: DOWN_LABEL, ...EXACT }).click();

    // The group renders whenever a vote exists (`current` at ThumbFeedback.tsx:139;
    // EBATT-926 removed `panelOpen`), and `current` appears on the optimistic
    // paint, so auto-waiting covers the gap.
    const group = page.getByRole("group", { name: DOWN_PANEL_LABEL });
    await expect(
      group,
      `the down-vote qualifier group never opened. Note the aria-label is ` +
        `DYNAMIC (ThumbFeedback.tsx:111-114) — "${DOWN_PANEL_LABEL}" for a ` +
        `down-vote only.`,
    ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });

    const comment = group.getByRole("textbox", { name: COMMENT_LABEL });
    await expect(comment).toBeVisible();

    // The interaction stays inside the control (chip → textarea → Send), which
    // is the real user path. EBATT-926 sprint 4 also removed the blur/Escape
    // dismissal, so an outside click no longer closes the panel; keeping the
    // steps contiguous is fidelity to that flow, not a workaround.
    await group.locator(`[data-qualifier="${QUALIFIER}"]`).click();
    await comment.fill(COMMENT_TEXT);
    await group.getByRole("button", { name: SEND_LABEL }).click();

    // EBATT-926 sprint 4 (4c37d9aab) removed `panelOpen`: `onSend`
    // (ThumbFeedback.tsx:102-108) re-POSTs the vote with the qualifier and
    // comment, and the reason panel STAYS OPEN by design because the group
    // renders whenever a vote exists (:139). The post-Send state to assert is
    // the panel still on screen with the chosen chip still selected. This is
    // an INTERACTION check, NOT a persistence signal: `submitVote` paints
    // optimistically before the await, so T3 owns the storage claim.
    await expect(group).toBeVisible();
    await expect(
      group.locator(`[data-qualifier="${QUALIFIER}"]`),
    ).toHaveAttribute("aria-pressed", "true");
  });

  test("[§8.A T3] the down-vote survives a fresh page load (FR-2 GET rehydration)", async ({
    page,
  }) => {
    // `beforeEach` already re-navigated to the full ASSISTANT_PATH in a fresh
    // BrowserContext and waited for the turn to rehydrate. So the state asserted
    // below can only have come from the server.
    const down = page.getByRole("button", { name: DOWN_LABEL, ...EXACT });
    await expect(down).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });

    // THE load-bearing assertion of this sprint: the only one whose green
    // requires the server to have STORED the vote. `toHaveAttribute` auto-retries,
    // which covers the async mount-time GET (useMessageFeedback.ts:120-148) that
    // repaints byMessageId after the initial un-voted paint.
    await expect(
      down,
      `the down-vote cast in T2 did NOT come back from the server. The ` +
        `optimistic paint made T2 look green, but ` +
        `GET /api/v1/ai/threads/${FIXTURE.threadId}/feedback returned no entry ` +
        `for the assistant message — i.e. the POST never persisted. This is a ` +
        `real FR-2 failure, not flake: do not weaken this to "either value".`,
    ).toHaveAttribute("aria-pressed", "true", { timeout: VISIBLE_TIMEOUT_MS });

    // The counterpart stays un-pressed — a vote, not both.
    await expect(
      page.getByRole("button", { name: UP_LABEL, ...EXACT }),
    ).toHaveAttribute("aria-pressed", "false");
  });
});
