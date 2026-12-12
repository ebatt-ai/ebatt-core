"use client";
/**
 * EBATT-718 Sprint 6 (SPEC §4.9): one prepared comparison rendered for the console. A machine-read
 * aid only — it records nothing, has no control and never calls a stored value verified; every
 * machine-read value sits under the "unverified" label. Rows render in the order the route returns
 * (differences first); there is no re-sort here. The capacity note appears only beside a differing
 * nominal capacity (§2.1, case 3) and a page prints only when the reading named one.
 */
import type { BatteryComparison, CellVerdict, CompareVerdict } from "@/lib/datasheet-compare/types";

export interface ComparisonResultProps { comparison: BatteryComparison }

const VERDICT_WORDS: Record<CompareVerdict | CellVerdict, string> = {
  differs: "Differs",
  missing: "Not read by the machine",
  extracted_only: "Only in the machine reading",
  equal: "Equal",
};
const CAPACITY_COLUMN = "nominal_capacity_ah";
const CAPACITY_NOTE = "The machine reading takes the 10-hour figure when a datasheet gives several.";
const NOT_STATED = "not stated";
const valueText = (value: string | number | null): string => (value === null ? NOT_STATED : String(value));
const pageText = (page: number | null): string => (page === null ? "" : String(page));

export default function ComparisonResult({ comparison }: ComparisonResultProps): React.ReactElement {
  const { status, filename, confidence } = comparison.extraction;
  const confidenceText = confidence === null ? "confidence not stated" : `confidence ${Math.round(confidence * 100)}%`;
  return (
    <div className="mt-3">
      <p className="font-semibold">{comparison.label}</p>
      <p>{comparison.summary}</p>
      <p>{`Extraction ${comparison.extractionId} · ${status} · ${filename} · ${confidenceText}`}</p>
      <table aria-label="Compared fields" className="mt-2 w-full text-left">
        <thead>
          <tr><th>Verdict</th><th>Field</th><th>Stored</th><th>Machine-read (unverified)</th><th>Unit</th><th>Page</th></tr>
        </thead>
        <tbody>
          {comparison.fields.map((field, index) => (
            <tr key={`${field.column}-${index}`}>
              <td>
                {VERDICT_WORDS[field.verdict]}
                {field.column === CAPACITY_COLUMN && field.verdict === "differs" ? <span className="ml-2">{CAPACITY_NOTE}</span> : null}
              </td>
              <td>{field.label}</td>
              <td>{valueText(field.stored)}</td>
              <td>{valueText(field.extracted)}</td>
              <td>{field.unit ?? ""}</td>
              <td>{pageText(field.page)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table aria-label="Compared discharge cells" className="mt-2 w-full text-left">
        <thead>
          <tr><th>Verdict</th><th>End voltage V per cell</th><th>Duration min</th><th>Stored A</th><th>Machine-read A</th><th>Page</th></tr>
        </thead>
        <tbody>
          {comparison.cells.map((cell, index) => (
            <tr key={`${cell.endVoltageVpc}-${cell.durationMinutes}-${index}`}>
              <td>{VERDICT_WORDS[cell.verdict]}</td>
              <td>{cell.endVoltageVpc}</td>
              <td>{cell.durationMinutes}</td>
              <td>{cell.storedAmps === null ? NOT_STATED : String(cell.storedAmps)}</td>
              <td>{cell.extractedAmps === null ? NOT_STATED : String(cell.extractedAmps)}</td>
              <td>{pageText(cell.page)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {comparison.warnings.length === 0 ? null : (
        <div className="mt-2">
          <h4 className="font-semibold">Warnings</h4>
          <ul>{comparison.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
        </div>
      )}
    </div>
  );
}
