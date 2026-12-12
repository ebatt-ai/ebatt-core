import React from "react";
import { Trash2, Plus } from "lucide-react";
import type { LoadStep } from "../../../generated/types";
import { NumberInput } from "./NumberInput";

// FR-duty-4: alias to the canonical LoadStep (id:number) from generated types.
export type DutyCycleRow = LoadStep;

interface DutyCycleTableProps {
  rows: DutyCycleRow[];
  onChange: (rows: DutyCycleRow[]) => void;
  readOnly?: boolean;
  onAddRow?: () => void;
  onRemoveRow?: (id: number) => void;
  "aria-label"?: string;
}

export function DutyCycleTable({
  rows,
  onChange,
  readOnly = false,
  onAddRow,
  onRemoveRow,
  "aria-label": ariaLabel,
}: DutyCycleTableProps) {
  const showRemove = !readOnly && onRemoveRow !== undefined;
  const showAdd = !readOnly && onAddRow !== undefined;

  function updateField(
    id: number,
    field: "duration" | "current",
    value: number | "",
  ): void {
    onChange(
      rows.map((row) =>
        row.id === id
          ? { ...row, [field]: value === "" ? 0 : value }
          : row,
      ),
    );
  }

  return (
    <div className="overflow-x-auto" aria-label={ariaLabel}>
      <table className="w-full text-sm border-collapse">
        <caption className="sr-only">Duty cycle load steps</caption>
        <thead>
          <tr className="border-b border-rim-hair">
            <th
              scope="col"
              className="text-left px-2 py-1.5 font-mono text-xs uppercase tracking-wider text-ink-3"
            >
              Duration (min)
            </th>
            <th
              scope="col"
              className="text-left px-2 py-1.5 font-mono text-xs uppercase tracking-wider text-ink-3"
            >
              Current (A)
            </th>
            {showRemove && (
              <th scope="col" className="w-11 px-2 py-1.5">
                <span className="sr-only">Remove</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, idx) => (
            <tr
              key={row.id}
              aria-label={`Duty cycle step ${idx + 1}: ${row.duration} minutes at ${row.current} amps`}
              className="border-b border-rim-hair/50"
            >
              <td className="px-2 py-1">
                <NumberInput
                  id={`duration-${row.id}`}
                  name={`duration-${row.id}`}
                  value={row.duration}
                  onChange={(v) => updateField(row.id, "duration", v)}
                  min={0}
                  step={1}
                  variant={readOnly ? "disabled" : "default"}
                  className="font-mono tabular-nums"
                />
              </td>
              <td className="px-2 py-1">
                <NumberInput
                  id={`current-${row.id}`}
                  name={`current-${row.id}`}
                  value={row.current}
                  onChange={(v) => updateField(row.id, "current", v)}
                  min={0}
                  step={0.1}
                  variant={readOnly ? "disabled" : "default"}
                  className="font-mono tabular-nums"
                />
              </td>
              {showRemove && (
                <td className="px-2 py-1">
                  <button
                    type="button"
                    aria-label={`Remove load step ${idx + 1}`}
                    onClick={() => onRemoveRow?.(row.id)}
                    className="flex items-center justify-center min-h-11 min-w-11 text-ink-3 hover:text-fault focus-visible:ring-2 focus-visible:ring-rim focus-visible:outline-none transition-colors"
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
        {showAdd && (
          <tfoot>
            <tr>
              <td colSpan={showRemove ? 3 : 2} className="px-2 py-2">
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
        )}
      </table>
    </div>
  );
}
