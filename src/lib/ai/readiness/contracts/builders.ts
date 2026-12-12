/**
 * Builders shared by the three input contracts (EBATT-923, item W1_1).
 * Data only: no I/O, no engine call, no model.
 */
import type {
  ContractContext,
  ContractEntry,
  ContractRange,
} from "../types";
import type { IEEE485BatteryType } from "@/lib/calculations/shared/types";

/**
 * Bounds mirrored from the schemas they describe; never enforced here.
 *
 * Wrapped in Object.freeze because the range constants are shared module state
 * and the Sprint 1 test pins them as runtime-frozen (`as const` alone is a
 * type-level assertion only).
 */
export const TEMPERATURE_RANGE = Object.freeze({ min: -40, max: 60 } as const); // schemas.ts:81
export const SYSTEM_VOLTAGE_RANGE = Object.freeze({ min: 12, max: 1000 } as const); // schemas.ts:89
export const MULTIPLIER_RANGE = Object.freeze({ min: 1, max: 2 } as const); // engine-ieee485.ts:770, :914
export const FRACTION_RANGE = Object.freeze({ min: 0, max: 1 } as const); // lithium-schema.ts fractions

/** The fields every entry builder supplies; `kind` and the default fields are derived. */
export type Seed = Omit<ContractEntry, "kind" | "defaultValue" | "defaultSource">;

export const noRange = (): ContractRange | null => null;

/**
 * Every builder freezes its result: entries are shared module state, and the
 * contracts pin them as runtime-frozen (Sprint 2 case 13). Freezing never
 * changes deep equality, so the Sprint 1 assertions are unaffected.
 */
export const required = (entry: Seed): ContractEntry =>
  Object.freeze({ ...entry, kind: "required" });
export const optional = (entry: Seed): ContractEntry =>
  Object.freeze({ ...entry, kind: "optional" });
export const defaultable = (
  entry: Seed,
  defaultValue: (ctx: ContractContext) => unknown,
  defaultSource: (ctx: ContractContext) => string,
): ContractEntry =>
  Object.freeze({ ...entry, kind: "defaultable", defaultValue, defaultSource });

/** The battery type a default resolves against. Only reached where a type exists. */
export const typeOf = (ctx: ContractContext): IEEE485BatteryType =>
  ctx.batteryType ?? "vrla";
