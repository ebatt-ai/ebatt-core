import React, { ReactNode, isValidElement } from "react";

type Tone = "ok" | "warn" | "fault" | "default";

interface ResultRow {
  label: string;
  value: string | number | ReactNode;
  suffix?: string;
  tone?: Tone;
}

interface ResultTableProps {
  rows: ResultRow[];
}

const toneClasses: Record<Tone, string> = {
  ok: "text-ok",
  warn: "text-warn",
  fault: "text-fault",
  default: "text-ink",
};

export function ResultTable({ rows }: ResultTableProps) {
  if (rows.length === 0) return null;

  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
      {rows.map((row, i) => {
        const tone = row.tone ?? "default";
        const valueNode = isValidElement(row.value) ? (
          row.value
        ) : (
          <span className="font-mono text-sm">{String(row.value)}</span>
        );

        return (
          <React.Fragment key={i}>
            <dt className="text-xs text-ink-2 font-mono uppercase tracking-wider self-center">
              {row.label}
            </dt>
            <dd className={["text-sm self-center", toneClasses[tone]].join(" ")}>
              {valueNode}
              {row.suffix && (
                <span className="text-ink-2 ml-1">{row.suffix}</span>
              )}
            </dd>
          </React.Fragment>
        );
      })}
    </dl>
  );
}
