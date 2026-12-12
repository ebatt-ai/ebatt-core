import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { OVERLAY } from "./overlay-path";

const REPO_ROOT = resolve(__dirname, "../../..");
/** True in this private tree; false after the operator export (overlay copied to root). */
const PRIVATE = existsSync(join(REPO_ROOT, "public-overlay"));
const WORKFLOWS = join(OVERLAY, ".github/workflows");

const text = (file: string): string => readFileSync(join(OVERLAY, file), "utf8");
const workflowTexts = (): Array<{ file: string; body: string }> =>
  readdirSync(WORKFLOWS)
    .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
    .map((file) => ({ file, body: readFileSync(join(WORKFLOWS, file), "utf8") }));

const MANIFEST = [
  "LICENSE",
  "LICENSES/AGPL-3.0.txt",
  "LICENSES/GPL-3.0.txt",
  "LICENSES/BSD-3-Clause-CENTAUR.txt",
  "README.md",
  "CONTRIBUTING.md",
  "SECURITY.md",
  "GOVERNANCE.md",
  "TRADEMARK.md",
  "CODE_OF_CONDUCT.md",
  "THIRD-PARTY-NOTICES.md",
  ".dev.vars.example",
  "wrangler.jsonc",
  ".github/workflows/ci.yml",
  ".github/workflows/cla.yml",
] as const;

describe("EBATT-916 overlay set completeness (Sprint 4)", () => {
  it("holds every manifest file and the project licence declaration", () => {
    const missing = MANIFEST.filter((file) => !existsSync(join(OVERLAY, file)));
    expect(missing).toEqual([]);
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
      license?: string;
      private?: boolean;
    };
    expect(pkg.license).toBe("AGPL-3.0-or-later");
    expect(pkg.private).toBe(true);
  });

  it("ships the probe and its leg when the private overlay is present", () => {
    if (!PRIVATE) return; // the export may omit the private RA artefacts
    expect(existsSync(join(REPO_ROOT, "scripts/verify-public-overlay.ts"))).toBe(true);
    expect(existsSync(join(REPO_ROOT, ".github/ra-legs/4910-public-overlay.sh"))).toBe(true);
  });
});

describe("EBATT-916 overlay workflows (Sprint 4)", () => {
  it("runs every job on ubuntu-latest and names no local runner", () => {
    const workflows = workflowTexts();
    expect(workflows.length).toBeGreaterThanOrEqual(2);
    for (const { file, body } of workflows) {
      const runsOn = body
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.startsWith("runs-on:"));
      expect(runsOn.length, file).toBeGreaterThan(0);
      for (const line of runsOn) expect(line, file).toBe("runs-on: ubuntu-latest");
      // Amendment 3: inspect the raw text, not comment-stripped text.
      const lower = body.toLowerCase();
      for (const needle of ["ebatt-cla", "self-hosted", "selfhosted", "ebatt_runner"]) {
        expect(lower, `${file} names ${needle}`).not.toContain(needle);
      }
      expect(body, `${file} names NUC`).not.toMatch(/\bNUC\b/);
      expect(body, `${file} names a CT host`).not.toMatch(/\bCT\s*\d/);
    }
  });

  it("keeps ci.yml hosted, read-only, and limited to typecheck, lint and unit tests", () => {
    const ci = readFileSync(join(WORKFLOWS, "ci.yml"), "utf8");
    // Block form only: `permissions: contents: read` on one line is invalid YAML.
    expect(ci).toMatch(/^permissions:\n {2}contents: read$/m);
    expect(ci).toContain("npm ci");
    expect(ci).toContain("npx tsc --noEmit");
    expect(ci).toContain("npm run lint");
    expect(ci).toContain("npm test");
    expect(ci).not.toContain("pull_request_target");
    expect(ci).not.toContain("secrets.");
  });

  it("keeps cla.yml fork-only, SHA-pinned and GITHUB_TOKEN-only", () => {
    const cla = readFileSync(join(WORKFLOWS, "cla.yml"), "utf8");
    expect(cla).toContain(
      "contributor-assistant/github-action@ca4a40a7d1004f18d9960b404b97e5f30a505a08",
    );
    expect(cla).toContain("pull_request_target");
    expect(cla).toContain("issue_comment");
    expect(cla).toContain("runs-on: ubuntu-latest");
    const refs = [...cla.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((match) => match[1]);
    expect([...new Set(refs)]).toEqual(["GITHUB_TOKEN"]);
  });

  it("registers the probe in a leg that points at the preview and the probe", () => {
    if (!PRIVATE) return;
    const leg = readFileSync(join(REPO_ROOT, ".github/ra-legs/4910-public-overlay.sh"), "utf8");
    expect(leg).toContain("scripts/verify-public-overlay.ts");
    expect(leg).toContain("BASE_URL=http://localhost:8788");
  });

  it("carries no owner address or secret-shaped literal in the manifest", () => {
    // Amendment 2: assemble the email needle at runtime; the source holds no literal.
    const email = ["vanya", "@"].join("");
    const secrets = ["sk_live_", "AKIA", "ghp_", "pat_"];
    for (const file of MANIFEST) {
      const body = text(file);
      expect(body, `${file} holds an owner address`).not.toContain(email);
      const lower = body.toLowerCase();
      for (const token of secrets) expect(lower, `${file} holds ${token}`).not.toContain(token.toLowerCase());
    }
  });
});
