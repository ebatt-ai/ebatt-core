/**
 * EBATT-921 Sprint 2 — the pure redactor (SPEC §4.5). Covers Sprint 2 tests 1–9 and the operator
 * amendments: A1 (widget prefix becomes the empty string, still a hit), A2 (`RedactedText` brand),
 * A3 (the `phone` and `ipv6` rules) and A7 (the full feedback-widget body loses the reporter's
 * email and page path).
 *
 * All fixture values are invented. The redactor returns hit KINDS only; no assertion may read a
 * matched value out of `hits`.
 */
import { describe, expect, it } from "vitest";
import {
  REDACTION_MARKER,
  matchesTerm,
  redact,
  type RedactionHitKind,
} from "@/lib/public-issues/redact";

const NO_TERMS: readonly string[] = [];

interface Vector {
  kind: RedactionHitKind;
  text: string;
}

const CODE_VECTORS: Vector[] = [
  { kind: "email", text: "jane.doe@example.test" },
  { kind: "url", text: "https://example.test/feedback" },
  { kind: "ipv4", text: "192.0.2.10" },
  { kind: "path", text: "/design-studio/workbench" },
  { kind: "handle", text: "@jane_doe" },
  { kind: "token", text: "A1b2C3d4E5f6G7h8I9j0K" },
  { kind: "digits", text: "1234567" },
  { kind: "internal_code", text: "EBATT-921" },
  { kind: "internal_code", text: "OD-123" },
  { kind: "internal_code", text: "ADR-078" },
];

describe("EBATT-921 redactor — code patterns", () => {
  it.each(CODE_VECTORS)("1: $kind vector becomes the marker and records $kind", ({ kind, text }) => {
    const result = redact({ text, terms: NO_TERMS, sourcePrefix: "E" });
    expect(result.text).toBe(REDACTION_MARKER);
    expect(result.hits).toEqual([kind]);
  });

  it("2: a currency symbol or code beside a digit becomes the marker", () => {
    for (const text of ["$1,200", "USD 1,200"]) {
      const result = redact({ text, terms: NO_TERMS, sourcePrefix: "E" });
      expect(result.text, text).toBe(REDACTION_MARKER);
      expect(result.hits, text).toEqual(["currency"]);
    }
  });

  it("3: A1 — the leading widget prefix is removed, not replaced with the marker", () => {
    for (const [input, expected] of [
      ["[bug] Crash", "Crash"],
      ["[suggestion] Add a chart", "Add a chart"],
      ["[Bug] Crash", "Crash"],
    ] as const) {
      const result = redact({ text: input, terms: NO_TERMS, sourcePrefix: "E" });
      expect(result.text, input).toBe(expected);
      expect(result.text.startsWith(REDACTION_MARKER), input).toBe(false);
      expect(result.hits, input).toEqual(["widget_prefix"]);
    }
  });

  it("4: an issue reference is rewritten to the source prefix and number", () => {
    const e = redact({ text: "#123", terms: NO_TERMS, sourcePrefix: "E" });
    const f = redact({ text: "#456", terms: NO_TERMS, sourcePrefix: "F" });
    expect(e.text).toBe("E-123");
    expect(f.text).toBe("F-456");
    expect(e.hits).toEqual(["issue_reference"]);
    expect(f.hits).toEqual(["issue_reference"]);
  });
});

