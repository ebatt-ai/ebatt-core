import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  ALLOWED_PRODUCTION_COPYLEFT,
  LICENCE_RESOLUTIONS,
  collectNoticeEntries,
  disallowedProductionLicences,
  renderThirdPartyNotices,
  type Lockfile,
  type NoticeEntry,
} from "../../../scripts/generate-third-party-notices";
import { OVERLAY } from "./overlay-path";

const REPO_ROOT = resolve(__dirname, "../../..");
const LOCKFILE = join(REPO_ROOT, "package-lock.json");
const NOTICES = join(OVERLAY, "THIRD-PARTY-NOTICES.md");

const readLockfile = (): Lockfile => JSON.parse(readFileSync(LOCKFILE, "utf8")) as Lockfile;
const readNotices = (): string => readFileSync(NOTICES, "utf8");
const isNodeModulesKey = (key: string): boolean => key.split("/")[0] === "node_modules";
const synthetic = (overrides: Partial<NoticeEntry>): NoticeEntry => ({
  path: "node_modules/x",
  version: "1.0.0",
  license: "MIT",
  dev: false,
  ...overrides,
});

describe("EBATT-916 third-party notices (Sprint 3)", () => {
  it("matches a fresh render of the lockfile byte for byte", () => {
    expect(renderThirdPartyNotices(collectNoticeEntries(readLockfile()))).toBe(readNotices());
  });

  it("summarises every lockfile package and lists one row per entry", () => {
    const lock = readLockfile();
    const expected = Object.keys(lock.packages ?? {}).filter(isNodeModulesKey).length;
    const notices = readNotices();

    const summary = notices.split("## Packages")[0];
    const summaryTotal = summary
      .split("\n")
      .filter((line) => /^\| .+ \| \d+ \|$/.test(line))
      .map((line) => Number(line.slice(0, -2).split("|").pop()?.trim()))
      .reduce((sum, count) => sum + count, 0);

    expect(summaryTotal).toBe(expected);
    expect(notices.split("\n").filter((line) => line.startsWith("| `node_modules/"))).toHaveLength(expected);
  });

  it("records a resolution for every non-SPDX entry and an allowlist reason for each allowlisted path", () => {
    const lock = readLockfile();
    for (const path of Object.keys(LICENCE_RESOLUTIONS)) {
      expect(lock.packages, `${path} is in the lockfile`).toHaveProperty([path]);
    }
    for (const path of Object.keys(ALLOWED_PRODUCTION_COPYLEFT)) {
      expect(LICENCE_RESOLUTIONS, `${path} has a licence resolution`).toHaveProperty([path]);
    }
  });

  it("finds no disallowed production licence on the current lockfile", () => {
    expect(disallowedProductionLicences(collectNoticeEntries(readLockfile()))).toEqual([]);
  });

  it("flags GPL and SEE LICENSE production entries and ignores dev-only copyleft", () => {
    const entries = [
      synthetic({ path: "node_modules/gpl", license: "GPL-3.0-only" }),
      synthetic({ path: "node_modules/see-license", license: "SEE LICENSE IN LICENSE" }),
      synthetic({ path: "node_modules/dev-gpl", license: "GPL-3.0-only", dev: true }),
    ];

    const flagged = disallowedProductionLicences(entries).map((entry) => entry.path);
    expect(flagged).toEqual(["node_modules/gpl", "node_modules/see-license"]);
  });
});
