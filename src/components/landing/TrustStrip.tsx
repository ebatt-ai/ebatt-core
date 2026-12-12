import React from "react";

interface TrustStripProps {
  className?: string;
}

const cells = [
  {
    code: "IEEE 485-2020",
    descriptor: "Stationary lead-acid sizing",
    abbr: "Institute of Electrical and Electronics Engineers — Recommended Practice for Sizing Lead-Acid Batteries for Stationary Applications, 2020 revision",
  },
  {
    code: "EN 50272-2",
    descriptor: "Ventilation + safety",
    abbr: "European Norm 50272-2 — Safety requirements for secondary batteries and battery installations",
  },
  {
    code: "IEC 62485-2",
    descriptor: "Industrial battery safety",
    abbr: "International Electrotechnical Commission 62485-2 — Safety requirements for secondary batteries and battery installations",
  },
] as const;

export function TrustStrip({ className = "" }: TrustStripProps) {
  return (
    <div
      className={`flex flex-col sm:flex-row items-start sm:items-center gap-6 sm:gap-0 ${className}`}
      role="list"
      aria-label="Compliance standards"
    >
      {cells.map((cell, i) => (
        <div
          key={cell.code}
          className={[
            "flex flex-col gap-1 sm:px-6 sm:flex-1",
            i > 0 ? "sm:border-l sm:border-rim-hair" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          role="listitem"
        >
          <abbr
            title={cell.abbr}
            className="font-mono text-ink-bright text-base no-underline cursor-help"
          >
            {cell.code}
          </abbr>
          <div className="text-ink-2 text-xs">{cell.descriptor}</div>
        </div>
      ))}
    </div>
  );
}
