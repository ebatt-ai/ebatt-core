/**
 * EBATT-921 Sprint 1 — schema/definitions.json declares the three public-issue $defs, their enums
 * equal the code vocabularies in src/lib/public-issues/types.ts, and generated/types.ts only
 * re-exports the types (#646 owner-module pattern).
 *
 * Reads the file with readFileSync + JSON.parse for the same reason the EBATT-664 parity test does:
 * a TS JSON import would make tsc infer a 30k-line literal type. JSON.parse silently collapses
 * duplicate keys, so the name-once case counts the key lines in the raw text instead.
 *
 * Proves: each def exists once, is a closed object with properties in interface order and
 * required equal to them, the vocabulary enums match code, and generated/types.ts re-exports all
 * nine names while declaring none of the three interfaces.
 * Does NOT prove: the database shape (the public-issues migration test does).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  PUBLIC_ISSUE_KINDS,
  PUBLIC_ISSUE_ORIGINS,
  PUBLIC_ISSUE_OVERRIDES,
  PUBLIC_ISSUE_STATES,
  PUBLIC_ISSUE_VISIBILITIES,
  REDACTION_TERM_KINDS,
} from "@/lib/public-issues/types";

interface PropDef {
  type?: string | string[];
  enum?: unknown[];
}
interface ObjectDef {
  type?: string;
  properties?: Record<string, PropDef>;
  required?: string[];
  additionalProperties?: unknown;
}
interface SchemaDoc {
  $defs?: Record<string, ObjectDef>;
}

const raw = readFileSync(join(process.cwd(), "schema/definitions.json"), "utf-8");
const generatedTypesSource = readFileSync(join(process.cwd(), "generated/types.ts"), "utf-8");

const doc = JSON.parse(raw) as SchemaDoc;
const defs = doc.$defs ?? {};

/** Mirrors the field order of the SPEC §4.2 interfaces: the review point tying TS to the schema. */
const ISSUE_KEYS = [
  "ref", "source", "issue_number", "kind", "origin", "area", "title_public", "detail_public",
  "detail_shown", "state", "visibility", "operator_override", "opened_at", "closed_at",
  "synced_at", "content_hash",
];
const SOURCE_KEYS = [
  "source", "owner", "repo", "prefix", "notice_live_at", "backlog_released", "last_synced_at",
];
const TERM_KEYS = ["term", "kind"];

const RE_EXPORTED = [
  "PublicIssueKind", "PublicIssueOrigin", "PublicIssueState", "PublicIssueVisibility",
  "PublicIssueOverride", "RedactionTermKind", "PublicIssue", "PublicIssueSource", "RedactionTerm",
];

describe("EBATT-921 — schema $defs declare the public-issue rows", () => {
  it("8: each def is declared once in the raw text and exists in $defs", () => {
    for (const name of ["PublicIssue", "PublicIssueSource", "RedactionTerm"]) {
      const keyLines = raw.match(new RegExp(`"${name}":`, "g")) ?? [];
      expect(keyLines, `${name} key appears ${keyLines.length} times`).toHaveLength(1);
      expect(defs[name], `${name} missing from $defs`).toBeDefined();
    }
  });

  it("9: properties and required match the interface key lists in order", () => {
    const cases: Array<[string, string[]]> = [
      ["PublicIssue", ISSUE_KEYS],
      ["PublicIssueSource", SOURCE_KEYS],
      ["RedactionTerm", TERM_KEYS],
    ];
    for (const [name, keys] of cases) {
      const def = defs[name];
      expect(Object.keys(def.properties ?? {}), `${name}.properties`).toEqual(keys);
      expect(def.required, `${name}.required`).toEqual(keys);
      expect(def.additionalProperties, `${name} must be closed`).toBe(false);
    }
  });

  it("10: the vocabulary enums equal the code vocabularies", () => {
    const issue = defs.PublicIssue.properties ?? {};
    expect(issue.kind?.enum).toEqual([...PUBLIC_ISSUE_KINDS]);
    expect(issue.origin?.enum).toEqual([...PUBLIC_ISSUE_ORIGINS]);
    expect(issue.state?.enum).toEqual([...PUBLIC_ISSUE_STATES]);
    expect(issue.visibility?.enum).toEqual([...PUBLIC_ISSUE_VISIBILITIES]);
    expect(issue.operator_override?.enum).toEqual([...PUBLIC_ISSUE_OVERRIDES, null]);
    expect(defs.RedactionTerm.properties?.kind.enum).toEqual([...REDACTION_TERM_KINDS]);
  });

  it("11: detail_shown and backlog_released are integer enums [0, 1]", () => {
    expect(defs.PublicIssue.properties?.detail_shown).toEqual({ type: "integer", enum: [0, 1] });
    expect(defs.PublicIssueSource.properties?.backlog_released).toEqual({
      type: "integer",
      enum: [0, 1],
    });
  });
});

describe("EBATT-921 — generated/types.ts re-exports the owner module", () => {
  it("12: re-exports all nine names and declares none of the three interfaces", () => {
    const block = /export type \{([^}]*)\} from "@\/lib\/public-issues\/types";/.exec(
      generatedTypesSource,
    );
    expect(block, "generated/types.ts must re-export from @/lib/public-issues/types").not.toBeNull();
    const reExported = (block?.[1] ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);
    for (const name of RE_EXPORTED) {
      expect(reExported, `${name} must be re-exported`).toContain(name);
    }

    const declaredNames = [...generatedTypesSource.matchAll(/^export (?:interface|type) (\w+)/gm)].map(
      (match) => match[1],
    );
    for (const name of ["PublicIssue", "PublicIssueSource", "RedactionTerm"]) {
      expect(declaredNames, `${name} must not be declared in generated/types.ts (#646)`).not.toContain(
        name,
      );
    }
  });
});
