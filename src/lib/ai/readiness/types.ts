/**
 * The Assistant's input-contract vocabulary (EBATT-923, item W1_1).
 *
 * Data types only: no I/O, no clock, no engine, no model. The contracts live in
 * ./contracts/, and ./missing.ts performs `contract - record`. The parity test
 * (__tests__/contract-parity.test.ts) is the build gate that keeps every contract
 * key in step with its engine's zod schema.
 */
import type { IEEE485BatteryType } from "@/lib/calculations/shared/types";
import type { RequirementField } from "@/lib/project-context/types";

export type ContractMethod = "ieee485" | "lfp1" | "selection";
export type ContractKind = "required" | "defaultable" | "optional";

/** A requirements-record field that satisfies an entry; first present path wins. */
export type RecordPath =
  | { readonly field: RequirementField }
  | { readonly field: RequirementField; readonly pick: "min" | "max" }
  | { readonly field: "ieee485"; readonly pick: "requiredCellCapacityAh" };

/** What a chemistry-dependent default or range resolves against. */
export interface ContractContext {
  readonly method: ContractMethod;
  /** The IEEE 485 type for ieee485/lfp1 (and the record chemistry's type for selection). */
  readonly batteryType: IEEE485BatteryType | null;
  /** The record's system voltage; `lithium.cellsInSeries` is the derived case. */
  readonly systemVoltage: number | null;
}

export interface ContractRange {
  readonly min: number;
  readonly max: number;
}

export interface ContractEntry {
  /** Stable key in `missing[]`; unique within a contract. */
  readonly key: string;
  /**
   * The zod schema path this entry covers (`loads`, `lithium.usableFraction`), or
   * null for a record-only input. The parity test requires every schema key to
   * be covered or declared in `notAsked`.
   */
  readonly schemaKey: string | null;
  readonly kind: ContractKind;
  /** Record paths that satisfy the entry; empty means the record never holds it. */
  readonly recordPaths: readonly RecordPath[];
  readonly unit: string | null;
  /** The engine's admissible band, or null when the schema states no bound. */
  readonly range: (ctx: ContractContext) => ContractRange | null;
  readonly question: string;
  /** Present exactly when kind === "defaultable". */
  readonly defaultValue?: (ctx: ContractContext) => unknown;
  /** The ADR or config key that names the default; present exactly when defaultable. */
  readonly defaultSource?: (ctx: ContractContext) => string;
}

export interface InputContract {
  readonly method: ContractMethod;
  /** Schema keys the contract never asks about, with the reason each stays out. */
  readonly notAsked: Readonly<Record<string, string>>;
  readonly entries: readonly ContractEntry[];
}

/** One unsatisfied entry. The route returns exactly these fields. */
export interface MissingEntry {
  readonly key: string;
  readonly unit: string | null;
  readonly question: string;
  readonly defaultable: boolean;
  readonly default?: unknown;
  readonly defaultSource?: string;
}

/** The route's result. `ready` means every required entry is satisfied. */
export interface ReadinessResult {
  readonly ready: boolean;
  readonly method: "ieee485" | "lfp1" | null;
  readonly chemistry: string | null;
  readonly missing: MissingEntry[];
}
