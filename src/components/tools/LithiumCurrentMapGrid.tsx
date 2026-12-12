"use client";

/** EBATT-965 — the current map's entry grid (OD-55 a: no cell is invented). */
import { useCallback, useEffect, useState } from "react";
import { Kicker } from "@/components/ui/Kicker";
import { Plate } from "@/components/ui/Plate";
import type { CurrentMapCell } from "@/lib/batteries/current-map-schemas";

type DraftCell = {
  temperature_c: number | "";
  state_of_charge_pct: number | "";
  continuous_a: number | "";
  short_time_a: number | "";
  short_time_seconds: number | "";
};

export interface CurrentMapTableProps {
  cells: readonly DraftCell[];
  editing: boolean;
  onCell?: (index: number, column: keyof DraftCell, value: number | "") => void;
  onRemove?: (index: number) => void;
  onAdd?: () => void;
  onSave?: () => void;
  saving?: boolean;
  note?: string | null;
}

const COLUMNS = [
  ["temperature_c", "Temperature", "°C"],
  ["state_of_charge_pct", "State of charge", "%"],
  ["continuous_a", "Continuous", "A"],
  ["short_time_a", "Short-time", "A"],
  ["short_time_seconds", "Short-time", "s"],
] as const satisfies ReadonlyArray<readonly [keyof DraftCell, string, string]>;

export function CurrentMapTable(props: CurrentMapTableProps) {
  const { cells, editing, onCell, onRemove, onAdd, onSave, saving = false, note = null } = props;
  return (
    <Plate level={1} className="p-4 mt-4">
      <Kicker color="rim">CURRENT MAP</Kicker>
      <p className="mt-1 text-xs text-ink-3">
        {editing
          ? "One row per printed cell. A blank short-time pair stores no pulse; nothing is assumed."
          : "The module's stored current limit by temperature and state of charge. No cell is interpolated."}
      </p>
      {cells.length === 0 ? (
        <p className="mt-2 text-xs text-ink-3" data-testid="current-map-empty">
          No current map is stored for this module.
        </p>
      ) : (
        <table className="mt-2 w-full text-xs" data-testid="current-map-table">
          <thead>
            <tr>{COLUMNS.map(([key, label, suffix]) => <th key={key} className="p-1 text-left">{label} ({suffix})</th>)}</tr>
          </thead>
          <tbody>
            {cells.map((cell, index) => (
              <tr key={index} data-testid={`current-map-row-${index}`}>
                {COLUMNS.map(([key, label, suffix]) => (
                  <td key={key} className="p-1">
                    {editing ? (
                      <input type="number" aria-label={`row ${index + 1} ${label} (${suffix})`} value={cell[key]}
                        onChange={(event) => onCell?.(index, key, event.target.value === "" ? "" : Number(event.target.value))}
                        className="w-full min-h-[36px] px-2 bg-surface border border-rim-hair text-ink text-right" />
                    ) : (
                      <span>{cell[key] === "" ? "—" : `${cell[key]} ${suffix}`}</span>
                    )}
                  </td>
                ))}
                {editing && <td className="p-1"><button type="button" onClick={() => onRemove?.(index)} aria-label={`remove row ${index + 1}`}>Remove</button></td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && (
        <div className="mt-2 flex gap-2">
          <button type="button" onClick={onAdd}>Add row</button>
          <button type="button" onClick={onSave} disabled={saving || cells.length === 0}>
            {saving ? "Saving…" : "Save map"}
          </button>
        </div>
      )}
      {note !== null && <p className="mt-2 text-xs text-ink-3" role="status">{note}</p>}
    </Plate>
  );
}

const EMPTY_DRAFT: DraftCell = { temperature_c: "", state_of_charge_pct: "", continuous_a: "", short_time_a: "", short_time_seconds: "" };
const fromStored = (cell: CurrentMapCell): DraftCell => ({ ...cell, short_time_a: cell.short_time_a ?? "", short_time_seconds: cell.short_time_seconds ?? "" });

function toStored(cell: DraftCell): CurrentMapCell | string {
  if (cell.temperature_c === "" || cell.state_of_charge_pct === "" || cell.continuous_a === "") {
    return "Every row needs a temperature, a state of charge and a continuous limit.";
  }
  if ((cell.short_time_a === "") !== (cell.short_time_seconds === "")) {
    return "A short-time row needs both the amperes and the seconds.";
  }
  return {
    temperature_c: cell.temperature_c,
    state_of_charge_pct: cell.state_of_charge_pct,
    continuous_a: cell.continuous_a,
    short_time_a: cell.short_time_a === "" ? null : cell.short_time_a,
    short_time_seconds: cell.short_time_seconds === "" ? null : cell.short_time_seconds,
  };
}

export function LithiumCurrentMapGrid({ batteryId }: { batteryId: number }) {
  const [cells, setCells] = useState<DraftCell[]>([]);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = useCallback(async (method: "GET" | "PUT", body?: unknown) => {
    try {
      const response = await fetch(`/api/v1/batteries/${batteryId}/current-map`, {
        method,
        ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
        cache: method === "GET" ? "no-store" : undefined,
      });
      const payload = await response.json().catch((): null => null);
      if (!response.ok || payload?.success !== true) {
        return { error: payload?.error?.message ?? `The request failed (${response.status}).` } as const;
      }
      return { result: payload.result as { cells: CurrentMapCell[]; canEdit: boolean } } as const;
    } catch (err) {
      return { error: err instanceof Error ? err.message : "The request failed." } as const;
    }
  }, [batteryId]);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    const outcome = await send("GET");
    if ("error" in outcome) setError(outcome.error);
    else {
      setCells(outcome.result.cells.map(fromStored));
      setEditing(outcome.result.canEdit);
    }
    setLoading(false);
  }, [send]);

  useEffect(() => { void load(); }, [load]);

  const save = useCallback(async (): Promise<void> => {
    const stored: CurrentMapCell[] = [];
    for (const cell of cells) {
      const value = toStored(cell);
      if (typeof value === "string") { setNote(value); return; }
      stored.push(value);
    }
    setSaving(true);
    setNote(null);
    const outcome = await send("PUT", { cells: stored });
    if ("error" in outcome) setNote(outcome.error);
    else {
      setCells(outcome.result.cells.map(fromStored));
      setNote(`Saved ${outcome.result.cells.length} cell${outcome.result.cells.length === 1 ? "" : "s"}.`);
    }
    setSaving(false);
  }, [cells, send]);

  if (loading) return null;
  if (error !== null) return <p className="mt-4 text-xs text-fault" role="alert">{error}</p>;
  return (
    <CurrentMapTable cells={cells} editing={editing} saving={saving} note={note}
      onCell={(index, column, value) => setCells((prev) => prev.map((cell, at) => (at === index ? { ...cell, [column]: value } : cell)))}
      onRemove={(index) => setCells((prev) => prev.filter((_, at) => at !== index))}
      onAdd={() => setCells((prev) => [...prev, { ...EMPTY_DRAFT }])}
      onSave={() => void save()} />
  );
}
