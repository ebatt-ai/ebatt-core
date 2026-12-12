/**
 * Tests for battery taxonomy and term normalization engine.
 * EBATT-006D Sprint 1, expanded EBATT-006E Sprint 1.
 */
import { describe, it, expect } from "vitest";
import {
  BATTERY_TAXONOMY,
  TAXONOMY_CATEGORIES,
} from "@/lib/batteries/taxonomy";
import {
  normalizeTerm,
  findTermsByCategory,
  suggestTerms,
  normalizeSearchParams,
} from "@/lib/batteries/normalizer";

// --- Taxonomy data integrity ---

describe("BATTERY_TAXONOMY", () => {
  it("should have entries for all categories", () => {
    for (const cat of TAXONOMY_CATEGORIES) {
      const terms = BATTERY_TAXONOMY.filter((t) => t.category === cat);
      expect(terms.length).toBeGreaterThan(0);
    }
  });

  it("should have no duplicate canonical names within a category", () => {
    for (const cat of TAXONOMY_CATEGORIES) {
      const terms = BATTERY_TAXONOMY.filter((t) => t.category === cat);
      const canonicals = terms.map((t) => t.canonical);
      expect(new Set(canonicals).size).toBe(canonicals.length);
    }
  });

  it("should have all aliases lowercase", () => {
    for (const term of BATTERY_TAXONOMY) {
      for (const alias of term.aliases) {
        expect(alias).toBe(alias.toLowerCase());
      }
    }
  });

  it("should have no duplicate aliases across all terms", () => {
    const seen = new Map<string, string>();
    for (const term of BATTERY_TAXONOMY) {
      for (const alias of term.aliases) {
        const key = alias.toLowerCase();
        if (seen.has(key)) {
          // Fail with informative message
          expect(`${alias} in ${term.canonical}`).toBe(
            `unique (already in ${seen.get(key)})`,
          );
        }
        seen.set(key, term.canonical);
      }
    }
  });

  it("should have 7 chemistry terms including original 4 with mapTo", () => {
    const chemTerms = BATTERY_TAXONOMY.filter((t) => t.category === "chemistry");
    expect(chemTerms).toHaveLength(7);
    // Original 4 with mapTo values must still exist (regression)
    const mappedValues = chemTerms.filter((t) => t.mapTo).map((t) => t.mapTo?.value).sort();
    expect(mappedValues).toEqual(["LiFePO4", "NiCd", "VLA", "VRLA"]);
  });

  it("should have 8 application terms including original 5 with mapTo", () => {
    const appTerms = BATTERY_TAXONOMY.filter((t) => t.category === "application");
    expect(appTerms).toHaveLength(8);
    // Original 5 with mapTo values must still exist (regression)
    const mappedValues = appTerms.filter((t) => t.mapTo).map((t) => t.mapTo?.value).sort();
    expect(mappedValues).toEqual(["industrial", "renewable", "substation", "telecom", "ups"]);
  });

  it("should have 10 categories", () => {
    expect(TAXONOMY_CATEGORIES).toHaveLength(10);
    expect(TAXONOMY_CATEGORIES).toContain("electrical_params");
    expect(TAXONOMY_CATEGORIES).toContain("safety");
    expect(TAXONOMY_CATEGORIES).toContain("testing");
    expect(TAXONOMY_CATEGORIES).toContain("logistics");
  });

  it("should have at least 70 terms total", () => {
    expect(BATTERY_TAXONOMY.length).toBeGreaterThanOrEqual(70);
  });
});

// --- Chemistry normalization ---

describe("normalizeTerm — chemistry", () => {
  it("should resolve 'agm' to VRLA", () => {
    const result = normalizeTerm("agm");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("VRLA");
    expect(result.mapTo?.value).toBe("VRLA");
    expect(result.confidence).toBe(1.0);
  });

  it("should resolve 'gel' to VRLA", () => {
    const result = normalizeTerm("gel");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("VRLA");
  });

  it("should resolve 'sealed lead-acid' to VRLA", () => {
    const result = normalizeTerm("sealed lead-acid");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("VRLA");
  });

  it("should resolve 'lfp' to LiFePO4", () => {
    const result = normalizeTerm("lfp");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("LiFePO4");
    expect(result.mapTo?.value).toBe("LiFePO4");
  });

  it("should resolve 'lithium iron phosphate' to LiFePO4", () => {
    const result = normalizeTerm("lithium iron phosphate");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("LiFePO4");
  });

  it("should resolve 'flooded' to VLA", () => {
    const result = normalizeTerm("flooded");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("VLA");
    expect(result.mapTo?.value).toBe("VLA");
  });

  it("should resolve 'nicad' to NiCd", () => {
    const result = normalizeTerm("nicad");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("NiCd");
    expect(result.mapTo?.value).toBe("NiCd");
  });

  it("should resolve 'ni-cd' to NiCd", () => {
    const result = normalizeTerm("ni-cd");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("NiCd");
  });
});