describe("EBATT-921 redactor — terms and marker", () => {
  it("5: a fixture term is removed whole-word and case-blind; short terms are ignored", () => {
    const hit = redact({
      text: "The Zorbatrix device failed",
      terms: ["zorbatrix"],
      sourcePrefix: "E",
    });
    expect(hit.text).toBe(`The ${REDACTION_MARKER} device failed`);
    expect(hit.hits).toEqual(["term"]);

    const short = redact({ text: "xyz here", terms: ["xyz"], sourcePrefix: "E" });
    expect(short.text).toBe("xyz here");
    expect(short.hits).toEqual([]);

    const wholeWord = redact({ text: "delta deltas", terms: ["delta"], sourcePrefix: "E" });
    expect(wholeWord.text).toBe(`${REDACTION_MARKER} deltas`);

    expect(matchesTerm("The Zorbatrix", "zorbatrix")).toBe(true);
    expect(matchesTerm("deltas", "delta")).toBe(false);
    expect(matchesTerm("xyz", "xyz")).toBe(false);
  });

  it("6: the term 'removed' never redacts the marker", () => {
    const result = redact({
      text: `keep ${REDACTION_MARKER} as it is`,
      terms: ["removed"],
      sourcePrefix: "E",
    });
    expect(result.text).toBe(`keep ${REDACTION_MARKER} as it is`);
    expect(result.hits).toEqual([]);
  });

  it("7: hits are distinct kinds and carry no matched value", () => {
    const result = redact({
      text: "Contact jane.doe@example.test about /design-studio/workbench Zorbatrix",
      terms: ["Zorbatrix"],
      sourcePrefix: "E",
    });
    expect(result.hits).toEqual(["email", "path", "term"]);
    expect(new Set(result.hits).size).toBe(result.hits.length);
    const serialised = JSON.stringify(result.hits);
    expect(serialised).not.toContain("jane.doe@example.test");
    expect(serialised).not.toContain("/design-studio");
    expect(serialised).not.toContain("Zorbatrix");
  });

  it("8: re-running on marker-only output adds no code-pattern hit", () => {
    const first = redact({
      text: "mail jane.doe@example.test now",
      terms: NO_TERMS,
      sourcePrefix: "E",
    });
    expect(first.text).toBe(`mail ${REDACTION_MARKER} now`);
    expect(first.hits).toEqual(["email"]);

    const second = redact({ text: first.text, terms: NO_TERMS, sourcePrefix: "E" });
    expect(second.text).toBe(first.text);
    expect(second.hits).toEqual([]);
  });

  it("9: clean text is returned unchanged with no hits", () => {
    const clean = "Battery room ventilation looks correct today.";
    const result = redact({ text: clean, terms: NO_TERMS, sourcePrefix: "E" });
    expect(result.text).toBe(clean);
    expect(result.hits).toEqual([]);
  });
});

describe("EBATT-921 redactor — A3 phone and ipv6", () => {
  it("A3: phone vectors become the marker with kind 'phone'", () => {
    for (const text of ["+64 21 555 1234", "(09) 555-1234"]) {
      const result = redact({ text, terms: NO_TERMS, sourcePrefix: "E" });
      expect(result.text, text).toBe(REDACTION_MARKER);
      expect(result.hits, text).toEqual(["phone"]);
    }
  });

  it("A3: ipv6 vectors become the marker with kind 'ipv6'", () => {
    for (const text of ["2001:db8::1", "::1", "fe80::1"]) {
      const result = redact({ text, terms: NO_TERMS, sourcePrefix: "E" });
      expect(result.text, text).toBe(REDACTION_MARKER);
      expect(result.hits, text).toEqual(["ipv6"]);
    }
  });

  it("A3: standards designations and ISO dates pass through unchanged", () => {
    for (const text of ["IEEE 485-2020", "EN 50272-2", "2026-12-08"]) {
      const result = redact({ text, terms: NO_TERMS, sourcePrefix: "E" });
      expect(result.text, text).toBe(text);
      expect(result.hits, text).toEqual([]);
    }
  });
});

describe("EBATT-921 redactor — A7 full widget body", () => {
  it("A7: the reporter's email and page path do not survive the widget body", () => {
    const email = "reporter.fixture@example.test";
    const pagePath = "/design-studio/fixture-page";
    const body = [
      "| Field | Value |",
      "|-------|-------|",
      "| Type | bug |",
      "| Priority | high |",
      "| Category | interface |",
      `| Page | ${pagePath} |`,
      `| Reporter | ${email} |`,
      "| User Agent | fixture-agent |",
      "",
      "## Description",
      "",
      "The save button vanished after a reload.",
      "",
      "---",
      "*Submitted via in-app feedback widget*",
    ].join("\n");

    const result = redact({ text: body, terms: NO_TERMS, sourcePrefix: "E" });
    expect(result.hits).toContain("email");
    expect(result.hits).toContain("path");
    expect(result.text).not.toContain(email);
    expect(result.text).not.toContain(pagePath);
    expect(result.text).not.toContain("/");
  });
});
