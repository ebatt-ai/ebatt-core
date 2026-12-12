/**
 * EBATT-730 Sprint 6 — the evidence request library (plan §S6.7 6a).
 *
 * The file is `src/lib/interviews/operator-evidence-api.ts`: the verdict builder and form helpers, a
 * sibling of operator-review-api.ts re-exported whole from operator-api.ts. Case 1 reads the file as
 * text: every import is a whole-statement `import type`, there is no `export … from`, and no comment
 * hides a forbidden specifier. Case 2 proves operator-api's `export *` re-exports the same objects,
 * so a local export of the same name cannot shadow one silently. Cases 3-9 pin the server contract
 * (length, refusal wording, one link at most) against the server's own schema.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import * as operator from "@/lib/interviews/operator-api";
import * as evidence from "@/lib/interviews/operator-evidence-api";
import {
  OD35_TARGET_REACHED_SENTENCE, OPERATOR_EXPORT_CHAR_LIMIT, OPERATOR_EXPORT_ROW_LIMIT,
  OPERATOR_VERDICT_EVIDENCE_MAX, evidenceRequest, exportRequest, od35Progress,
  verdictFormBody, verdictFormInput, verdictLinkValue, verdictRequest,
  type VerdictFormInput,
} from "@/lib/interviews/operator-evidence-api";
import { OD35_TARGET, od35Counter } from "@/lib/interviews/evidence-tally";
import { EXPORT_CHAR_LIMIT, EXPORT_ROW_LIMIT } from "@/lib/interviews/export";
import type { InterviewVerdict } from "@/lib/interviews/response-types";
import { VERDICT_EVIDENCE_MAX, verdictBodySchema } from "@/lib/interviews/verdict-queries";

const LIST_PATH = "/api/v1/admin/interviews/responses";

/** Block and line comments removed, as operator-review-api.test.ts:38-43 does. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

/** A full InterviewVerdict: all nine fields, fixed values. */
const STORED: InterviewVerdict = {
  id: "iver-1",
  responseId: "resp-1",
  hypothesisId: "H5",
  verdict: "supports",
  evidenceText: "Pays per lead",
  evidenceAnswerId: "ians_1",
  evidenceArtefactId: null,
  recordedBy: "usr_ops",
  recordedAt: "2026-11-11T09:00:00Z",
};

/** The blank row with the given controls changed. */
function row(overrides: Partial<VerdictFormInput> = {}): VerdictFormInput {
  return { ...verdictFormInput("H5", null), ...overrides };
}

/** The body the row sends, or a thrown fixture refusal. */
function bodyOf(input: VerdictFormInput) {
  const outcome = verdictFormBody(input);
  if (!outcome.ok) throw new Error(`fixture refused: ${outcome.message}`);
  return outcome.body;
}

describe("EBATT-730 Sprint 6 — evidence library import rules and re-export identity", () => {
  it("case 1: every import is a whole-statement import type, with no re-export and no banned specifier", () => {
    const source = readFileSync(join(process.cwd(), "src/lib/interviews/operator-evidence-api.ts"), "utf-8");
    const body = stripComments(source);

    const imports = body.match(/^[ \t]*import\b[^;]*?["'][^"']+["']/gm) ?? [];
    expect(imports.length).toBeGreaterThan(0);
    for (const statement of imports) {
      expect(statement.trimStart().startsWith("import type "), statement.trim()).toBe(true);
    }

    const reexports = [...body.matchAll(/^[ \t]*export\b[^;]*?\bfrom\s*["']([^"']+)["']/gm)];
    expect(reexports.map((match) => match[1])).toEqual([]);

    const specifiers = imports.map((statement) => statement.match(/["']([^"']+)["']/)?.[1] ?? "");
    for (const specifier of specifiers) {
      expect(specifier.startsWith("@/"), specifier).toBe(false);
      expect(specifier.includes("server-only"), specifier).toBe(false);
      expect(specifier.includes("comms"), specifier).toBe(false);
      expect(specifier.includes("content/question"), specifier).toBe(false);
    }

    expect(source).toContain("A4(e)");
    expect(source).toContain("generated/types.ts");
  });

  it("case 2: every runtime export is the same object through operator-api's export *", () => {
    const names = Object.keys(evidence);
    expect(names.length).toBeGreaterThanOrEqual(5);
    for (const name of names) {
      expect(operator[name as keyof typeof operator], name).toBe(evidence[name as keyof typeof evidence]);
    }
  });
});

