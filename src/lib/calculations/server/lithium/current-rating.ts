import "server-only";
import {
  LithiumSizingInputError,
  type LithiumSizingInput,
  type LithiumTemperatureRating,
} from "@/lib/calculations/shared/lithium-sizing-types";

const MAX_ROWS = 6;

export interface ResolvedCurrentRating {
  continuousC: number;
  source: "default" | "entered";
  table: readonly LithiumTemperatureRating[] | null;
  appliedAtC: number | null;
}

/** Rule 1: the row at the highest temperature at or below the design temperature, no interpolation. */
export function resolveCurrentRating(input: LithiumSizingInput): ResolvedCurrentRating {
  const table = input.currentRatingByTemperature;
  if (table === null || table === undefined || table.length === 0) {
    return {
      continuousC: input.factors.continuousC.value,
      source: input.factors.continuousC.source,
      table: null,
      appliedAtC: null,
    };
  }
  if (table.length > MAX_ROWS) {
    throw new LithiumSizingInputError(`currentRatingByTemperature allows at most ${MAX_ROWS} rows`);
  }
  if (input.factors.continuousC.source === "entered") {
    throw new LithiumSizingInputError("Send currentRatingByTemperature or continuousC, not both");
  }
  const seen = new Set<number>();
  for (const row of table) {
    if (!Number.isFinite(row.temperatureC) || !Number.isFinite(row.continuousC) || row.continuousC <= 0) {
      throw new LithiumSizingInputError("currentRatingByTemperature rows need finite °C and a positive C rating");
    }
    if (seen.has(row.temperatureC)) {
      throw new LithiumSizingInputError(`currentRatingByTemperature repeats ${row.temperatureC} °C`);
    }
    seen.add(row.temperatureC);
  }
  let applied: LithiumTemperatureRating | null = null;
  for (const row of table) {
    if (row.temperatureC <= input.temperatureC && (applied === null || row.temperatureC > applied.temperatureC)) {
      applied = row;
    }
  }
  if (applied === null) {
    const coldest = Math.min(...table.map((row) => row.temperatureC));
    throw new LithiumSizingInputError(
      `Design temperature ${input.temperatureC} °C is below the coldest current-rating row ${coldest} °C`,
    );
  }
  return { continuousC: applied.continuousC, source: "entered", table, appliedAtC: applied.temperatureC };
}
