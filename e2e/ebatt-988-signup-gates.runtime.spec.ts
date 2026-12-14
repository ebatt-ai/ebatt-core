/**
 * EBATT-988 §8.A Sprint 1 — cases 3, 4 and 5 of the visitor-to-customer path.
 *
 * Case 3: `/auth/signup` mounts a real Cloudflare Turnstile widget (the site key was inlined into
 * this build). Cloudflare puts the iframe in a closed shadow root, so the widget is detected by its
 * `cf-turnstile-response` input and by the `challenges.cloudflare.com` entry in `page.frames()` —
 * never by an `iframe[src*=…]` page locator (operator amendment A1).
 * Case 4: `Create Account` is disabled until the Turnstile token exists. The script is held behind a
 * routed promise so the pre-token state is observed without a sleep; the legal boxes are ticked to
 * show they do not by themselves enable the button (the schema enforces them on submit).
 * Case 5: a `mailinator.com` address shows the client hint, the submit still posts, and the server's
 * disposable refusal renders while the URL stays `/auth/signup`.
 *
 * Self-skips unless the Workers-runtime config ran it (`E2E_RUNTIME_CONFIG`, set by
 * `playwright.preview.config.ts`) or an external preview URL is supplied (`E2E_PREVIEW_BASE_URL`).
 * The preview must carry `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` (Cloudflare's
 * published always-pass TEST pair) or cases 3-5 cannot pass — see EBATT-988 §2.6.
 */
import { test, expect } from "@playwright/test";
import {
  APPROVE_TIMEOUT_MS,
  RUNTIME_CONFIG_ACTIVE,
  SIGNUP_PATH,
  SKIP_REASON,
  fillSignupForm,
} from "./fixtures/visitor-path";

test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);

const TURNSTILE_TOKEN_INPUT = 'input[name="cf-turnstile-response"]';
const DISPOSABLE_HINT =
  "Temporary/disposable emails are not allowed. Please use your business or personal email address.";
const DISPOSABLE_REFUSAL =
  "Temporary or disposable email addresses are not allowed. Please use your business or personal email.";

test("[§8.A case 3] the Turnstile widget mounts on /auth/signup", async ({ page }) => {
  test.setTimeout(120_000);

  const response = await page.goto(SIGNUP_PATH);
  expect(response, `GET ${SIGNUP_PATH} returned no response`).not.toBeNull();
  expect(response!.status(), `GET ${SIGNUP_PATH} returned ${response!.status()}`).toBeLessThan(400);

  await expect(page.locator(TURNSTILE_TOKEN_INPUT)).toHaveCount(1, {
    timeout: APPROVE_TIMEOUT_MS,
  });
  await expect
    .poll(
      () => page.frames().some((f) => f.url().startsWith("https://challenges.cloudflare.com/")),
      { timeout: APPROVE_TIMEOUT_MS },
    )
    .toBe(true);
});

test("[§8.A case 4] Create Account stays disabled until the Turnstile token exists", async ({ page }) => {
  test.setTimeout(120_000);

  // Hold the Turnstile script so the widget cannot produce a token yet; release it to let the real
  // challenge run. No sleeps — each assertion is the wait.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("https://challenges.cloudflare.com/**", async (route) => {
    await gate;
    await route.continue();
  });

  await page.goto(SIGNUP_PATH, { waitUntil: "domcontentloaded" });
  const submit = page.getByRole("button", { name: "Create Account" });
  await expect(submit).toBeDisabled({ timeout: APPROVE_TIMEOUT_MS });

  await page.locator("#consent").check();
  await page.locator("#terms_accepted").check();
  await expect(submit, "the legal boxes must not enable the button without a token").toBeDisabled();

  release();
  await expect(page.locator(TURNSTILE_TOKEN_INPUT)).not.toHaveValue("", {
    timeout: APPROVE_TIMEOUT_MS,
  });
  await expect(submit).toBeEnabled({ timeout: APPROVE_TIMEOUT_MS });
});

test("[§8.A case 5] a disposable address is refused by the server and the page stays on signup", async ({
  page,
}) => {
  test.setTimeout(120_000);

  await page.goto(SIGNUP_PATH, { waitUntil: "domcontentloaded" });

  await fillSignupForm(page, { email: "ebatt988-disposable@mailinator.com" });
  await expect(page.getByText(DISPOSABLE_HINT, { exact: true })).toBeVisible({
    timeout: APPROVE_TIMEOUT_MS,
  });

  const submit = page.getByRole("button", { name: "Create Account" });
  await expect(submit).toBeEnabled({ timeout: APPROVE_TIMEOUT_MS });
  await submit.click();

  await expect(page.getByText(DISPOSABLE_REFUSAL, { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  expect(new URL(page.url()).pathname, "the refusal must not navigate away").toBe(SIGNUP_PATH);
});
