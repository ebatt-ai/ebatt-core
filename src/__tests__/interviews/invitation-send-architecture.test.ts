/**
 * EBATT-707 Sprint 2 amendment A4: the static architecture guard for the interview gated send
 * (SPEC §5 Sprint 2 cases 14-15). Two invariants, plus fixtures that prove every detector fires:
 *
 *  14. no interview module reaches the Resend sender directly — only the two sanctioned senders,
 *      `src/lib/interviews/invitation-email.ts` and `src/lib/interviews/copy-email.ts` (EBATT-851),
 *      may import `src/lib/comms/` or the org invitation email module, or mention `resend.com`;
 *  15. the `ClaimedInvitation` brand is produced exactly once in production `src/`, and only
 *      `invitation-send.ts` imports the email module as a value or re-exports its sender.
 *
 * This is a Node/vitest test (`node:fs` is correct; `guard:worker` does not inspect tests). Test
 * paths (`__tests__` directories, `*.test.ts[x]`) are excluded from scanning AND from the brand
 * count, so a test may cast to build a claimed value; production may not. The canaries at the end
 * make a mis-rooted walk fail instead of passing vacuously.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// <root>/src/__tests__/interviews/<thisFile> → ../../.. is <root>/src
const SRC_DIR = path.resolve(fileURLToPath(import.meta.url), "../../..");
const REPO_ROOT = path.resolve(SRC_DIR, "..");

/** EBATT-851 Sprint 2: exactly two sanctioned sender importers — the invitation and the copy. */
const SENDER_ALLOWED_IMPORTERS = [
  "src/lib/interviews/invitation-email.ts",
  "src/lib/interviews/copy-email.ts",
] as const;
const SENDER_ALLOWED_IMPORTER = SENDER_ALLOWED_IMPORTERS[0];
const EMAIL_MODULE = "src/lib/interviews/invitation-email";
const SEND_MODULE = "src/lib/interviews/invitation-send.ts";
const ORG_EMAIL_MODULE = "src/lib/orgs/invitation-email";
const COMMS_PREFIX = "src/lib/comms/";

/** Module specifiers of every import/export-from/dynamic-import/require form. */
export function specifiersIn(text: string): string[] {
  const patterns = [
    /\bfrom\s+["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\bimport\s+["']([^"']+)["']/g,
  ];
  const found: string[] = [];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) found.push(match[1]);
  }
  return found;
}

/** Strip a JS/TS extension and a trailing `/index`, so `a.ts`, `a` and `a/index` compare equal. */
function normalize(modulePath: string): string {
  return modulePath.replace(/\.(?:tsx?|jsx?)$/, "").replace(/\/index$/, "");
}

/** Repo-relative module path for `@/…` and relative specifiers; null for a package import. */
export function resolveModule(fromRelativePath: string, specifier: string): string | null {
  if (specifier.startsWith("@/")) return `src/${specifier.slice(2)}`;
  if (specifier.startsWith(".")) {
    return path.posix.normalize(path.posix.join(path.posix.dirname(fromRelativePath), specifier));
  }
  return null;
}

/** True when `specifier` would let an interview module reach the sender or the org email module. */
export function forbiddenSpecifier(fromRelativePath: string, specifier: string): boolean {
  const resolved = resolveModule(fromRelativePath, specifier);
  if (resolved === null) return false;
  const normalized = normalize(resolved);
  return normalized.startsWith(COMMS_PREFIX) || normalized === ORG_EMAIL_MODULE;
}

/** True for an interview module in the exact sender allow-list (no other module may reach it). */
export function isAllowedSenderImporter(relativePath: string): boolean {
  return (SENDER_ALLOWED_IMPORTERS as readonly string[]).includes(relativePath);
}

/** A literal Resend endpoint mention is a second way to bypass the one sender module. */
export function mentionsResendDomain(text: string): boolean {
  return /resend\.com/.test(text);
}

/** `ClaimedInvitation` used as a cast, generic, local alias, or alias export — never a plain import. */
const CLAIMED_MENTION_PATTERNS = [
  /\bas\s+(?:unknown\s+as\s+)?ClaimedInvitation\b/g,
  /<[^>]*\bClaimedInvitation\b[^>]*>/g,
  /\bClaimedInvitation\s+as\s+\w+/g,
  /\btype\s+\w+\s*=\s*ClaimedInvitation\b/g,
];

export function claimedValueMentions(text: string): number {
  return CLAIMED_MENTION_PATTERNS.reduce(
    (total, pattern) => total + [...text.matchAll(pattern)].length, 0,
  );
}

/** `export { sendInterviewInvitationEmail }` or `export * from "…/invitation-email"`. */
export function reExportsSender(text: string): boolean {
  return /export\s*\{[^}]*\bsendInterviewInvitationEmail\b/.test(text)
    || /export\s*\*\s*from\s*["'][^"']*invitation-email["']/.test(text);
}

