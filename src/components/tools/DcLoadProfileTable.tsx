import React from "react";
import { Trash2, Plus } from "lucide-react";
import type { DcLoadFormRow } from "@/lib/dc-systems/configurator-form";
import { NumberInput } from "@/components/ui/NumberInput";

/**
 * FR-403 load-profile builder (EBATT-305 Sprint 2, spec §4.3).
 * Pure controlled table — all state lives with the parent. Columns:
 * Continuous (radio) · Power (W) · Duration (min) · Remove. The radio
 * column delegates to onMarkContinuous (parent applies setContinuousRow);
 * Remove is hidden on the continuous row.
 */
interface DcLoadProfileTableProps {
  rows: DcLoadFormRow[];
  onChange: (rows: DcLoadFormRow[]) => void; // field edits
  onMarkContinuous: (id: number) => void; // radio column → setContinuousRow
  onAddRow: () => void; // new momentary row
  onRemoveRow: (id: number) => void; // hidden on the continuous row
  loadErrors: Record<number, string>;
  "aria-label"?: string;
}

const HEADER_CELL_CLASS =
  "text-left px-2 py-1.5 font-mono text-xs uppercase tracking-wider text-ink-3";

function rowLabel(row: DcLoadFormRow, idx: number): string {
  const kind = row.isContinuous ? "continuous" : "momentary";
  const power = row.powerWatts === "" ? "power not set" : `${row.powerWatts} watts`;
  const duration =
    row.durationMinutes === "" ? "duration not set" : `${row.durationMinutes} minutes`;
  return `Load ${idx + 1}: ${kind}, ${power}, ${duration}`;
}

export function DcLoadProfileTable({
  rows,
  onChange,
  onMarkContinuous,
  onAddRow,
  onRemoveRow,
  loadErrors,
  "aria-label": ariaLabel,
}: DcLoadProfileTableProps): React.JSX.Element {
  function patchRow(
    id: number,
    field: "powerWatts" | "durationMinutes",
    value: number | "",
  ): void {
    // "" propagates unchanged — DcLoadFormRow's empty state is load-bearing
    // for buildCalculationInput/validateForm (never coerce "" → 0).
    onChange(
      rows.map((row) => (row.id === id ? { ...row, [field]: value } : row)),
    );
  }

  return (
    <div className="overflow-x-auto" aria-label={ariaLabel}>
      <table className="w-full text-sm border-collapse">
        <caption className="sr-only">DC load profile</caption>
        <thead>
          <tr className="border-b border-rim-hair">
            <th scope="col" className={HEADER_CELL_CLASS}>
              Continuous
            </th>
            <th scope="col" className={HEADER_CELL_CLASS}>
              Power (W)
            </th>
            <th scope="col" className={HEADER_CELL_CLASS}>
              Duration (min)
            </th>
            <th scope="col" className="w-11 px-2 py-1.5">
              <span className="sr-only">Remove</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, idx) => (
            <tr
              key={row.id}
              aria-label={rowLabel(row, idx)}
              className="border-b border-rim-hair/50"
            >
              <td className="px-2 py-1 text-center">
                <input
                  type="radio"
                  name="dc-continuous-load"
                  aria-label={`Mark load ${idx + 1} as the continuous load`}
                  checked={row.isContinuous}
                  onChange={() => onMarkContinuous(row.id)}
                  className="h-4 w-4 accent-rim"
                />
              </td>
              <td className="px-2 py-1">
                <NumberInput
                  id={`dc-load-power-${row.id}`}
                  name={`dc-load-power-${row.id}`}
                  value={row.powerWatts}
                  onChange={(v) => patchRow(row.id, "powerWatts", v)}
                  min={0}
                  step={1}
                  error={loadErrors[row.id]}
                  className="font-mono tabular-nums"
                />
              </td>
              <td className="px-2 py-1">
                <NumberInput
                  id={`dc-load-duration-${row.id}`}
                  name={`dc-load-duration-${row.id}`}
                  value={row.durationMinutes}
                  onChange={(v) => patchRow(row.id, "durationMinutes", v)}
                  min={0}
                  step={1}
                  className="font-mono tabular-nums"
                />
              </td>
              {row.isContinuous ? (
                // Empty cell keeps the 4-column grid aligned (plan D3).
                <td className="px-2 py-1" />
              ) : (
                <td className="px-2 py-1">
                  <button
                    type="button"
                    aria-label={`Remove load ${idx + 1}`}
                    onClick={() => onRemoveRow(row.id)}
                    className="flex items-center justify-center min-h-11 min-w-11 text-ink-3 hover:text-fault focus-visible:ring-2 focus-visible:ring-rim focus-visible:outline-none transition-colors"
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={4} className="px-2 py-2">
              <button
                type="button"
                onClick={onAddRow}
                className="flex items-center gap-1.5 text-sm text-rim hover:text-rim-deep focus-visible:ring-2 focus-visible:ring-rim focus-visible:outline-none transition-colors min-h-11"
              >
                <Plus size={14} aria-hidden="true" />
                Add load step
              </button>
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
