"use client";

import React, { useState } from "react";
import { QUOTE_LINE_KINDS, type QuoteLineKind } from "@/lib/quotes/quote-types";

export interface EditableLine { uid: string; kind: QuoteLineKind; description: string; quantity: number; unitPriceMinor: number; costMinor: number | null; }
interface QuoteLineEditorProps { line: EditableLine; canSeeCost: boolean; onChange: (line: EditableLine) => void; onRemove: () => void; }

const toMinor = (value: string): number | null => {
  if (value.trim() === "") return null;
  const minor = Math.round(Number(value) * 100);
  return Number.isInteger(minor) ? minor : null;
};
const toText = (minor: number | null): string => (typeof minor === "number" && Number.isFinite(minor) ? (minor / 100).toFixed(2) : "");
const INPUT = "mt-1 w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-sm text-white";

export default function QuoteLineEditor({ line, canSeeCost, onChange, onRemove }: QuoteLineEditorProps): React.ReactElement {
  const [priceText, setPriceText] = useState(() => toText(line.unitPriceMinor));
  const [costText, setCostText] = useState(() => toText(line.costMinor));
  const set = (patch: Partial<EditableLine>): void => onChange({ ...line, ...patch });
  return (
    <div className="grid grid-cols-1 gap-2 rounded border border-slate-700 bg-slate-800/50 p-3 sm:grid-cols-6">
      <label className="text-xs text-slate-400">Kind
        <select aria-label="Line kind" className={INPUT} value={line.kind} onChange={(e) => set({ kind: e.target.value as QuoteLineKind })}>
          {QUOTE_LINE_KINDS.map((kind) => <option key={kind} value={kind}>{kind}</option>)}
        </select>
      </label>
      <label className="text-xs text-slate-400 sm:col-span-2">Description
        <input aria-label="Description" className={INPUT} value={line.description} onChange={(e) => set({ description: e.target.value })} />
      </label>
      <label className="text-xs text-slate-400">Quantity
        <input aria-label="Quantity" type="number" min={1} className={INPUT} value={line.quantity}
          onChange={(e) => set({ quantity: Math.max(1, Math.trunc(Number(e.target.value) || 1)) })} />
      </label>
      <label className="text-xs text-slate-400">Unit price (ex tax)
        <input aria-label="Unit price" type="number" step="0.01" className={INPUT} value={priceText}
          onChange={(e) => { setPriceText(e.target.value); set({ unitPriceMinor: toMinor(e.target.value) ?? Number.NaN }); }} />
      </label>
      {canSeeCost && (
        <label className="text-xs text-slate-400">Cost (internal)
          <input aria-label="Cost" type="number" step="0.01" className={INPUT} value={costText}
            onChange={(e) => { setCostText(e.target.value); set({ costMinor: e.target.value.trim() === "" ? null : (toMinor(e.target.value) ?? Number.NaN) }); }} />
        </label>
      )}
      <button type="button" aria-label="Remove line" onClick={onRemove} className="self-end rounded border border-slate-600 px-2 py-1 text-xs text-slate-300 hover:text-white">Remove</button>
    </div>
  );
}