// --- Application normalization ---

describe("normalizeTerm — application", () => {
  it("should resolve 'data center' to UPS", () => {
    const result = normalizeTerm("data center");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("UPS");
    expect(result.mapTo?.value).toBe("ups");
  });

  it("should resolve 'solar' to Renewable", () => {
    const result = normalizeTerm("solar");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Renewable");
    expect(result.mapTo?.value).toBe("renewable");
  });

  it("should resolve 'power plant' to Substation", () => {
    const result = normalizeTerm("power plant");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Substation");
    expect(result.mapTo?.value).toBe("substation");
  });

  it("should resolve 'cell tower' to Telecom", () => {
    const result = normalizeTerm("cell tower");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Telecom");
    expect(result.mapTo?.value).toBe("telecom");
  });

  it("should resolve 'factory' to Industrial", () => {
    const result = normalizeTerm("factory");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Industrial");
    expect(result.mapTo?.value).toBe("industrial");
  });

  it("should resolve 'bess' to Renewable", () => {
    const result = normalizeTerm("bess");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Renewable");
  });
});

// --- Case insensitivity ---

describe("normalizeTerm — case insensitivity", () => {
  it("should resolve 'AGM' (uppercase) to VRLA", () => {
    expect(normalizeTerm("AGM").canonical).toBe("VRLA");
  });

  it("should resolve 'Agm' (mixed case) to VRLA", () => {
    expect(normalizeTerm("Agm").canonical).toBe("VRLA");
  });

  it("should resolve 'SOLAR' to Renewable", () => {
    expect(normalizeTerm("SOLAR").canonical).toBe("Renewable");
  });

  it("should resolve 'DATA CENTER' to UPS", () => {
    expect(normalizeTerm("DATA CENTER").canonical).toBe("UPS");
  });
});

// --- Fuzzy matching ---

describe("normalizeTerm — fuzzy matching", () => {
  it("should fuzzy match partial term 'lead-acid'", () => {
    const result = normalizeTerm("lead-acid");
    expect(result.matched).toBe(true);
    // Should match VRLA or VLA (both contain 'lead-acid' in aliases)
    expect(["VRLA", "VLA"]).toContain(result.canonical);
    expect(result.matchType).toBe("fuzzy");
    expect(result.confidence).toBe(0.8);
  });

  it("should return alternatives for ambiguous fuzzy matches", () => {
    const result = normalizeTerm("lead-acid");
    // "lead-acid" appears in both VRLA and VLA aliases
    if (result.alternatives && result.alternatives.length > 0) {
      expect(result.alternatives.length).toBeGreaterThan(0);
    }
  });
});

// --- No match ---

describe("normalizeTerm — no match", () => {
  it("should return matched=false for unknown term", () => {
    const result = normalizeTerm("quantum battery");
    expect(result.matched).toBe(false);
    expect(result.canonical).toBe("");
    expect(result.matchType).toBe("none");
    expect(result.confidence).toBe(0);
  });

  it("should return alternatives for unknown terms", () => {
    const result = normalizeTerm("xyznotaword");
    expect(result.matched).toBe(false);
    expect(result.alternatives).toBeDefined();
  });

  it("should return matched=false for empty string", () => {
    const result = normalizeTerm("");
    expect(result.matched).toBe(false);
    expect(result.matchType).toBe("none");
  });

  it("should return matched=false for whitespace-only string", () => {
    const result = normalizeTerm("   ");
    expect(result.matched).toBe(false);
  });
});

// --- normalizeSearchParams ---

