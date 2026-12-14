/**
 * EBATT-BUGFIX-3405 — no link in `src/` still sends the old `return=` parameter.
 *
 * `SignupClient`/`LoginClient` read `returnTo`; a link that says `return=` stores
 * nothing and the verify step falls back to `/tools?welcome=true`. This test is a
 * regression pin over the whole source tree, not a proof of absence: a link built
 * by runtime concatenation would evade it.
 *
 * The needles are assembled from parts so this file's own source cannot match,
 * and the walker asserts it actually visited the component under test.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const ROOT = process.cwd();
const SRC = resolve(ROOT, "src");

const BAD_SIGNUP = "/auth/signup?return" + "=";
const BAD_LOGIN = "/auth/login?return" + "=";
const NEEDLES = [BAD_SIGNUP, BAD_LOGIN];

/** Every `.ts`/`.tsx` file under `dir`, recursively. */
function walk(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walk(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

/** 1-based line number of `index` in `content`. */
function lineOf(content: string, index: number): number {
  return content.slice(0, index).split("\n").length;
}

describe("legacy ?return= signup/login links (EBATT-BUGFIX-3405)", () => {
  it("src/ contains no legacy signup/login link that names return rather than returnTo", () => {
    const files = walk(SRC);

    // Vacuity guards: a broken walk must not pass.
    expect(files.length).toBeGreaterThanOrEqual(50);
    expect(
      files.some((file) =>
        relative(ROOT, file).split("\\").join("/").endsWith("src/components/auth/SignupGateModal.tsx"),
      ),
    ).toBe(true);

    const hits: string[] = [];
    for (const file of files) {
      const content = readFileSync(file, "utf8");
      for (const needle of NEEDLES) {
        let index = content.indexOf(needle);
        while (index !== -1) {
          const path = relative(ROOT, file).split("\\").join("/");
          hits.push(`${path}:${lineOf(content, index)} — ${needle}`);
          index = content.indexOf(needle, index + needle.length);
        }
      }
    }

    expect(hits).toEqual([]);
  });
});
