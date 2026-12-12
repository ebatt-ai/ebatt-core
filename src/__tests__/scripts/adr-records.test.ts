/**
 * EBATT-578 Sprint 1 — the nine cases SPEC §5 Sprint 1 enumerates for the ADR header parser.
 *
 * Cases 1–8 run on inline fixtures, one per header shape and failure branch. Case 9 runs the
 * parser over the real adr/ tree: every record must parse, and the row count is compared to the
 * record-file count, never to a typed number (SPEC §2.6 D3).
 */
import { readdirSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

import {
  AdrParseError,
  isAdrRecordFile,
  parseAdrRecord,
  sortNewestFirst,
  type AdrRow,
} from "../../../scripts/lib/adr-records";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const ADR_DIR = path.join(REPO_ROOT, "adr");
const FILE = "ADR-015-x.md";

/** Asserts `run` throws AdrParseError and that its message names `file`. */
function expectParseError(run: () => unknown, file: string): void {
  expect(run).toThrow(AdrParseError);
  expect(run).toThrow(file);
}

function row(slug: string, date: string | null): AdrRow {
  const number = slug.slice(4, 7);
  return { slug, number, title: "t", status: "Accepted", statusSummary: "Accepted", date };
}

describe("parseAdrRecord — header shapes", () => {
  it("should parse the bold-colon shape", () => {
    const md = "# ADR-015 — Section Method X\n\n**Status:** Accepted\n**Date:** 2026-08-22\n\n## Context\n";
    expect(parseAdrRecord(FILE, md)).toEqual({
      slug: "ADR-015-x",
      number: "015",
      title: "Section Method X",
      status: "Accepted",
      statusSummary: "Accepted",
      date: "2026-08-22",
    });
  });

  it("should parse the list-item shape and remove backticks from the title", () => {
    const md = "# ADR-028: Reserve the symbol `Kt` here\n- **Status:** Accepted\n- **Date:** 2026-09-21\n";
    const parsed = parseAdrRecord("ADR-028-kt.md", md);
    expect(parsed.title).toBe("Reserve the symbol Kt here");
    expect(parsed.statusSummary).toBe("Accepted");
    expect(parsed.date).toBe("2026-09-21");
  });

  it("should parse the table-row shape and strip bold markers from the status", () => {
    const md = [
      "# ADR-034: Canonical model",
      "",
      "| Field | Value |",
      "|---|---|",
      "| **Status** | **Accepted** (owner, 2026-10-02) — as the direction. |",
      "| **Date** | 2026-10-02 |",
      "",
    ].join("\n");
    const parsed = parseAdrRecord("ADR-034-canonical.md", md);
    expect(parsed.status).toBe("Accepted (owner, 2026-10-02) — as the direction.");
    expect(parsed.status).not.toContain("**");
    expect(parsed.statusSummary).toBe("Accepted");
    expect(parsed.date).toBe("2026-10-02");
  });

  it("should keep the whole ADR-029-shaped status and summarise its first clause", () => {
    const md =
      "# ADR-029: Namespaces\n**Status:** Accepted: Decisions 1–3 record rulings. **Open, handed on:** H1–H11.\n- **Date:** 2026-09-28\n";
    const parsed = parseAdrRecord("ADR-029-namespaces.md", md);
    expect(parsed.status).toBe("Accepted: Decisions 1–3 record rulings. Open, handed on: H1–H11.");
    expect(parsed.statusSummary).toBe("Accepted");
    expect(parsed.date).toBe("2026-09-28");
  });

  it("should summarise a parenthesised Proposed status as Proposed", () => {
    const md = "# ADR-015: Stub\n**Status:** Proposed (stub — to be completed later)\n";
    expect(parseAdrRecord(FILE, md).statusSummary).toBe("Proposed");
  });

  it("should take the date from the Date field, else the status, else null", () => {
    expect(parseAdrRecord(FILE, "# ADR-015: T\n**Status:** Accepted\n").date).toBeNull();
    expect(parseAdrRecord(FILE, "# ADR-015: T\n**Status:** Accepted — 2026-10-02\n").date).toBe("2026-10-02");
    const both = "# ADR-015: T\n**Status:** Accepted — 2026-10-02\n**Date:** 2026-08-01\n";
    expect(parseAdrRecord(FILE, both).date).toBe("2026-08-01");
  });
});

describe("parseAdrRecord / isAdrRecordFile — fail loud", () => {
  it.each([
    ["no H1", "**Status:** Accepted\n", "no '# ADR-NNN"],
    ["an H1 number that differs from the filename", "# ADR-016: T\n**Status:** Accepted\n", "H1 says ADR-016"],
    ["no Status", "# ADR-015: T\n**Date:** 2026-08-22\n", 'status ""'],
    ["a status opening Draft", "# ADR-015: T\n**Status:** Draft\n", 'status "Draft"'],
    ["an empty title", "# ADR-015: ``\n**Status:** Accepted\n", "empty title"],
  ])("should throw AdrParseError naming the file for %s", (_label, md, problem) => {
    expectParseError(() => parseAdrRecord(FILE, md), FILE);
    expect(() => parseAdrRecord(FILE, md)).toThrow(problem);
  });

  it("should throw for a non-record filename passed to parseAdrRecord", () => {
    expectParseError(() => parseAdrRecord("notes.md", "# ADR-015: T\n**Status:** Accepted\n"), "notes.md");
  });

  it("should throw for a misnamed ADR file and return false for non-records", () => {
    expectParseError(() => isAdrRecordFile("ADR-036-Bad_Name.md"), "ADR-036-Bad_Name.md");
    expect(isAdrRecordFile("ADR-INDEX.md")).toBe(false);
    expect(isAdrRecordFile("README.md")).toBe(false);
    expect(isAdrRecordFile("ADR-012-battery-multi-tenancy.md")).toBe(true);
  });
});

describe("sortNewestFirst", () => {
  it("should order newest first, undated last, ties by number descending then slug", () => {
    const input: AdrRow[] = [
      row("ADR-001-a", null),
      row("ADR-022-b", "2026-09-07"),
      row("ADR-034-c", "2026-10-02"),
      row("ADR-012-cosmic", "2026-05-22"),
      row("ADR-024-d", "2026-09-07"),
      row("ADR-012-battery", "2026-05-22"),
      row("ADR-002-e", null),
    ];
    const before = input.map((r) => r.slug);
    expect(sortNewestFirst(input).map((r) => r.slug)).toEqual([
      "ADR-034-c",
      "ADR-024-d",
      "ADR-022-b",
      "ADR-012-battery",
      "ADR-012-cosmic",
      "ADR-002-e",
      "ADR-001-a",
    ]);
    expect(input.map((r) => r.slug)).toEqual(before);
  });
});

describe("parseAdrRecord — real adr/ tree", () => {
  const recordFiles = readdirSync(ADR_DIR).filter(isAdrRecordFile);
  const rows = recordFiles.map((file) => parseAdrRecord(file, readFileSync(path.join(ADR_DIR, file), "utf-8")));
  const bySlug = new Map(rows.map((r) => [r.slug, r]));

  it("should parse every record file into exactly one row", () => {
    expect(recordFiles.length).toBeGreaterThan(0);
    expect(rows.length).toBe(recordFiles.length);
  });

  it("should keep both ADR-012 records", () => {
    expect(bySlug.has("ADR-012-battery-multi-tenancy")).toBe(true);
    expect(bySlug.has("ADR-012-cosmic-ui-design-system")).toBe(true);
  });

  it("should leave ADR-001 to ADR-010 undated", () => {
    const early = rows.filter((r) => Number(r.number) >= 1 && Number(r.number) <= 10);
    expect(early.length).toBeGreaterThan(0);
    for (const r of early) expect(r.date, r.slug).toBeNull();
  });

  it.each([
    ["ADR-001-cloudflare-service-selection", "Accepted", null],
    ["ADR-012-cosmic-ui-design-system", "Proposed", "2026-05-22"],
    ["ADR-019-owner-adjudication-eodv-equalize-voltage-window", "Accepted", "2026-08-25"],
    ["ADR-022-power-components-table", "Proposed", "2026-09-07"],
    ["ADR-024-scene-unit-discriminated-union", "Accepted", "2026-09-07"],
    ["ADR-029-project-id-namespace-divergence", "Accepted", "2026-09-28"],
    ["ADR-034-canonical-design-model", "Accepted", "2026-10-02"],
  ])("should parse %s as %s / %s", (slug, statusSummary, date) => {
    const r = bySlug.get(slug);
    expect(r, slug).toBeDefined();
    expect(r?.statusSummary).toBe(statusSummary);
    expect(r?.date).toBe(date);
  });
});