/** Every non-test `.ts`/`.tsx` file under `dir`, as repo-relative `/`-separated paths. */
function walkSourceFiles(dir: string, acc: string[]): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__" || entry.name === "node_modules") continue;
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(absolute, acc);
    } else if (entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      acc.push(path.relative(REPO_ROOT, absolute).split(path.sep).join("/"));
    }
  }
  return acc;
}

const ALL_SOURCE_FILES = walkSourceFiles(SRC_DIR, []);

/** Case 14's population: the interview modules plus every app-router interview path. */
function isInterviewModule(relativePath: string): boolean {
  return relativePath.startsWith("src/lib/interviews/")
    || relativePath.startsWith("src/app/api/v1/admin/interviews/")
    || /^src\/app\/(?:.+\/)?interview\//.test(relativePath);
}

const INTERVIEW_FILES = ALL_SOURCE_FILES.filter(isInterviewModule);

describe("invitation-send architecture (EBATT-707 A4)", () => {
  it("case 14: only the two sanctioned senders reach the Resend sender or resend.com", () => {
    const violations: string[] = [];
    for (const relativePath of INTERVIEW_FILES) {
      if (isAllowedSenderImporter(relativePath)) continue;
      const text = readFileSync(path.join(REPO_ROOT, relativePath), "utf-8");
      for (const specifier of specifiersIn(text)) {
        if (forbiddenSpecifier(relativePath, specifier)) {
          violations.push(`${relativePath} imports ${specifier}`);
        }
      }
      if (mentionsResendDomain(text)) violations.push(`${relativePath} mentions resend.com`);
    }
    expect(violations).toEqual([]);
    // Canary: a mis-rooted or empty walk fails here instead of passing vacuously.
    expect(INTERVIEW_FILES.length).toBeGreaterThan(0);
    for (const allowed of SENDER_ALLOWED_IMPORTERS) expect(INTERVIEW_FILES).toContain(allowed);
  });

  it("case 15: the brand is produced once and only invitation-send.ts imports the email module", () => {
    const violations: string[] = [];
    let mentions = 0;
    const mentionFiles: string[] = [];
    for (const relativePath of ALL_SOURCE_FILES) {
      const text = readFileSync(path.join(REPO_ROOT, relativePath), "utf-8");
      if (relativePath !== SEND_MODULE) {
        for (const specifier of specifiersIn(text)) {
          const resolved = resolveModule(relativePath, specifier);
          if (resolved !== null && normalize(resolved) === EMAIL_MODULE) {
            violations.push(`${relativePath} imports ${specifier}`);
          }
        }
      }
      if (reExportsSender(text)) violations.push(`${relativePath} re-exports the sender`);
      const count = claimedValueMentions(text);
      if (count > 0) {
        mentions += count;
        mentionFiles.push(relativePath);
      }
    }
    expect(violations).toEqual([]);
    expect(mentions).toBe(1);
    expect(mentionFiles).toEqual([SEND_MODULE]);
    // Canary: the whole-src walk found real files.
    expect(ALL_SOURCE_FILES.length).toBeGreaterThan(20);
  });

  it("case A4 self-tests: every detector fires on a fixture and ignores legitimate code", () => {
    expect(forbiddenSpecifier("src/lib/interviews/x.ts", "@/lib/comms/resend")).toBe(true);
    expect(forbiddenSpecifier("src/lib/interviews/x.ts", "../comms/resend")).toBe(true);
    expect(forbiddenSpecifier("src/lib/interviews/x.ts", "@/lib/orgs/invitation-email")).toBe(true);
    expect(forbiddenSpecifier("src/lib/interviews/x.ts", "zod")).toBe(false);
    expect(forbiddenSpecifier("src/lib/interviews/x.ts", "./gate-queries")).toBe(false);
    for (const allowed of SENDER_ALLOWED_IMPORTERS) {
      expect(forbiddenSpecifier(allowed, "@/lib/comms/resend")).toBe(true);
      expect(isAllowedSenderImporter(allowed)).toBe(true);
    }
    expect(isAllowedSenderImporter(SEND_MODULE)).toBe(false);
    expect(mentionsResendDomain("fetch('https://api.resend.com/emails')")).toBe(true);
    expect(mentionsResendDomain("sendResendEmail({ to: address })")).toBe(false);

    expect(claimedValueMentions("const c = row as ClaimedInvitation;")).toBe(1);
    expect(claimedValueMentions("const c = row as unknown as ClaimedInvitation;")).toBe(1);
    expect(claimedValueMentions("const c = <ClaimedInvitation>row;")).toBe(1);
    expect(claimedValueMentions("import type { ClaimedInvitation } from './invitation-send';")).toBe(0);
    expect(claimedValueMentions(
      "import type { ClaimedInvitation as Claimed } from './invitation-send';",
    )).toBe(1);
    expect(claimedValueMentions("type Claimed = ClaimedInvitation;")).toBe(1);

    expect(reExportsSender("export { sendInterviewInvitationEmail };")).toBe(true);
    expect(reExportsSender('export * from "./invitation-email";')).toBe(true);
    expect(reExportsSender("export async function sendInterviewInvitationEmail() {}")).toBe(false);
  });
});