describe("EBATT-730 Sprint 6 — verdict builder and form helpers", () => {
  it("case 3: the operator maximum mirrors the server module's", () => {
    expect(OPERATOR_VERDICT_EVIDENCE_MAX).toBe(VERDICT_EVIDENCE_MAX);
  });

  it("case 4: the verdict request is a PUT with the JSON body and an encoded id", () => {
    const body = bodyOf(row({ verdict: "contradicts", evidenceText: "No budget", link: "" }));
    expect(verdictRequest("a/b", body)).toEqual({
      path: `${LIST_PATH}/a%2Fb/verdicts`,
      init: {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    });
  });

  it("case 5: a row needs a verdict and a non-blank sentence of at most 2,000 characters", () => {
    expect(verdictFormBody(row({ verdict: "", evidenceText: "Pays per lead" })))
      .toEqual({ ok: false, message: "Choose a verdict." });
    expect(verdictFormBody(row({ verdict: "supports", evidenceText: "   " })))
      .toEqual({ ok: false, message: "Write the evidence sentence." });
    expect(verdictFormBody(row({ verdict: "supports", evidenceText: ` ${"x".repeat(2001)}` })))
      .toEqual({ ok: false, message: "The evidence sentence is over 2000 characters." });
    expect(verdictFormBody(row({ verdict: "supports", evidenceText: "x".repeat(2000) })).ok).toBe(true);
  });

  it("case 6: the link becomes at most one id, and the sentence is sent trimmed", () => {
    expect(bodyOf(row({ verdict: "supports", evidenceText: "Pays per lead", link: "" }))).toMatchObject({
      evidenceAnswerId: null,
      evidenceArtefactId: null,
    });
    expect(bodyOf(row({ verdict: "supports", evidenceText: "Pays per lead", link: "answer:ians_1" }))).toMatchObject({
      evidenceAnswerId: "ians_1",
      evidenceArtefactId: null,
    });
    expect(bodyOf(row({ verdict: "supports", evidenceText: "Pays per lead", link: "artefact:iart_1" }))).toMatchObject({
      evidenceAnswerId: null,
      evidenceArtefactId: "iart_1",
    });
    expect(bodyOf(row({ verdict: "supports", evidenceText: "Pays per lead", link: "answer:a:b" })))
      .toMatchObject({ evidenceAnswerId: "a:b", evidenceArtefactId: null });
    for (const link of ["answer:", "bogus:x"]) {
      expect(bodyOf(row({ verdict: "supports", evidenceText: "Pays per lead", link })), link).toMatchObject({
        evidenceAnswerId: null,
        evidenceArtefactId: null,
      });
    }
    expect(bodyOf(row({ verdict: "supports", evidenceText: "  Pays per lead  ", link: "" })).evidenceText)
      .toBe("Pays per lead");
    expect(bodyOf(row({ verdict: "supports", evidenceText: "Pays per lead", link: "" })).hypothesisId)
      .toBe("H5");
  });

  it("case 7: the stored verdict's link reads as the select's value and round-trips", () => {
    expect(verdictLinkValue(STORED)).toBe("answer:ians_1");
    const artefactLinked = { ...STORED, evidenceAnswerId: null, evidenceArtefactId: "iart_1" };
    expect(verdictLinkValue(artefactLinked)).toBe("artefact:iart_1");
    expect(verdictLinkValue({ ...STORED, evidenceAnswerId: null, evidenceArtefactId: null })).toBe("");
    expect(bodyOf(verdictFormInput("H5", STORED))).toMatchObject({
      evidenceAnswerId: "ians_1",
      evidenceArtefactId: null,
    });
  });

  it("case 8: an unrecorded row starts blank (A7), and a stored verdict fills it", () => {
    expect(verdictFormInput("H9", null)).toEqual({
      hypothesisId: "H9",
      verdict: "",
      evidenceText: "",
      link: "",
    });
    expect(verdictFormInput("H5", STORED)).toEqual({
      hypothesisId: "H5",
      verdict: "supports",
      evidenceText: "Pays per lead",
      link: "answer:ians_1",
    });
  });

  it("case 9: every body the row sends passes the server's own schema", () => {
    const links = ["answer:ians_1", "artefact:iart_1", ""];
    for (const link of links) {
      const parsed = verdictBodySchema.safeParse(bodyOf(row({ verdict: "no_evidence", evidenceText: "No evidence yet", link })));
      expect(parsed.success, link).toBe(true);
    }
  });
});

describe("EBATT-730 Sprint 8 — evidence builder and tally text", () => {
  it("case 10: the evidence request is a GET of the admin evidence route", () => {
    expect(evidenceRequest()).toEqual({
      path: "/api/v1/admin/interviews/evidence",
      init: { method: "GET" },
    });
  });

  it("case 11: the progress reads 'n of 2' and counts whatever the counter holds", () => {
    expect(od35Progress({ counted: 1, target: 2 })).toBe("1 of 2");
    expect(od35Progress({ counted: 3, target: 2 })).toBe("3 of 2");
    expect(od35Progress(od35Counter([], []))).toBe(`0 of ${OD35_TARGET}`);
  });

  it("case 12: the target sentence is A5's wording and claims no document changed", () => {
    expect(OD35_TARGET_REACHED_SENTENCE).toBe(
      "The tally has reached the target. Lifting the hold is the owner's recorded decision; "
      + "this console does not record it.",
    );
    expect(OD35_TARGET_REACHED_SENTENCE).not.toMatch(/confirmed/i);
    expect(OD35_TARGET_REACHED_SENTENCE).not.toMatch(/\blifted\b/i);
    expect(OD35_TARGET_REACHED_SENTENCE).not.toMatch(/OD-35 (is )?met/i);
  });
});

describe("EBATT-730 Sprint 9 — export builder and mirrors", () => {
  it("case 13: the export request is a GET of the admin export route with the encoded cohort", () => {
    expect(exportRequest("a/b", "csv", false)).toEqual({
      path: "/api/v1/admin/interviews/export?cohortId=a%2Fb&format=csv&includeIdentity=false",
      init: { method: "GET" },
    });
    expect(exportRequest("icoh_1", "json", true).path)
      .toMatch(/format=json&includeIdentity=true$/);
  });

  it("case 14: the operator budgets mirror the export module's", () => {
    expect(OPERATOR_EXPORT_ROW_LIMIT).toBe(EXPORT_ROW_LIMIT);
    expect(OPERATOR_EXPORT_CHAR_LIMIT).toBe(EXPORT_CHAR_LIMIT);
  });

  it("case 15: every query the builder sends fits the route's strict query", () => {
    for (const format of ["csv", "json"] as const) {
      for (const includeIdentity of [false, true]) {
        const params = new URL(exportRequest("icoh_1", format, includeIdentity).path, "http://x").searchParams;
        expect([...params.keys()]).toEqual(["cohortId", "format", "includeIdentity"]);
        expect(params.get("format")).toBe(format);
        expect(["true", "false"]).toContain(params.get("includeIdentity"));
      }
    }
  });
});
