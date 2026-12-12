/**
 * EBATT-651 (MT-P1A-S1) Sprint 2 — schema/definitions.json declares the organisation records, and their
 * enums are the code vocabularies in src/lib/orgs/types.ts (ADR-044, ADR-045). EBATT-669 (MT-P1B-S1)
 * Sprint 1 adds OrgInvitation and the fifth Membership source.
 *
 * Reads the file with readFileSync + JSON.parse rather than a JSON import: the file is 29,261 lines / 878
 * $defs, and a TS JSON import would make tsc infer a 29k-line literal type. JSON.parse silently collapses
 * duplicate keys, so case 4 also counts the keys in the raw text.
 *
 * Proves: each def exists once, is a closed object, and its properties/required/enums match the code.
 * Does NOT prove: that the DB matches the schema (migration 0086's test and the spec §9 parity queries do).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CAPABILITIES,
  GRANT_STATUSES,
  INVITATION_STATUSES,
  MEMBERSHIP_ROLES,
  MEMBERSHIP_SOURCES,
  ORG_KINDS,
  ORG_STATUSES,
  PROJECT_ACCESS_LEVELS,
} from "@/lib/orgs/types";

const raw = readFileSync(join(process.cwd(), "schema/definitions.json"), "utf-8");

interface PropDef {
  type?: string | string[];
  enum?: string[];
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

const doc = JSON.parse(raw) as SchemaDoc;
const defs = doc.$defs ?? {};

/** Mirrors the field order of the §4.2 interfaces: the review point tying the TS types to the defs. */
const EXPECTED_KEYS = {
  Organisation: ["id", "slug", "kind", "name", "country", "businessNumber", "status", "personalUserId"],
  Membership: ["userId", "orgId", "role", "projectAccess", "canSeeCost", "source", "createdBy"],
  CapabilityGrant: ["orgId", "capability", "status", "grantedBy", "evidenceDocId"],
  OrgInvitation: ["id", "orgId", "email", "role", "projectAccess", "status", "invitedBy", "acceptedBy", "expiresAt"],
} as const;

const NAMES = Object.keys(EXPECTED_KEYS) as (keyof typeof EXPECTED_KEYS)[];

describe("EBATT-651 / EBATT-669 — schema/definitions.json organisation records", () => {
  it("should declare each org record once in $defs, as a closed object", () => {
    for (const name of NAMES) {
      expect(defs[name], `${name} is missing from $defs`).toBeDefined();
      expect(defs[name].type).toBe("object");
      expect(defs[name].additionalProperties).toBe(false);
    }
  });

  it("should list exactly the interface fields in properties and required, in interface order", () => {
    for (const name of NAMES) {
      expect(Object.keys(defs[name].properties ?? {})).toEqual([...EXPECTED_KEYS[name]]);
      expect(defs[name].required).toEqual([...EXPECTED_KEYS[name]]);
    }
  });

  it("should pin every enum to the code vocabulary", () => {
    expect(defs.Organisation.properties?.kind.enum).toEqual([...ORG_KINDS]);
    expect(defs.Organisation.properties?.status.enum).toEqual([...ORG_STATUSES]);
    expect(defs.Membership.properties?.role.enum).toEqual([...MEMBERSHIP_ROLES]);
    expect(defs.Membership.properties?.projectAccess.enum).toEqual([...PROJECT_ACCESS_LEVELS]);
    expect(defs.Membership.properties?.source.enum).toEqual([...MEMBERSHIP_SOURCES]);
    expect(defs.CapabilityGrant.properties?.capability.enum).toEqual([...CAPABILITIES]);
    expect(defs.CapabilityGrant.properties?.status.enum).toEqual([...GRANT_STATUSES]);
    expect(defs.OrgInvitation.properties?.role.enum).toEqual([...MEMBERSHIP_ROLES]);
    expect(defs.OrgInvitation.properties?.projectAccess.enum).toEqual([...PROJECT_ACCESS_LEVELS]);
    expect(defs.OrgInvitation.properties?.status.enum).toEqual([...INVITATION_STATUSES]);
  });

  it("should still parse as JSON and declare each name exactly once in the raw file", () => {
    expect(doc.$defs).toBeTypeOf("object");
    for (const name of NAMES) {
      const keyLines = raw.split("\n").filter((line) => line === `    "${name}": {`);
      expect(keyLines, `"${name}" must appear exactly once as a $defs key`).toHaveLength(1);
    }
  });
});
