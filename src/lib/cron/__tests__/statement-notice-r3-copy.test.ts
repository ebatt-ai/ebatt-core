/**
 * EBATT-885 Sprint 2 — the R3 copy guard (spec §5 test 4).
 *
 * The spec's literal wording ("no `rate`, `percent`, `commission` or `%` outside SQL `strftime`
 * format strings") cannot hold as written: §4.3 requires a rate limiter, so `rate_limit_exceeded`
 * and the rolling-window import appear in the route, and `statement-notice.ts` already carries the
 * EBATT-884 R3 comment. This test therefore enforces the rule — no pricing language — and allows
 * the limiter vocabulary the spec itself requires (plan §5.4).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { buildStatementEmail } from "@/lib/cron/statement-notice";

const NOTICE_ID = "sn_11111111-1111-4111-8111-111111111111";

/** Pricing words that must never reach a recipient; "rate" alone excepted below. */
const FORBIDDEN_WORDS = [/commission/i, /percent/i, /\btier\b/i, /\bfrom\s+\d/i];
/** A bare "rate" is forbidden; "rate limit" / "rate_limit" / "rate-limit" is the required limiter. */
const BARE_RATE = /\brate\b(?![\s_-]*limit(?:er)?\b)/i;

const SOURCE_FILES = [
  "src/lib/cron/statement-notice.ts",
  "src/lib/statements/optouts.ts",
  "src/app/api/v1/vendor/statements/unsubscribe/route.ts",
  "src/app/vendor/statements/unsubscribe/page.tsx",
  "src/worker-entry.ts",
  "migrations/0122_statement-notice-optouts.sql",
];

/** Removes line comments, block comments and every `strftime( … )` argument. */
export function stripNonCopy(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((line) => {
      const commentAt = line.indexOf("//");
      return commentAt === -1 ? line : line.slice(0, commentAt);
    })
    .join("\n")
    .replace(/strftime\([^)]*\)/gi, "");
}

/** The first forbidden token in `text`, or null. */
function forbidden(text: string): string | null {
  if (text.includes("%")) return "%";
  for (const pattern of FORBIDDEN_WORDS) {
    const match = pattern.exec(text);
    if (match !== null) return match[0];
  }
  const rate = BARE_RATE.exec(text);
  return rate === null ? null : rate[0];
}

describe("R3 — the statement notice carries no pricing language", () => {
  it("should keep the subject, text and html clean for counts 0 to 3", () => {
    for (const count of [0, 1, 2, 3]) {
      const message = buildStatementEmail("2026-11", count, NOTICE_ID);
      for (const part of [message.subject, message.text, message.html]) {
        expect(forbidden(part)).toBeNull();
      }
    }
  });

  it("should keep this spec's source files clean after comments and strftime are stripped", () => {
    for (const path of SOURCE_FILES) {
      const source = stripNonCopy(readFileSync(join(process.cwd(), path), "utf8"));
      const token = forbidden(source);
      expect(token, `${path} carries ${JSON.stringify(token)}`).toBeNull();
    }
  });

  it("should flag a planted pricing sentence so the guard is not vacuous", () => {
    expect(forbidden("We take a 3% commission on every order.")).toBe("%");
    expect(forbidden("The rate is agreed per order.")).toBe("rate");
    expect(forbidden("Shop by tier.")).toBe("tier");
  });
});
