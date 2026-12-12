import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import JSON5 from "json5";
import { describe, expect, it } from "vitest";

import { OVERLAY } from "./overlay-path";

const REPO_ROOT = resolve(__dirname, "../../..");

interface BindingRef {
  binding?: string;
}
interface RootConfig {
  routes?: Array<{ pattern?: string; zone_name?: string }>;
  vars?: Record<string, unknown>;
  assets?: BindingRef;
  browser?: BindingRef;
  r2_buckets?: Array<BindingRef & { bucket_name?: string }>;
  kv_namespaces?: Array<BindingRef & { id?: string }>;
  services?: BindingRef[];
  d1_databases?: Array<BindingRef & { database_name?: string; database_id?: string }>;
}

const text = (file: string): string => readFileSync(join(OVERLAY, file), "utf8");
const rootConfig = (): RootConfig =>
  JSON5.parse(readFileSync(join(REPO_ROOT, "wrangler.jsonc"), "utf8")) as RootConfig;
const bindingNames = (config: RootConfig): string[] =>
  [
    config.assets?.binding,
    config.browser?.binding,
    ...(config.r2_buckets ?? []).map((b) => b.binding),
    ...(config.kv_namespaces ?? []).map((k) => k.binding),
    ...(config.services ?? []).map((s) => s.binding),
    ...(config.d1_databases ?? []).map((d) => d.binding),
  ]
    .filter((name: unknown): name is string => typeof name === "string")
    .sort();
/** Amendment 2: derived at runtime, never typed, so no real value is in this source file. */
const forbiddenValues = (root: RootConfig): string[] => {
  const set = new Set<string>();
  for (const route of root.routes ?? []) {
    if (route.zone_name) set.add(route.zone_name);
    if (typeof route.pattern === "string") {
      set.add(route.pattern);
      set.add(route.pattern.split("/")[0]);
    }
  }
  for (const value of Object.values(root.vars ?? {})) {
    if (typeof value === "string" && value.startsWith("http")) set.add(value);
  }
  for (const db of root.d1_databases ?? []) {
    if (db.database_name) set.add(db.database_name);
    if (db.database_id) set.add(db.database_id);
  }
  for (const kv of root.kv_namespaces ?? []) {
    if (kv.id) set.add(kv.id);
  }
  for (const bucket of root.r2_buckets ?? []) {
    if (bucket.bucket_name) set.add(bucket.bucket_name);
  }
  return [...set];
};

describe("EBATT-916 overlay README (Sprint 3)", () => {
  const readme = text("README.md");

  it("opens with the title, the AGPL NOTICE block and the licence pointers", () => {
    expect(readme.startsWith("# eBatt")).toBe(true);
    expect(readme).toContain("Copyright (C) 2026 eBatt Limited, and its successors and assigns");
    expect(readme).toContain("This program is free software");
    expect(readme).toContain("This program is distributed in the hope that it will be useful");
    expect(readme).toContain("You should have received a copy of the GNU Affero General Public License");
    expect(readme).toContain("© eBatt Limited");
    expect(readme).toContain("LICENSES");
    expect(readme).toContain("THIRD-PARTY-NOTICES.md");
  });

  it("states what the repository is not", () => {
    expect(readme).toContain("The commercial layer is not published here.");
    expect(readme).toContain("The battery catalogue data is not included.");
    expect(readme).toContain("The `docs/` directory is not included.");
    expect(readme).toContain(
      "Issue numbers in comments refer to a private tracker, and links into `docs/` do not resolve.",
    );
  });

  it("gives the four quick-start commands in order and names Node 22 and the ports", () => {
    const block = readme.match(/```bash\n([\s\S]*?)```/);
    if (!block) throw new Error("README has no fenced bash quick-start block");
    expect(block[1].trimEnd().split("\n").map((line) => line.trim())).toEqual([
      "npm ci",
      "cp .dev.vars.example .dev.vars",
      "npx wrangler d1 migrations apply DB --local",
      "npm run preview:local -- --port 8788",
    ]);
    expect(readme).toContain("Node 22");
    expect(readme).toContain("http://localhost:8788");
    expect(readme).toContain("8787");
  });

  it("names the three feature-status rows and the environment variables they need", () => {
    expect(readme).toContain("Works with no keys");
    expect(readme).toContain("Needs your own key");
    expect(readme).toContain("Needs a commercial licence");
    for (const key of [
      "ANTHROPIC_API_KEY",
      "STRIPE_SECRET_KEY",
      "STRIPE_WEBHOOK_SECRET",
      "RESEND_API_KEY",
      "ERPNEXT_API_KEY",
      "ERPNEXT_API_SECRET",
      "GITHUB_PAT",
    ]) {
      expect(readme, `README names ${key}`).toContain(key);
    }
  });

  it("lists the excluded-tests placeholder and the governance links", () => {
    expect(readme).toContain(
      "Tests that need the withheld modules and data are not included in this repository.",
    );
    // The operator export replaces the placeholder with a count and one bullet per left-out file.
    if (!/^Excluded tests: <!-- EXCLUDED-TESTS -->$/m.test(readme)) {
      const filled = /^Excluded tests: (\d+) files that [^\n]+\n\n((?:- `[^`\n]+`\n)+)/m.exec(readme);
      if (!filled) throw new Error("README has neither the placeholder nor a filled excluded-tests list");
      expect(filled[2].trimEnd().split("\n")).toHaveLength(Number(filled[1]));
    }
    for (const file of ["CLA.md", "CONTRIBUTING.md", "SECURITY.md"]) {
      expect(readme, `README links ${file}`).toContain(file);
    }
  });
});

describe("EBATT-916 overlay run configuration (Sprint 3)", () => {
  it("keeps .dev.vars.example to three dummy keys with no secret shape", () => {
    const example = text(".dev.vars.example");
    const pairs = example
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.startsWith("#"))
      .map((line) => {
        const at = line.indexOf("=");
        return [line.slice(0, at), line.slice(at + 1)] as const;
      });

    expect(pairs.map(([key]) => key).sort()).toEqual([
      "ATLAS_INGEST_SECRET",
      "CALCOM_WEBHOOK_SECRET",
      "RESEND_API_KEY",
    ]);
    for (const [, value] of pairs) expect(value.startsWith("local-dev-")).toBe(true);
    expect(example).not.toMatch(/(sk_|pat_|AKIA)/);
    expect(example).not.toMatch(/[A-Za-z0-9]{32}/);
  });

  it("ships a strict, route-free, placeholder-only overlay config", () => {
    const overlay = JSON.parse(text("wrangler.jsonc")) as RootConfig;

    expect(overlay).not.toHaveProperty("routes");
    for (const db of overlay.d1_databases ?? []) {
      expect(db.database_id?.startsWith("REPLACE_WITH_"), "d1 database_id").toBe(true);
    }
    for (const kv of overlay.kv_namespaces ?? []) {
      expect(kv.id?.startsWith("REPLACE_WITH_"), "kv id").toBe(true);
    }
    for (const bucket of overlay.r2_buckets ?? []) {
      // Lower case with hyphens: wrangler rejects any other bucket name, even for a local preview.
      expect(bucket.bucket_name, "r2 bucket_name").toMatch(/^replace-with-[a-z-]+[a-z]$/);
    }

    if (OVERLAY !== REPO_ROOT) {
      const root = rootConfig();
      expect(bindingNames(overlay)).toEqual(bindingNames(root));
      const haystack = JSON.stringify(overlay);
      for (const value of forbiddenValues(root)) {
        expect(haystack, `overlay config leaks ${value}`).not.toContain(value);
      }
    }
  });
});
