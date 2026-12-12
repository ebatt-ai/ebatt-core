import React, { ReactNode } from "react";
import { Plate } from "./Plate";
import { Kicker } from "./Kicker";

type Status = "ok" | "warn" | "fault" | "idle";

interface ToolCardShellProps {
  toolName: string;
  status?: Status;
  children: ReactNode;
  actions?: ReactNode;
  kicker?: string;
  testIdPrefix?: string;
  as?: "section" | "div";
}

const stripeColors: Record<Status, string> = {
  ok: "bg-ok",
  warn: "bg-warn",
  fault: "bg-fault",
  idle: "bg-idle",
};

export function ToolCardShell({
  toolName,
  status,
  children,
  actions,
  kicker,
  testIdPrefix,
  as: Tag = "div",
}: ToolCardShellProps) {
  return (
    <Tag data-testid={testIdPrefix ? `${testIdPrefix}-shell` : undefined}>
      <Plate level={1}>
        {status && (
          <div
            className={["h-0.5 w-full", stripeColors[status]].join(" ")}
            aria-hidden="true"
          />
        )}
        <div className="p-4">
          {kicker && (
            <div className="mb-2">
              <Kicker color="rim">{kicker}</Kicker>
            </div>
          )}
          <div className="sr-only">{toolName}</div>
          {children}
        </div>
        {actions && (
          <div className="border-t border-rim-hair px-4 py-3">{actions}</div>
        )}
      </Plate>
    </Tag>
  );
}