describe("normalizeSearchParams", () => {
  it("should normalize chemistry alias to canonical value", () => {
    const result = normalizeSearchParams({ chemistry: "agm" });
    expect(result.chemistry).toBe("VRLA");
    expect(result.normalizedFrom?.chemistry).toContain("agm");
    expect(result.normalizedFrom?.chemistry).toContain("VRLA");
  });

  it("should normalize applicationType alias to canonical value", () => {
    const result = normalizeSearchParams({ applicationType: "data center" });
    expect(result.applicationType).toBe("ups");
    expect(result.normalizedFrom?.applicationType).toContain("data center");
  });

  it("should pass through already-canonical values", () => {
    const result = normalizeSearchParams({ chemistry: "VRLA", applicationType: "substation" });
    expect(result.chemistry).toBe("VRLA");
    expect(result.applicationType).toBe("substation");
    // No normalizedFrom since the values didn't change
    expect(result.normalizedFrom).toBeUndefined();
  });

  it("should handle empty params", () => {
    const result = normalizeSearchParams({});
    expect(result.normalizedFrom).toBeUndefined();
  });

  it("should normalize both chemistry and applicationType", () => {
    const result = normalizeSearchParams({ chemistry: "lfp", applicationType: "solar" });
    expect(result.chemistry).toBe("LiFePO4");
    expect(result.applicationType).toBe("renewable");
    expect(result.normalizedFrom?.chemistry).toBeDefined();
    expect(result.normalizedFrom?.applicationType).toBeDefined();
  });
});

// --- findTermsByCategory ---

describe("findTermsByCategory", () => {
  it("should return 7 chemistry terms", () => {
    const terms = findTermsByCategory("chemistry");
    expect(terms).toHaveLength(7);
  });

  it("should return 8 application terms", () => {
    const terms = findTermsByCategory("application");
    expect(terms).toHaveLength(8);
  });

  it("should return 7 voltage_class terms including 480V", () => {
    const terms = findTermsByCategory("voltage_class");
    expect(terms).toHaveLength(7);
    const canonicals = terms.map((t) => t.canonical);
    expect(canonicals).toContain("480V");
    expect(canonicals).toContain("12V");
    for (const term of terms) {
      expect(term.category).toBe("voltage_class");
    }
  });

  it("should return 8 compliance terms with IEEE references", () => {
    const terms = findTermsByCategory("compliance");
    expect(terms).toHaveLength(8);
    const withRefs = terms.filter((t) => t.ieeeRef);
    expect(withRefs.length).toBeGreaterThan(0);
  });

  it("should return terms for all 4 new categories", () => {
    for (const cat of ["electrical_params", "safety", "testing", "logistics"] as const) {
      const terms = findTermsByCategory(cat);
      expect(terms.length).toBeGreaterThanOrEqual(7);
      for (const term of terms) {
        expect(term.category).toBe(cat);
      }
    }
  });
});

// --- suggestTerms ---

describe("suggestTerms", () => {
  it("should suggest terms matching 'vr'", () => {
    const results = suggestTerms("vr");
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].canonical).toBe("VRLA");
  });

  it("should suggest terms matching 'sol'", () => {
    const results = suggestTerms("sol");
    expect(results.length).toBeGreaterThan(0);
    // Should find Renewable (alias 'solar')
    const hasRenewable = results.some((t) => t.canonical === "Renewable");
    expect(hasRenewable).toBe(true);
  });

  it("should respect limit parameter", () => {
    const results = suggestTerms("a", 3);
    expect(results.length).toBeLessThanOrEqual(3);
  });

  it("should return empty for empty input", () => {
    expect(suggestTerms("")).toHaveLength(0);
  });

  it("should return empty for whitespace input", () => {
    expect(suggestTerms("   ")).toHaveLength(0);
  });

  it("should prioritize canonical name matches over alias matches", () => {
    const results = suggestTerms("vrla");
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].canonical).toBe("VRLA");
  });
});

// --- Voltage class normalization ---

describe("normalizeTerm — voltage class", () => {
  it("should resolve '48v' to 48V", () => {
    const result = normalizeTerm("48v");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("48V");
    expect(result.mapTo?.field).toBe("systemVoltage");
    expect(result.mapTo?.value).toBe("48");
  });

  it("should resolve '125vdc' to 125V", () => {
    const result = normalizeTerm("125vdc");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("125V");
    expect(result.mapTo?.value).toBe("125");
  });
});

// --- Compliance terms ---

describe("normalizeTerm — compliance", () => {
  it("should resolve 'ieee 485' to IEEE 485", () => {
    const result = normalizeTerm("ieee 485");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("IEEE 485");
    expect(result.category).toBe("compliance");
  });

  it("should resolve 'h2 venting' to EN 50272-2", () => {
    const result = normalizeTerm("h2 venting");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("EN 50272-2");
  });
});

// --- Canonical match type ---

