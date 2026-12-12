/**
 * useLithiumSizingInputs — EBATT-914 (L4) / ADR-077.
 *
 * Holds the LFP-1/LFP-2 form state. The pure field types, the frozen blank form
 * and the request mapping live in `lithium-sizing-query.ts`; this file keeps
 * the state hook and re-exports those names so every existing import path keeps
 * working. It performs NO sizing arithmetic: every default lives on the server
 * (`lithium-defaults.ts`), so a blank control stays blank and the result can
 * report it as a default rather than an entered value (spec §2.1/§2.2).
 */
import { useCallback, useMemo, useState } from "react";
import type { LithiumSizingQuery } from "@/lib/calculations/shared/lithium-sizing-types";
import {
  EMPTY_LITHIUM_FIELDS,
  buildLithiumQuery,
  type LithiumNumericField,
  type LithiumRatingRowFields,
  type LithiumRatingRowPart,
  type LithiumSizingFieldValues,
  type LithiumTextField,
  type LithiumTierFields,
  type LithiumTierPart,
} from "./lithium-sizing-query";

export { EMPTY_LITHIUM_FIELDS, buildLithiumQuery };
export type {
  LithiumNumericField,
  LithiumRatingRowFields,
  LithiumRatingRowPart,
  LithiumSizingFieldValues,
  LithiumTextField,
  LithiumTierFields,
  LithiumTierPart,
};

export interface LithiumSizingInputsState {
  fields: LithiumSizingFieldValues;
  /** Keyed by a field name or `tier1`, `tier2`, `tier3` for a bad tier slot. */
  errors: Readonly<Record<string, string>>;
  hasErrors: boolean;
  /** Undefined when every field is blank or any field carries an error. */
  query: LithiumSizingQuery | undefined;
  setField: (field: LithiumNumericField | LithiumTextField, value: number | "" | string) => void;
  setTier: (index: 0 | 1 | 2, part: LithiumTierPart, value: number | "") => void;
  setRatingRow: (index: number, part: LithiumRatingRowPart, value: number | "") => void;
}

export function useLithiumSizingInputs(): LithiumSizingInputsState {
  const [fields, setFields] = useState<LithiumSizingFieldValues>(EMPTY_LITHIUM_FIELDS);

  const { query, errors } = useMemo(() => buildLithiumQuery(fields), [fields]);
  const hasErrors = Object.keys(errors).length > 0;

  const setField = useCallback(
    (field: LithiumNumericField | LithiumTextField, value: number | "" | string): void => {
      setFields((prev) => ({ ...prev, [field]: value }));
    },
    [],
  );

  const setTier = useCallback(
    (index: 0 | 1 | 2, part: LithiumTierPart, value: number | ""): void => {
      setFields((prev) => {
        const tiers: [LithiumTierFields, LithiumTierFields, LithiumTierFields] = [
          prev.tiers[0],
          prev.tiers[1],
          prev.tiers[2],
        ];
        tiers[index] = { ...tiers[index], [part]: value };
        return { ...prev, tiers };
      });
    },
    [],
  );

  const setRatingRow = useCallback(
    (index: number, part: LithiumRatingRowPart, value: number | ""): void => {
      setFields((prev) => {
        const ratingRows = [...prev.ratingRows];
        ratingRows[index] = { ...ratingRows[index], [part]: value };
        return { ...prev, ratingRows };
      });
    },
    [],
  );

  // One memoised object so `calculateCapacity`'s dependency is stable per change.
  return useMemo(
    () => ({ fields, errors, hasErrors, query, setField, setTier, setRatingRow }),
    [fields, errors, hasErrors, query, setField, setTier, setRatingRow],
  );
}
