/**
 * EBATT-659 (MT-P1A-S2) Sprint 2 — schema/definitions.json declares the RFQ invitation
 * records and routing mode, and their enums are the code vocabularies in
 * src/lib/quotes/routing.ts.
 *
 * Reads the file with readFileSync + JSON.parse rather than a JSON import: the file is 29k
 * lines / 878+ $defs, and a TS JSON import would make tsc infer a huge literal type. JSON.parse
 * silently collapses duplicate keys, so the name-once case also counts the keys in the raw text.
 *
 * Proves: each def exists once, the enums equal the code vocabularies, RfqInvitation is a closed
 * object in interface order, and QuoteRequest carries the two nullable attribution fields.
 * Does NOT prove: that the DB matches the schema (migration 0087's test does).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  INVITATION_REASONS,
  INVITATION_ROLES,
  INVITATION_STATUSES,
  RFQ_ROUTING_MODES,
} from "@/lib/quotes/routing";

const raw = readFileSync(join(process.cwd(), "schema/definitions.json"), "utf-8");

interface PropDef {
  type?: string | string[];
  enum?: string[];
  $ref?: string;
  properties?: Record<string, PropDef>;
}
interface ObjectDef {
  type?: string;
  enum?: string[];
  properties?: Record<string, PropDef>;
  required?: string[];
  additionalProperties?: unknown;
}
interface SchemaDoc {
  $defs?: Record<string, ObjectDef>;
}

const doc = JSON.parse(raw) as SchemaDoc;
const defs = doc.$defs ?? {};

/** Mirrors the field order of the §4.1 interface: the review point tying TS to the schema. */
const RFQ_INVITATION_KEYS = [
  "id",
  "rfqId",
  "inviteeOrgId",
  "role",
  "reason",
  "status",
  "slaDeadline",
] as const;

const NAMES = [
  "InvitationRole",
  "InvitationReason",
  "InvitationStatus",
  "RfqRoutingMode",
  "RfqInvitation",
] as const;

describe("EBATT-659 — schema/definitions.json RFQ invitation records", () => {
  it("should declare each new def exactly once in the raw file", () => {
    for (const name of NAMES) {
      const keyLines = raw.split("\n").filter((line) => line === `    "${name}": {`);
      expect(keyLines, `"${name}" must appear exactly once as a $defs key`).toHaveLength(1);
      expect(defs[name], `${name} is missing from $defs`).toBeDefined();
    }
  });

  it("should pin every enum to the code vocabulary", () => {
    expect(defs.InvitationRole.type).toBe("string");
    expect(defs.InvitationRole.enum).toEqual([...INVITATION_ROLES]);
    expect(defs.InvitationReason.type).toBe("string");
    expect(defs.InvitationReason.enum).toEqual([...INVITATION_REASONS]);
    expect(defs.InvitationStatus.type).toBe("string");
    expect(defs.InvitationStatus.enum).toEqual([...INVITATION_STATUSES]);
    expect(defs.RfqRoutingMode.type).toBe("string");
    expect(defs.RfqRoutingMode.enum).toEqual([...RFQ_ROUTING_MODES]);
  });

  it("should declare RfqInvitation as a closed object in interface order", () => {
    const def = defs.RfqInvitation;
    expect(def.type).toBe("object");
    expect(def.additionalProperties).toBe(false);
    expect(Object.keys(def.properties ?? {})).toEqual([...RFQ_INVITATION_KEYS]);
    expect(def.required).toEqual([...RFQ_INVITATION_KEYS]);
    expect(def.properties?.role.$ref).toBe("#/$defs/InvitationRole");
    expect(def.properties?.reason.$ref).toBe("#/$defs/InvitationReason");
    expect(def.properties?.status.$ref).toBe("#/$defs/InvitationStatus");
    expect(def.properties?.slaDeadline.type).toEqual(["integer", "null"]);
  });

  it("should add nullable QuoteRequest.orgId and .siteId without requiring them", () => {
    const quoteRequest = defs.QuoteRequest;
    expect(quoteRequest.properties?.orgId).toEqual({ type: ["string", "null"] });
    expect(quoteRequest.properties?.siteId).toEqual({ type: ["string", "null"] });
    expect(quoteRequest.required).not.toContain("orgId");
    expect(quoteRequest.required).not.toContain("siteId");
    expect(quoteRequest.additionalProperties).toBe(false);
  });

  it("should add nullable integer QuoteRequest.standardSystemId and .standardSystemVersion without requiring them (EBATT-679)", () => {
    const quoteRequest = defs.QuoteRequest;
    expect(quoteRequest.properties?.standardSystemId).toEqual({ type: ["integer", "null"] });
    expect(quoteRequest.properties?.standardSystemVersion).toEqual({ type: ["integer", "null"] });
    expect(quoteRequest.required).not.toContain("standardSystemId");
    expect(quoteRequest.required).not.toContain("standardSystemVersion");
  });

  it("should add nullable QuoteRequest.buyerName and .buyerCompany without requiring them (EBATT-866)", () => {
    const quoteRequest = defs.QuoteRequest;
    expect(quoteRequest.properties?.buyerName).toEqual({ type: ["string", "null"] });
    expect(quoteRequest.properties?.buyerCompany).toEqual({ type: ["string", "null"] });
    expect(quoteRequest.required).not.toContain("buyerName");
    expect(quoteRequest.required).not.toContain("buyerCompany");
    expect(quoteRequest.additionalProperties).toBe(false);
  });
});