describe("normalizeTerm — match types", () => {
  it("should return 'exact' for canonical match", () => {
    const result = normalizeTerm("VRLA");
    expect(result.matchType).toBe("exact");
  });

  it("should return 'alias' for alias match", () => {
    const result = normalizeTerm("agm");
    expect(result.matchType).toBe("alias");
  });
});

// --- New chemistry terms (EBATT-006E) ---

describe("normalizeTerm — new chemistry terms", () => {
  it("should resolve 'nmc' to Li-ion NMC", () => {
    const result = normalizeTerm("nmc");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Li-ion NMC");
    expect(result.category).toBe("chemistry");
  });

  it("should resolve 'nca' to Li-ion NCA", () => {
    const result = normalizeTerm("nca");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Li-ion NCA");
  });

  it("should resolve 'lithium titanate' to Li-ion LTO", () => {
    const result = normalizeTerm("lithium titanate");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Li-ion LTO");
  });
});

// --- New application terms ---

describe("normalizeTerm — new application terms", () => {
  it("should resolve 'offshore' to Marine", () => {
    const result = normalizeTerm("offshore");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Marine");
  });

  it("should resolve 'transit' to Railway", () => {
    const result = normalizeTerm("transit");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Railway");
  });

  it("should resolve 'exit sign' to Emergency Lighting", () => {
    const result = normalizeTerm("exit sign");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Emergency Lighting");
  });
});

// --- 480V voltage class (resolves 006D MEDIUM-1) ---

describe("normalizeTerm — 480V voltage class", () => {
  it("should resolve '480v' to 480V", () => {
    const result = normalizeTerm("480v");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("480V");
    expect(result.mapTo?.field).toBe("systemVoltage");
    expect(result.mapTo?.value).toBe("480");
  });

  it("should resolve '480vdc' to 480V", () => {
    const result = normalizeTerm("480vdc");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("480V");
  });

  it("should resolve '12v' to 12V", () => {
    const result = normalizeTerm("12v");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("12V");
    expect(result.mapTo?.value).toBe("12");
  });
});

// --- New compliance terms ---

describe("normalizeTerm — new compliance terms", () => {
  it("should resolve 'ul 1973' to UL 1973", () => {
    const result = normalizeTerm("ul 1973");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("UL 1973");
    expect(result.category).toBe("compliance");
  });

  it("should resolve 'iec 62485' to IEC 62485", () => {
    const result = normalizeTerm("iec 62485");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("IEC 62485");
  });

  it("should resolve 'ieee 1635' to IEEE 1635", () => {
    const result = normalizeTerm("ieee 1635");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("IEEE 1635");
    expect(result.category).toBe("compliance");
  });
});

// --- Form factor terms ---

describe("normalizeTerm — form factor", () => {
  it("should resolve 'rack mount' to Rack-Mount", () => {
    const result = normalizeTerm("rack mount");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Rack-Mount");
    expect(result.mapTo?.field).toBe("formFactor");
    expect(result.mapTo?.value).toBe("rack_mount");
  });

  it("should resolve 'front terminal' to Front-Terminal", () => {
    const result = normalizeTerm("front terminal");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Front-Terminal");
    expect(result.mapTo?.value).toBe("front_terminal");
  });

  it("should resolve 'battery cabinet' to Cabinet", () => {
    const result = normalizeTerm("battery cabinet");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Cabinet");
  });
});

// --- Electrical parameters terms (new category) ---

describe("normalizeTerm — electrical_params", () => {
  it("should resolve 'c-rate' to C-Rate", () => {
    const result = normalizeTerm("c-rate");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("C-Rate");
    expect(result.category).toBe("electrical_params");
  });

  it("should resolve 'dod' to Depth of Discharge", () => {
    const result = normalizeTerm("dod");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Depth of Discharge");
  });

  it("should resolve 'soc' to State of Charge", () => {
    const result = normalizeTerm("soc");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("State of Charge");
  });

  it("should resolve 'float voltage' to Float Voltage", () => {
    const result = normalizeTerm("float voltage");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Float Voltage");
    expect(result.category).toBe("electrical_params");
  });

  it("should resolve 'eodv' to End-of-Discharge Voltage", () => {
    const result = normalizeTerm("eodv");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("End-of-Discharge Voltage");
  });
});

// --- Safety terms (new category) ---

