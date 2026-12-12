/**
 * EBATT-946 Sprint 1 spec case 8 — pin ADR-081's content.
 *
 * Fails if the record is missing, misnumbered, not Accepted (owner, 2026-12-11), loses the IEEE
 * 1115-2025 clause citations or the exact C.2 sentence, claims IEEE 485
 * conformance, or starts quoting standard text (blockquote/fenced code). The
 * standard is held under the owner's licence and is cited by clause number only.
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

import { parseAdrRecord } from "../../../scripts/lib/adr-records";

const FILE = "ADR-081-nicd-ieee1115-sizing.md";
const REPO_ROOT = path.resolve(__dirname, "../../..");
const SOURCE = readFileSync(path.join(REPO_ROOT, "adr", FILE), "utf8");
const C2_SENTENCE =
  "No float-charging correction factor applied (IEEE 1115-2025 Annex C, C.2): the datasheet does not state its charging basis.";

describe("ADR-081 NiCd IEEE 1115 sizing method", () => {
  it("parses as Accepted, ADR-081, dated 2026-12-10", () => {
    const row = parseAdrRecord(FILE, SOURCE);
    expect(row.slug).toBe("ADR-081-nicd-ieee1115-sizing");
    expect(row.number).toBe("081");
    expect(row.statusSummary).toBe("Accepted");
    expect(row.date).toBe("2026-12-10");
  });

  it("cites 6.5.2 and Annex C C.1/C.2 by number and carries the exact C.2 sentence", () => {
    for (const token of ["6.5.2", "Annex C", "C.1", "C.2"]) {
      expect(SOURCE, `missing citation ${token}`).toContain(token);
    }
    expect(SOURCE).toContain(C2_SENTENCE);
  });

  it("never claims IEEE 485 conformance", () => {
    const lines = SOURCE.split("\n").filter((line) => /IEEE (Std )?485/.test(line));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.toLowerCase(), `unnegated IEEE 485 claim: ${line}`).toMatch(
        /\b(not|no|outside|out of|may not|never)\b/,
      );
    }
  });

  it("quotes no standard text: no blockquote and no fenced code block", () => {
    for (const line of SOURCE.split("\n")) {
      expect(line.startsWith(">"), `blockquote: ${line}`).toBe(false);
      expect(line.startsWith("```"), `fenced code: ${line}`).toBe(false);
    }
  });
});
