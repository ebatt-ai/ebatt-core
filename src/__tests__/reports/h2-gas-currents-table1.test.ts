// @vitest-environment node
/**
 * EBATT-BUGFIX-2587 — the hydrogen venting PDF's Gas Evolution reference table
 * must show NiCad Boost 50 (EN 50272-2:2001 Table 1), keep VLA Boost 20, and
 * cite Table 1 everywhere the gas currents are named.
 *
 * This is a RENDER of the real document through the shared harness (renderToBuffer
 * + unpdf), not a source grep: the PDF's table is hardcoded separately from
 * GAS_EVOLUTION_CURRENTS, so only a render proves the two agree.
 */
import { describe, it, expect } from "vitest";
import { RENDER_TIMEOUT_MS, renderText } from "./pdf-render-harness";
import {
  makeHydrogenVentingProps,
  hydrogenReportDocument,
} from "./report-surfaces-fixtures";

describe("EN 50272-2:2001 Table 1 — the hydrogen PDF's gas-evolution reference", () => {
  it(
    "renders the Table 1 heading and NiCad Boost 50, with no Table 2 citation",
    async () => {
      const text = await renderText(hydrogenReportDocument(makeHydrogenVentingProps()));
      // Measured extraction order (this harness, this fixture): each table row is one
      // line, "NiCad 5 50", and the section heading is uppercased by
      // `styles.sectionTitle`'s `textTransform: "uppercase"` — so the heading needle is
      // case-insensitive and the absence check is too.
      // Positive needles first: an absence-only assertion would pass over "".
      expect(text).toMatch(/Gas Evolution Currents \(EN 50272-2:2001 Table 1\)/i);
      expect(text).toMatch(/NiCad 5 50\b/);
      expect(text).toMatch(/VLA \(Flooded\) 5 20/); // the OTHER 20 must not move
      // Both Table 2 cells (:494 and :667) are gone from the rendered document.
      expect(text).not.toMatch(/table\s*2/i);
    },
    RENDER_TIMEOUT_MS,
  );
});
