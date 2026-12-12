/**
 * EBATT-710 Sprint 4, SPEC:517-537 cases 1-4 (amendment A1). schema/config.json
 * $defs.interviewCapture is the documented source of truth for the interview routing content;
 * config.ts mirrors it so the Worker never imports the config document (the
 * src/lib/dc-systems/__tests__/match-types.test.ts pattern). The table is PRD §9.1's draft under
 * open owner ruling R-7: case 3 pins it and carries the title amendment A1 requires.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { INTERVIEW_CAPTURE_CONFIG } from "@/lib/interviews/config";
import { INTERVIEW_BANK_GUIDE_IDS } from "@/lib/interviews/content/question-bank";
import { INTERVIEW_CHANNEL_ROLES, INTERVIEW_SECTORS } from "@/lib/interviews/vocab";

interface LeafDef {
  type: string;
  enum?: string[];
  minimum?: number;
  default?: unknown;
}

interface InterviewCaptureDef {
  type: string;
  additionalProperties: boolean;
  properties: {
    sectors: LeafDef & { items: { type: string; enum: string[] }; default: string[] };
    channelRoles: LeafDef & { items: { type: string; enum: string[] }; default: string[] };
    roleOwnGuide: LeafDef & { default: Record<string, string> };
    roleSectorGuides: LeafDef & { default: Record<string, Record<string, string>> };
    maxGuidesPerRespondent: LeafDef & { default: number };
    contentStatus: LeafDef & { enum: string[]; default: string };
  };
}

const CONFIG = JSON.parse(
  readFileSync(join(process.cwd(), "schema/config.json"), "utf-8"),
) as { $defs: { interviewCapture: InterviewCaptureDef } };
const DEF = CONFIG.$defs.interviewCapture;

describe("EBATT-710 Sprint 4 — interview-capture config", () => {
  it("declares $defs.interviewCapture as a closed object with exactly the six properties", () => {
    expect(DEF.type).toBe("object");
    expect(DEF.additionalProperties).toBe(false);
    expect(Object.keys(DEF.properties).sort()).toEqual([
      "channelRoles", "contentStatus", "maxGuidesPerRespondent",
      "roleOwnGuide", "roleSectorGuides", "sectors",
    ]);
  });

  it("mirrors every default exactly", () => {
    expect(DEF.properties.sectors.type).toBe("array");
    expect(DEF.properties.sectors.items.enum).toEqual(INTERVIEW_SECTORS);
    expect(DEF.properties.sectors.default).toEqual(INTERVIEW_SECTORS);
    expect(DEF.properties.channelRoles.type).toBe("array");
    expect(DEF.properties.channelRoles.items.enum).toEqual(INTERVIEW_CHANNEL_ROLES);
    expect(DEF.properties.channelRoles.default).toEqual(INTERVIEW_CHANNEL_ROLES);
    expect(DEF.properties.roleOwnGuide.type).toBe("object");
    expect(DEF.properties.roleOwnGuide.default).toEqual(INTERVIEW_CAPTURE_CONFIG.roleOwnGuide);
    expect(DEF.properties.roleSectorGuides.type).toBe("object");
    expect(DEF.properties.roleSectorGuides.default).toEqual(INTERVIEW_CAPTURE_CONFIG.roleSectorGuides);
    expect(DEF.properties.maxGuidesPerRespondent.type).toBe("integer");
    expect(DEF.properties.maxGuidesPerRespondent.minimum).toBe(1);
    expect(DEF.properties.maxGuidesPerRespondent.default).toBe(INTERVIEW_CAPTURE_CONFIG.maxGuidesPerRespondent);
    expect(DEF.properties.contentStatus.type).toBe("string");
    expect(DEF.properties.contentStatus.enum).toEqual(["draft", "owner_approved"]);
    expect(DEF.properties.contentStatus.default).toBe(INTERVIEW_CAPTURE_CONFIG.contentStatus);
    expect(INTERVIEW_CAPTURE_CONFIG.contentStatus).toBe("draft");
    expect(INTERVIEW_CAPTURE_CONFIG.sectors).toEqual(INTERVIEW_SECTORS);
    expect(INTERVIEW_CAPTURE_CONFIG.channelRoles).toEqual(INTERVIEW_CHANNEL_ROLES);
  });

  it("pins the PRD §9.1 draft table (R-7 open)", () => {
    const table = INTERVIEW_CAPTURE_CONFIG.roleSectorGuides;
    expect(Object.keys(table).sort()).toEqual([...INTERVIEW_CHANNEL_ROLES].sort());
    expect(INTERVIEW_CAPTURE_CONFIG.roleOwnGuide).toEqual({
      oem_publisher: "A1", distributor: "A2", integrator: "A3", installer: "A4",
      bess_oem: "A5", specifier: "A6", buyer: "A7",
    });
    let cells = 0;
    for (const role of INTERVIEW_CHANNEL_ROLES) {
      const row = table[role];
      expect(Object.keys(row).sort(), role).toEqual([...INTERVIEW_SECTORS].sort());
      for (const sector of INTERVIEW_SECTORS) {
        cells += 1;
        const label = `${role}/${sector}`;
        if (role === "oem_publisher") {
          expect(row[sector], label).toBe(sector === "grid_scale_storage" ? "A5" : "A1");
        } else if (role === "integrator") {
          expect(row[sector], label).toBe(
            sector === "solar_hybrid" || sector === "off_grid_rural" ? "A4" : "A3",
          );
        } else {
          expect(row[sector], label).toBe(INTERVIEW_CAPTURE_CONFIG.roleOwnGuide[role]);
        }
      }
    }
    expect(cells).toBe(49);
  });

  it("has every cell and own guide in the bank's guide ids", () => {
    const bankGuides: readonly string[] = INTERVIEW_BANK_GUIDE_IDS;
    for (const guide of Object.values(INTERVIEW_CAPTURE_CONFIG.roleOwnGuide)) {
      expect(bankGuides, guide).toContain(guide);
    }
    for (const row of Object.values(INTERVIEW_CAPTURE_CONFIG.roleSectorGuides)) {
      for (const guide of Object.values(row)) expect(bankGuides, guide).toContain(guide);
    }
  });
});
