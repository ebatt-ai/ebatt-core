import React from "react";

type PillStatus = "ok" | "warn" | "fault" | "idle";

interface PillProps {
  status: PillStatus;
  label: string;
}

const dotClasses: Record<PillStatus, string> = {
  ok: "bg-ok",
  warn: "bg-warn",
  fault: "bg-fault",
  idle: "bg-idle",
};

export function Pill({ status, label }: PillProps) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className={[
          "inline-block w-[5px] h-[5px] rounded-full shrink-0",
          dotClasses[status],
        ].join(" ")}
        aria-hidden="true"
      />
      <span className="font-mono text-xs text-ink-2 uppercase tracking-wider">
        {label}
      </span>
    </span>
  );
}
