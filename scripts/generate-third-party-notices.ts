#!/usr/bin/env node
/**
 * generate-third-party-notices.ts (EBATT-916 Sprint 3)
 *
 * Deterministic: reads package-lock.json only, never node_modules, so the
 * result does not depend on which platform's optional binaries are installed.
 * Writes public-overlay/THIRD-PARTY-NOTICES.md when that directory exists
 * (this private tree) and THIRD-PARTY-NOTICES.md at the root otherwise (after
 * the operator export). The anti-drift check lives in
 * src/__tests__/public-overlay/notices.test.ts, which re-renders in memory.
 *
 * Usage: npx tsx scripts/generate-third-party-notices.ts
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

export interface LockPackage {
  version?: string;
  license?: string;
  dev?: boolean;
}
export interface Lockfile {
  packages?: Record<string, LockPackage>;
}
export interface NoticeEntry {
  path: string;
  version: string;
  license: string;
  dev: boolean;
}

/** Lockfile entries whose licence field does not state an SPDX licence. Each is a recorded decision. */
export const LICENCE_RESOLUTIONS: Readonly<Record<string, string>> = {
  "node_modules/@calcom/embed-core": "AGPL-3.0-only (client-side JS) OR Cal.com EE",
  "node_modules/@calcom/embed-react": "AGPL-3.0-only (client-side JS) OR Cal.com EE",
  "node_modules/@calcom/embed-snippet": "AGPL-3.0-only (client-side JS) OR Cal.com EE",
  "node_modules/webgl-constants": "MIT",
};

/** Production copyleft accepted with a recorded reason; the project itself is AGPL-3.0-or-later. */
export const ALLOWED_PRODUCTION_COPYLEFT: Readonly<Record<string, string>> = {
  "node_modules/@calcom/embed-core": "AGPL-3.0 matches the project licence; client-side embed; EE option unused",
  "node_modules/@calcom/embed-react": "AGPL-3.0 matches the project licence; client-side embed; EE option unused",
  "node_modules/@calcom/embed-snippet": "AGPL-3.0 matches the project licence; client-side embed; EE option unused",
};

/** Copyleft SPDX families that block a production dependency unless a recorded decision allows it. */
const DISALLOWED = /^(?:A?GPL|SSPL|CPAL|OSL|EUPL)-/;

/** Keep every lockfile entry under node_modules, resolve its licence and sort by lockfile path. */
export function collectNoticeEntries(lock: Lockfile): NoticeEntry[] {
  const packages = lock.packages ?? {};
  return Object.entries(packages)
    .filter(([p]) => p.split("/")[0] === "node_modules")
    .map(([p, pkg]) => ({
      path: p,
      version: pkg.version ?? "",
      license: LICENCE_RESOLUTIONS[p] ?? pkg.license ?? "UNKNOWN",
      dev: pkg.dev === true,
    }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** Spec §4.4 format; a trailing empty line makes join() end the file with one newline. */
export function renderThirdPartyNotices(entries: readonly NoticeEntry[]): string {
  const counts = new Map<string, number>();
  for (const entry of entries) counts.set(entry.license, (counts.get(entry.license) ?? 0) + 1);
  const summary = [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );

  const lines: string[] = [
    "# Third-Party Notices",
    "",
    "This file is generated from `package-lock.json` by",
    "`scripts/generate-third-party-notices.ts`. Do not edit it by hand.",
    "",
    "## Summary",
    "",
    "| Licence | Packages |",
    "|---|---:|",
    ...summary.map(([license, count]) => `| ${license} | ${count} |`),
    "",
    "## Packages",
    "",
    "| Lockfile path | Version | Licence |",
    "|---|---|---|",
    ...entries.map((entry) => `| \`${entry.path}\` | ${entry.version} | ${entry.license} |`),
    "",
  ];
  return lines.join("\n");
}

/** Spec §5 Sprint 3 predicate: production only, allowlisted paths and dev-only LGPL excluded. */
export function disallowedProductionLicences(entries: readonly NoticeEntry[]): NoticeEntry[] {
  return entries.filter((entry) => {
    if (entry.dev || entry.path in ALLOWED_PRODUCTION_COPYLEFT) return false;
    if (entry.license === "UNKNOWN" || entry.license === "SEE LICENSE IN LICENSE") return true;
    return entry.license
      .replace(/\([^)]*\)/g, " ")
      .split(/\s+(?:AND|OR)\s+/)
      .map((token) => token.trim())
      .filter((token) => DISALLOWED.test(token))
      .some((token) => !token.startsWith("LGPL-"));
  });
}

/**
 * Reads package-lock.json from the repo root, writes the notices file and
 * exits 1 when a production dependency needs an owner licensing decision.
 */
export function main(_argv: readonly string[] = []): number {
  const root = process.cwd();
  const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf-8")) as Lockfile;
  const entries = collectNoticeEntries(lock);
  const disallowed = disallowedProductionLicences(entries);
  const output = fs.existsSync(path.join(root, "public-overlay"))
    ? path.join("public-overlay", "THIRD-PARTY-NOTICES.md")
    : "THIRD-PARTY-NOTICES.md";
  fs.writeFileSync(path.join(root, output), renderThirdPartyNotices(entries), "utf-8");
  const decisionCount = Object.keys(ALLOWED_PRODUCTION_COPYLEFT).length;
  console.log(`${entries.length} entries, ${decisionCount} production-copyleft decisions`);
  if (disallowed.length > 0) {
    for (const entry of disallowed) console.error(`disallowed production licence: ${entry.path} (${entry.license})`);
    return 1;
  }
  return 0;
}

// Only when invoked directly (scripts/generate-adr-content.ts precedent), so tests can import.
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
