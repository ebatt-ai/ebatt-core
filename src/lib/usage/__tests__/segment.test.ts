/**
 * EBATT-883 Sprint 1: the segment rule. Every branch of classifySegment and the
 * precedence order the spec pins: operator identity over a test address, a test
 * address over a tenant-partner organisation. Cases 8 and 9 cover the two
 * ambiguous readings without naming a real company.
 */
import { describe, it, expect } from "vitest";

import { classifySegment, type SegmentFacts } from "@/lib/usage/segment";

function facts(overrides: Partial<SegmentFacts>): SegmentFacts {
  return {
    email: null,
    isOperatorOrgMember: false,
    ownsNonDefaultTenant: false,
    ...overrides,
  };
}

describe("classifySegment", () => {
  it("labels an operator organisation member internal even with no email", () => {
    expect(
      classifySegment(facts({ email: null, isOperatorOrgMember: true, ownsNonDefaultTenant: false })),
    ).toBe("internal");
  });

  it("labels ebatt.ai and its subdomains internal", () => {
    expect(classifySegment(facts({ email: "ops@ebatt.ai" }))).toBe("internal");
    expect(classifySegment(facts({ email: "ops@mail.ebatt.ai" }))).toBe("internal");
  });

  it("labels the operator's Ethospower domains internal", () => {
    expect(classifySegment(facts({ email: "ops@ethospower.org" }))).toBe("internal");
    expect(classifySegment(facts({ email: "ops@ethospower.ai" }))).toBe("internal");
  });

  it("labels .invalid, .test and .example endings as test", () => {
    expect(classifySegment(facts({ email: "a@x.invalid" }))).toBe("test");
    expect(classifySegment(facts({ email: "a@x.test" }))).toBe("test");
    expect(classifySegment(facts({ email: "a@x.example" }))).toBe("test");
  });

  it("labels the test-account domains and their subdomains as test", () => {
    for (const email of [
      "a@example.com",
      "a@sub.example.org",
      "a@example.net",
      "a@test.com",
      "a@sub.test.com",
      "a@mailinator.com",
    ]) {
      expect(classifySegment(facts({ email }))).toBe("test");
    }
  });

  it("labels a member of an organisation that owns a non-default tenant tenant_partner", () => {
    expect(classifySegment(facts({ email: "buyer@acme-energy.com", ownsNonDefaultTenant: true }))).toBe(
      "tenant_partner",
    );
  });

  it("labels everything else external", () => {
    expect(classifySegment(facts({ email: "buyer@acme-energy.com" }))).toBe("external");
    expect(classifySegment(facts({ email: null }))).toBe("external");
  });

  it("keeps a .invalid address internal when the person is an operator member", () => {
    expect(classifySegment(facts({ email: "ops@x.invalid", isOperatorOrgMember: true }))).toBe(
      "internal",
    );
  });

  it("keeps an injected operator domain ending .invalid internal over the test-TLD branch", () => {
    expect(
      classifySegment(facts({ email: "ops@ebatt.invalid", operatorEmailDomains: ["ebatt.invalid"] })),
    ).toBe("internal");
  });

  it("labels a tenant partner's test address as test, not tenant_partner", () => {
    expect(classifySegment(facts({ email: "buyer@partner.invalid", ownsNonDefaultTenant: true }))).toBe(
      "test",
    );
  });

  it("reads the injected operator domain list instead of the default", () => {
    expect(
      classifySegment(facts({ email: "ops@ebatt.ai", operatorEmailDomains: ["operator.example"] })),
    ).toBe("external");
  });

  it("treats an address without a usable domain as external", () => {
    expect(classifySegment(facts({ email: "not-an-email" }))).toBe("external");
    expect(classifySegment(facts({ email: "trailing@" }))).toBe("external");
  });

  it("normalises the domain case before matching", () => {
    expect(classifySegment(facts({ email: "OPS@EBATT.AI" }))).toBe("internal");
    expect(classifySegment(facts({ email: "a@SUB.EXAMPLE.ORG" }))).toBe("test");
  });
});
