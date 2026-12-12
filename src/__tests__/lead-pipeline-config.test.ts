import { describe, it, expect } from "vitest";
import { PLATFORM_CONFIG } from "@/lib/lead-pipeline/platformConfig";

describe("PLATFORM_CONFIG — Listmonk IDs", () => {
  it("should have all list IDs as non-zero positive integers", () => {
    const lists = PLATFORM_CONFIG.listmonk.lists;
    for (const [name, id] of Object.entries(lists)) {
      expect(id, `list ${name} should be > 0`).toBeGreaterThan(0);
      expect(Number.isInteger(id), `list ${name} should be integer`).toBe(true);
    }
  });

  it("should have all template IDs as non-zero positive integers", () => {
    const templates = PLATFORM_CONFIG.listmonk.templates;
    for (const [name, id] of Object.entries(templates)) {
      expect(id, `template ${name} should be > 0`).toBeGreaterThan(0);
      expect(Number.isInteger(id), `template ${name} should be integer`).toBe(
        true,
      );
    }
  });

  it("getCalculatorLeadLists should return transactional, leadsNew, interestCalculators", () => {
    const ids = PLATFORM_CONFIG.getCalculatorLeadLists();
    expect(ids).toHaveLength(3);
    expect(ids).toContain(PLATFORM_CONFIG.listmonk.lists.transactional);
    expect(ids).toContain(PLATFORM_CONFIG.listmonk.lists.leadsNew);
    expect(ids).toContain(PLATFORM_CONFIG.listmonk.lists.interestCalculators);
  });

  it("getContactFormLists should return transactional, interestGeneral", () => {
    const ids = PLATFORM_CONFIG.getContactFormLists();
    expect(ids).toHaveLength(2);
    expect(ids).toContain(PLATFORM_CONFIG.listmonk.lists.transactional);
    expect(ids).toContain(PLATFORM_CONFIG.listmonk.lists.interestGeneral);
  });

  it("getWhitelabelLists should return transactional, interestWhitelabel, leadsMQL", () => {
    const ids = PLATFORM_CONFIG.getWhitelabelLists();
    expect(ids).toHaveLength(3);
    expect(ids).toContain(PLATFORM_CONFIG.listmonk.lists.transactional);
    expect(ids).toContain(PLATFORM_CONFIG.listmonk.lists.interestWhitelabel);
    expect(ids).toContain(PLATFORM_CONFIG.listmonk.lists.leadsMQL);
  });
});
