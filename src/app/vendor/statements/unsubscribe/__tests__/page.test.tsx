/**
 * EBATT-885 Sprint 1 — /vendor/statements/unsubscribe page.
 *
 * Rendered as a server component with `renderToStaticMarkup` (the `letter-read-page.test.tsx`
 * convention): no jsdom directive. Proves the three states word for word, the POST form, the
 * noindex metadata, and that the page imports no database helper and no switch.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import VendorStatementUnsubscribePage, {
  dynamic,
  metadata,
} from "@/app/vendor/statements/unsubscribe/page";

const NOTICE_ID = "sn_11111111-1111-4111-8111-111111111111";
const PAGE_PATH = join(process.cwd(), "src/app/vendor/statements/unsubscribe/page.tsx");

const HEADING = "Stop monthly statement emails";
const CONFIRM =
  "eBatt will stop sending the monthly statement email to this address's vendor account. Your statement stays available when you sign in.";
const BUTTON = "Stop the emails";
const DONE = "The monthly statement emails have been stopped.";
const INVALID =
  "This link is not valid. Write to contact@ebatt.ai and we will stop the emails for you.";

async function render(
  searchParams: Record<string, string | string[] | undefined>,
): Promise<string> {
  return renderToStaticMarkup(
    await VendorStatementUnsubscribePage({ searchParams: Promise.resolve(searchParams) }),
  );
}

describe("VendorStatementUnsubscribePage", () => {
  it("1: a valid notice id renders the heading, the confirm sentence and the POST form", async () => {
    const html = await render({ n: NOTICE_ID });

    expect(html).toContain(HEADING);
    // React escapes the apostrophe in static markup.
    expect(html).toContain(CONFIRM.replace(/'/g, "&#x27;"));
    expect(html).toContain(BUTTON);
    expect(html).toContain('method="post"');
    expect(html).toContain('action="/api/v1/vendor/statements/unsubscribe"');
    expect(html).toContain('type="hidden"');
    expect(html).toContain('name="n"');
    expect(html).toContain(`value="${NOTICE_ID}"`);
  });

  it("2: ?done=1 renders the done sentence and not the form", async () => {
    const html = await render({ done: "1" });

    expect(html).toContain(DONE);
    expect(html).not.toContain(BUTTON);
    expect(html).not.toContain("<form");
  });

  it("3: the invalid sentence is rendered for ?invalid=1, no params, a bad id and an array id", async () => {
    for (const params of [
      { invalid: "1" },
      {},
      { n: "not-an-id" },
      { n: ["a", "b"] },
    ]) {
      expect(await render(params)).toContain(INVALID);
    }
  });

  it("4: the page is dynamic and noindex", () => {
    expect(dynamic).toBe("force-dynamic");
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("5: renders with both switches unset and the source names neither switch", async () => {
    const html = await render({ n: NOTICE_ID });
    const source = readFileSync(PAGE_PATH, "utf-8");

    expect(html).toContain(BUTTON);
    expect(source).not.toContain("VENDOR_STATEMENTS_ENABLED");
    expect(source).not.toContain("VENDOR_STATEMENT_NOTICES_ENABLED");
  });

  it("6: imports no database helper, reads no binding, and imports only isNoticeId", () => {
    const source = readFileSync(PAGE_PATH, "utf-8");

    for (const forbidden of [
      "D1Database",
      "prepare(",
      "recordOptOutByNotice",
      "isOptedOut",
      "__cloudflare-context__",
    ]) {
      expect(source).not.toContain(forbidden);
    }
    expect(source).toContain('import { isNoticeId } from "@/lib/statements/optouts"');
  });

  it("7: the invalid copy names the public support address exactly once and no vendor identity appears", async () => {
    const invalid = await render({ invalid: "1" });
    expect(invalid.split("contact@ebatt.ai")).toHaveLength(2);

    for (const html of [await render({ n: NOTICE_ID }), await render({ done: "1" }), invalid]) {
      expect(html).not.toContain("org_a");
      expect(html).not.toContain("org_u_");
      expect(html).not.toContain("vendor_a@");
    }
  });
});