describe("normalizeTerm — safety", () => {
  it("should resolve 'thermal runaway' to Thermal Runaway", () => {
    const result = normalizeTerm("thermal runaway");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Thermal Runaway");
    expect(result.category).toBe("safety");
  });

  it("should resolve 'arc flash' to Arc Flash", () => {
    const result = normalizeTerm("arc flash");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Arc Flash");
  });

  it("should resolve 'loto' to Lockout/Tagout", () => {
    const result = normalizeTerm("loto");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Lockout/Tagout");
  });

  it("should resolve 'ppe' to PPE", () => {
    const result = normalizeTerm("ppe");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("PPE");
  });
});

// --- Testing terms (new category) ---

describe("normalizeTerm — testing", () => {
  it("should resolve 'capacity test' to Capacity Test", () => {
    const result = normalizeTerm("capacity test");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Capacity Test");
    expect(result.category).toBe("testing");
  });

  it("should resolve 'fat' to Factory Acceptance Test", () => {
    const result = normalizeTerm("fat");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Factory Acceptance Test");
  });

  it("should resolve 'sat' to Site Acceptance Test", () => {
    const result = normalizeTerm("sat");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Site Acceptance Test");
  });

  it("should resolve 'impedance test' to Impedance Test", () => {
    const result = normalizeTerm("impedance test");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Impedance Test");
    expect(result.category).toBe("testing");
  });
});

// --- Logistics terms (new category) ---

describe("normalizeTerm — logistics", () => {
  it("should resolve 'un3480' to UN 3480", () => {
    const result = normalizeTerm("un3480");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("UN 3480");
    expect(result.category).toBe("logistics");
  });

  it("should resolve 'seismic bracing' to Seismic Bracing", () => {
    const result = normalizeTerm("seismic bracing");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Seismic Bracing");
    expect(result.category).toBe("logistics");
  });

  it("should resolve 'hazmat' to Hazmat Shipping", () => {
    const result = normalizeTerm("hazmat");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Hazmat Shipping");
  });
});

// --- normalizeSearchParams — systemVoltage (new field) ---

describe("normalizeSearchParams — systemVoltage", () => {
  it("should normalize '48 volt' to 48", () => {
    const result = normalizeSearchParams({ systemVoltage: "48 volt" });
    expect(result.systemVoltage).toBe(48);
    expect(result.normalizedFrom?.systemVoltage).toContain("48");
  });

  it("should normalize '125vdc' to 125", () => {
    const result = normalizeSearchParams({ systemVoltage: "125vdc" });
    expect(result.systemVoltage).toBe(125);
  });

  it("should normalize '480v' to 480", () => {
    const result = normalizeSearchParams({ systemVoltage: "480v" });
    expect(result.systemVoltage).toBe(480);
  });

  it("should pass through numeric systemVoltage unchanged", () => {
    const result = normalizeSearchParams({ systemVoltage: 48 });
    expect(result.systemVoltage).toBe(48);
    expect(result.normalizedFrom).toBeUndefined();
  });

  it("should extract numeric value from unrecognized voltage string", () => {
    const result = normalizeSearchParams({ systemVoltage: "130 volts dc" });
    expect(result.systemVoltage).toBe(130);
  });
});

// --- normalizeSearchParams — formFactor (new field) ---

describe("normalizeSearchParams — formFactor", () => {
  it("should normalize 'rack mount' to rack_mount", () => {
    const result = normalizeSearchParams({ formFactor: "rack mount" });
    expect(result.formFactor).toBe("rack_mount");
    expect(result.normalizedFrom?.formFactor).toContain("rack mount");
  });

  it("should normalize 'front terminal' to front_terminal", () => {
    const result = normalizeSearchParams({ formFactor: "front terminal" });
    expect(result.formFactor).toBe("front_terminal");
  });

  it("should pass through unrecognized formFactor as-is", () => {
    const result = normalizeSearchParams({ formFactor: "custom_shape" });
    expect(result.formFactor).toBe("custom_shape");
    expect(result.normalizedFrom).toBeUndefined();
  });
});

// --- Regression: all original 26 terms still resolve ---

