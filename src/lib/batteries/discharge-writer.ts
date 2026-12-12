/**
 * EBATT-715 Sprint 4 (mt-dv MT_DV_S6): the discharge table replace for the CSV import and datasheet
 * approval, and the lapse statements the Atlas promotion batch adds. A battery's discharge table is
 * attested as a set (descriptors/batteries.ts), so a replace that changes it lapses a review (DV-2)
 * and one that writes the same tuples leaves it standing. The lapse statements run BEFORE the DELETE,
 * because the condition compares the incoming tuples with the stored ones. lapse.ts records nothing
 * for a battery that is already unreviewed, so a nameplate change the 0103 trigger lapsed in the same
 * batch is recorded once. Since EBATT-764 (#833) `replaceDischargeRates` refuses a DR-SYN-001 derived
 * series before any statement, and `syntheticSeriesRejection` is the shared pre-write check for every
 * discharge_rates writer.
 */
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";
import { buildLapseStatements } from "@/lib/catalogue-review/lapse";
import { DISCHARGE_RATES_SET } from "@/lib/catalogue-review/descriptors/batteries";
import { setEqualSql } from "@/lib/catalogue-review/review-write";
import { checkCuratedSeriesProvenance } from "@/lib/atlas/curated-rate-guards";

export interface DischargeRateWrite {
  end_voltage_vpc: number;
  duration_minutes: number;
  amps: number;
}

/** The lapse record's note (lapse.ts writes it verbatim). */
export const DISCHARGE_LAPSE_NOTE = "The discharge table changed; the review lapsed (DV-2).";

/** Lapse statements for battery `id` when `rates` differ from its stored table (lapse.ts binds ?4). */
export function dischargeLapseStatements(
  db: D1Database,
  id: number,
  rates: readonly DischargeRateWrite[],
): D1PreparedStatement[] {
  const tuples = JSON.stringify(rates.map((r) => [r.end_voltage_vpc, r.duration_minutes, r.amps]));
  return buildLapseStatements(db, "batteries", String(id), DISCHARGE_LAPSE_NOTE, {
    sql: `NOT (${setEqualSql(DISCHARGE_RATES_SET, "t.id", 4)})`,
    binds: [tuples],
  });
}

/** Thrown by `replaceDischargeRates` when a series is C/t fill-in (DR-SYN-001, #702, #833); nothing is written. */
export class SyntheticDischargeSeriesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SyntheticDischargeSeriesError";
  }
}

/**
 * DR-SYN-001 over ONE battery's rates, grouped by end voltage: the rejection message, or null.
 * Every discharge_rates writer calls this (#833): the replace below, datasheet approval before its
 * first write, Atlas promotion before its first write, and the seed generator. Only a `derived`
 * verdict is refused; `unknown` passes, as on the CSV and curated paths.
 */
export function syntheticSeriesRejection(rates: readonly DischargeRateWrite[]): string | null {
  return checkCuratedSeriesProvenance(
    rates.map(({ end_voltage_vpc, duration_minutes, amps }) => ({ end_voltage_vpc, duration_minutes, amps })),
  );
}

/** Replace battery `id`'s discharge table in one batch: refuse C/t fill-in, lapse on a real change, DELETE, INSERT each rate. */
export async function replaceDischargeRates(
  db: D1Database,
  id: number,
  rates: readonly DischargeRateWrite[],
): Promise<void> {
  const rejection = syntheticSeriesRejection(rates);
  if (rejection) throw new SyntheticDischargeSeriesError(rejection);
  await db.batch([
    ...dischargeLapseStatements(db, id, rates),
    db.prepare("DELETE FROM discharge_rates WHERE battery_id = ?").bind(id),
    ...rates.map((r) =>
      db
        .prepare("INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES (?, ?, ?, ?)")
        .bind(id, r.end_voltage_vpc, r.duration_minutes, r.amps),
    ),
  ]);
}
