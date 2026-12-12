/**
 * EBATT-935 Sprint 2 — the real H₂ venting report prints both its header and
 * its footer date in the printer's zone, with the zone named (OD-52 c).
 *
 * Both sides derive from the helper, so the suite is independent of the
 * runner's `TZ` (plan T13): the footer expectation is `reportDateLabel(savedAt)`,
 * and the header is matched structurally rather than against a hard-coded date.
 */
// @vitest-environment node
import { describe, expect, it } from "vitest";
import { RENDER_TIMEOUT_MS, renderText } from "./pdf-render-harness";
import { hydrogenReportDocument, makeHydrogenVentingProps } from "./report-surfaces-fixtures";
import { reportDateLabel, reportTimeZone } from "@/lib/reports/report-date";

const SAVED_AT = "2026-12-08T22:30:00.000Z";

describe("H₂ venting report dates in the printer's zone", () => {
  it(
    "should print the stored savedAt in the footer and the zone in the header",
    async () => {
      const text = await renderText(
        hydrogenReportDocument({ ...makeHydrogenVentingProps(), savedAt: SAVED_AT }),
      );
      const zone = reportTimeZone();

      // Footer: the stored instant, printed in the printer's zone (non-vacuity:
      // this is the exact label the helper produces for the same instant).
      expect(text).toContain(reportDateLabel(SAVED_AT));

      // Header: a date-and-minute plus the named zone, then the "| eBatt.ai" line.
      expect(text).toMatch(/Generated: \d{4}-\d{2}-\d{2} \d{2}:\d{2} \([^)]+\) \| eBatt\.ai/);

      // The resolved zone name itself appears in the report.
      expect(text).toContain(zone);
    },
    RENDER_TIMEOUT_MS,
  );
});
