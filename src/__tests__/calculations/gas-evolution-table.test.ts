/**
 * EBATT-BUGFIX-2587 — pins every gas evolution current to EN 50272-2:2001
 * Table 1 (I_gas = I_float/boost × f_g × f_s, mA per Ah).
 *
 * The expected values are LITERALS, not imports: a test that re-reads the table
 * it is testing cannot catch a changed cell. `toEqual` on the whole record is
 * deliberate — it catches both a changed value and an added/removed chemistry.
 */
import { describe, it, expect, vi } from "vitest";

// Mock server-only (Next.js build guard — no-op in tests).
vi.mock("server-only", () => ({}));

import { GAS_EVOLUTION_CURRENTS } from "@/lib/calculations/server/tables/gas-evolution";

describe("EN 50272-2:2001 Table 1 — gas evolution currents (I_gas, mA/Ah)", () => {
  it("pins all six cells to the standard's table", () => {
    expect(GAS_EVOLUTION_CURRENTS).toEqual({
      VRLA: { Float: 1, Boost: 8 },
      VLA: { Float: 5, Boost: 20 },
      NiCad: { Float: 5, Boost: 50 }, // I_boost 10 × f_g 1 × f_s 5
    });
  });
});