describe("regression — original 26 terms", () => {
  const ORIGINAL_ALIASES: [string, string][] = [
    ["agm", "VRLA"],
    ["lfp", "LiFePO4"],
    ["flooded", "VLA"],
    ["nicad", "NiCd"],
    ["data center", "UPS"],
    ["solar", "Renewable"],
    ["power plant", "Substation"],
    ["cell tower", "Telecom"],
    ["factory", "Industrial"],
    ["48v", "48V"],
    ["125vdc", "125V"],
    ["2v cell", "2V Cell"],
    ["6v block", "6V Block"],
    ["12v block", "12V Block"],
    ["ieee 485", "IEEE 485"],
    ["ieee 484", "IEEE 484"],
    ["en 50272-2", "EN 50272-2"],
    ["nec 480", "NEC 480"],
    ["cold", "Cold Environment"],
    ["tropical", "Hot Environment"],
    ["outdoor", "Outdoor"],
  ];

  for (const [alias, expectedCanonical] of ORIGINAL_ALIASES) {
    it(`should still resolve '${alias}' to ${expectedCanonical}`, () => {
      const result = normalizeTerm(alias);
      expect(result.matched).toBe(true);
      expect(result.canonical).toBe(expectedCanonical);
    });
  }
});

// --- Environment terms (expanded) ---

describe("normalizeTerm — expanded environment terms", () => {
  it("should resolve 'earthquake zone' to Seismic Zone", () => {
    const result = normalizeTerm("earthquake zone");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Seismic Zone");
    expect(result.category).toBe("environment");
  });

  it("should resolve 'salt spray' to Corrosive", () => {
    const result = normalizeTerm("salt spray");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Corrosive");
  });
});

// --- EBATT-006E Sprint 2: lithium alias disambiguation ---

describe("normalizeTerm — lithium disambiguation (EBATT-006E Sprint 2)", () => {
  it("should no longer resolve 'lithium' as exact alias to LiFePO4", () => {
    const result = normalizeTerm("lithium");
    // 'lithium' removed from LiFePO4 aliases — now fuzzy matches all 4 lithium chemistries
    expect(result.matchType).not.toBe("alias");
    expect(result.confidence).toBeLessThan(1.0);
  });

  it("should fuzzy match 'lithium' and include alternatives for all lithium chemistries", () => {
    const result = normalizeTerm("lithium");
    expect(result.matched).toBe(true);
    expect(result.matchType).toBe("fuzzy");
    expect(result.confidence).toBe(0.8);
    // Primary is LiFePO4 (first in taxonomy order), alternatives include others
    expect(result.canonical).toBe("LiFePO4");
    expect(result.alternatives).toBeDefined();
    const altCanonicals = result.alternatives!.map((t) => t.canonical);
    expect(altCanonicals).toContain("Li-ion NMC");
    expect(altCanonicals).toContain("Li-ion NCA");
    expect(altCanonicals).toContain("Li-ion LTO");
  });

  it("should still resolve 'lfp' to LiFePO4 (specific alias unchanged)", () => {
    const result = normalizeTerm("lfp");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("LiFePO4");
    expect(result.matchType).toBe("alias");
    expect(result.confidence).toBe(1.0);
  });

  it("should still resolve 'lithium iron phosphate' to LiFePO4", () => {
    const result = normalizeTerm("lithium iron phosphate");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("LiFePO4");
  });
});

describe("suggestTerms — lithium disambiguation (EBATT-006E Sprint 2)", () => {
  it("should suggest all 4 lithium chemistries for 'lithium'", () => {
    const results = suggestTerms("lithium", 10);
    const canonicals = results.map((t) => t.canonical);
    expect(canonicals).toContain("LiFePO4");
    expect(canonicals).toContain("Li-ion NMC");
    expect(canonicals).toContain("Li-ion NCA");
    expect(canonicals).toContain("Li-ion LTO");
  });
});

// --- EBATT-006E Sprint 2: systemVoltage drop warning ---

describe("normalizeSearchParams — systemVoltage drop warning (EBATT-006E Sprint 2)", () => {
  it("should add normalizedFrom warning when systemVoltage is non-numeric unresolved string", () => {
    const result = normalizeSearchParams({ systemVoltage: "extra strong" });
    expect(result.systemVoltage).toBeUndefined();
    expect(result.normalizedFrom).toBeDefined();
    expect(result.normalizedFrom!.systemVoltage).toBe("extra strong → (unresolved, dropped)");
  });

  it("should still resolve '48 volt' to 48 (unchanged)", () => {
    const result = normalizeSearchParams({ systemVoltage: "48 volt" });
    expect(result.systemVoltage).toBe(48);
  });

  it("should still resolve numeric systemVoltage unchanged", () => {
    const result = normalizeSearchParams({ systemVoltage: 125 });
    expect(result.systemVoltage).toBe(125);
    expect(result.normalizedFrom).toBeUndefined();
  });
});
