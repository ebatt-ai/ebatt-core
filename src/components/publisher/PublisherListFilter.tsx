"use client";

/**
 * PublisherListFilter (EBATT-680 Sprint 2) — status, battery voltage and system
 * code inputs over the own-rows list. The list route re-validates every value;
 * the local check only spares the user a round trip for a non-integer voltage.
 */
import { useId, useState } from "react";

import { Button } from "@/components/ui/Button";
import type {
  PublisherListQuery,
  PublisherListStatus,
} from "@/lib/dc-systems/publisher-console-client";
import { DC_SYSTEM_STATUSES } from "@/lib/dc-systems/types";
import { STATUS_LABEL } from "./PublisherSystemsTable";

export interface PublisherListFilterProps {
  query: PublisherListQuery;
  onApply: (query: PublisherListQuery) => void;
}

const STATUS_OPTIONS: ReadonlyArray<{ value: PublisherListStatus; label: string }> = [
  { value: "live", label: "Live" },
  { value: "all", label: "All versions" },
  ...DC_SYSTEM_STATUSES.map((status) => ({
    value: status,
    label: STATUS_LABEL[status],
  })),
];

/** The list route requires a positive integer (`z.coerce.number().int().positive()`). */
const VOLTAGE_PATTERN = /^[1-9]\d*$/;

function isStatus(value: string): value is PublisherListStatus {
  return STATUS_OPTIONS.some((option) => option.value === value);
}

const fieldClass =
  "mt-1 block w-full rounded-sm border border-slate-600 bg-slate-800 px-2 py-1.5 text-sm text-slate-100";
const labelClass = "text-sm text-slate-400";

/** The three inputs' state and the query Apply submits (null when a value is invalid). */
function useFilterFields(query: PublisherListQuery): {
  status: string;
  setStatus: (value: string) => void;
  voltage: string;
  setVoltage: (value: string) => void;
  code: string;
  setCode: (value: string) => void;
  voltageInvalid: boolean;
  toQuery: () => PublisherListQuery | null;
} {
  const [status, setStatus] = useState<string>(query.status);
  const [voltage, setVoltage] = useState<string>(
    query.batteryVoltage === undefined ? "" : String(query.batteryVoltage),
  );
  const [code, setCode] = useState<string>(query.systemCode ?? "");
  const trimmedVoltage = voltage.trim();
  const voltageInvalid = trimmedVoltage !== "" && !VOLTAGE_PATTERN.test(trimmedVoltage);
  const toQuery = (): PublisherListQuery | null => {
    if (voltageInvalid || !isStatus(status)) return null;
    const trimmedCode = code.trim();
    return {
      status,
      ...(trimmedVoltage ? { batteryVoltage: Number(trimmedVoltage) } : {}),
      ...(trimmedCode ? { systemCode: trimmedCode } : {}),
    };
  };
  return { status, setStatus, voltage, setVoltage, code, setCode, voltageInvalid, toQuery };
}

function StatusField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}): React.ReactElement {
  return (
    <label className={labelClass}>
      Status
      <select
        className={fieldClass}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {STATUS_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function VoltageField({
  value,
  onChange,
  invalid,
  hintId,
}: {
  value: string;
  onChange: (value: string) => void;
  invalid: boolean;
  hintId: string;
}): React.ReactElement {
  return (
    <label className={labelClass}>
      Battery voltage
      <input
        type="number"
        inputMode="numeric"
        min={1}
        step={1}
        className={fieldClass}
        value={value}
        aria-describedby={invalid ? hintId : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function CodeField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}): React.ReactElement {
  return (
    <label className={labelClass}>
      System code
      <input
        type="text"
        className={fieldClass}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

export default function PublisherListFilter({
  query,
  onApply,
}: PublisherListFilterProps): React.ReactElement {
  const fields = useFilterFields(query);
  const hintId = useId();

  function handleSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const next = fields.toQuery();
    if (next !== null) onApply(next);
  }

  return (
    <form
      aria-label="Filter standard systems"
      className="mt-6 flex flex-wrap items-end gap-4"
      onSubmit={handleSubmit}
    >
      <StatusField value={fields.status} onChange={fields.setStatus} />
      <VoltageField
        value={fields.voltage}
        onChange={fields.setVoltage}
        invalid={fields.voltageInvalid}
        hintId={hintId}
      />
      <CodeField value={fields.code} onChange={fields.setCode} />
      <Button type="submit" variant="secondary" size="sm" disabled={fields.voltageInvalid}>
        Apply
      </Button>
      {fields.voltageInvalid && (
        <p id={hintId} className="text-sm text-red-300">
          Battery voltage must be a whole number above 0.
        </p>
      )}
    </form>
  );
}
