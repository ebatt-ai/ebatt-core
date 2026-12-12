import React, { ReactNode, KeyboardEvent, useRef } from "react";
import { Check } from "lucide-react";
import { Plate } from "./Plate";

type SectionStatus = "complete" | "current" | "pending";

export interface CalcSection {
  id: string;
  label: string;
  status: SectionStatus;
}

interface CalculatorShellProps {
  title: string;
  standard?: string;
  sections: CalcSection[];
  currentSectionId: string;
  onSectionChange: (id: string) => void;
  rightPanel?: ReactNode;
  children: ReactNode;
}

const statusText: Record<SectionStatus, string> = {
  complete: "text-ok",
  current: "text-rim",
  pending: "text-ink-3",
};

export function CalculatorShell({
  title,
  standard,
  sections,
  currentSectionId,
  onSectionChange,
  rightPanel,
  children,
}: CalculatorShellProps) {
  const railRef = useRef<HTMLElement>(null);

  function handleRailKeyDown(
    e: KeyboardEvent<HTMLButtonElement>,
    idx: number,
  ): void {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const buttons =
      railRef.current?.querySelectorAll<HTMLButtonElement>(
        "[data-rail-item]",
      );
    if (!buttons) return;
    const target =
      e.key === "ArrowDown" ? buttons[idx + 1] : buttons[idx - 1];
    target?.focus();
  }

  return (
    <div className="flex flex-col min-h-screen">
      <header className="px-4 py-3 border-b border-rim-hair shrink-0">
        <h1 className="font-display text-ink-bright text-lg leading-tight">
          {title}
        </h1>
        {standard && (
          <span className="font-mono text-xs text-ink-3 uppercase tracking-wider">
            {standard}
          </span>
        )}
      </header>

      <div className="flex flex-1 flex-col md:flex-row overflow-y-auto md:overflow-hidden">
        {/* Section rail — wraps on mobile so every section stays visible (#239 D1), vertical on md+ */}
        <nav
          ref={railRef}
          aria-label="Calculator sections"
          className="flex flex-row flex-wrap overflow-x-auto shrink-0 border-b border-rim-hair md:flex-col md:flex-nowrap md:w-52 md:overflow-y-auto md:border-b-0 md:border-r md:border-rim-hair"
        >
          {sections.map((section, idx) => (
            <button
              key={section.id}
              type="button"
              data-rail-item="true"
              data-status={section.status}
              aria-current={
                section.id === currentSectionId ? "step" : undefined
              }
              onClick={() => onSectionChange(section.id)}
              onKeyDown={(e) => handleRailKeyDown(e, idx)}
              className={[
                "flex items-center gap-2 px-3 py-2 text-sm text-left max-w-full md:w-full min-h-11 shrink-0 transition-colors",
                "focus-visible:ring-2 focus-visible:ring-rim focus-visible:ring-offset-2 focus-visible:outline-none",
                statusText[section.status],
                section.status === "current"
                  ? "border-l-2 border-rim pl-2"
                  : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              {section.status === "complete" ? (
                <Check
                  size={14}
                  aria-hidden="true"
                  className="shrink-0"
                />
              ) : (
                <span className="w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{section.label}</span>
            </button>
          ))}
        </nav>

        {/* Main content */}
        <main className="flex-1 p-4 min-w-0 md:overflow-auto">{children}</main>

        {/* Right panel */}
        {rightPanel && (
          <aside className="shrink-0 p-4 md:w-72 border-t border-rim-hair md:border-t-0 md:border-l md:border-rim-hair">
            <Plate level={2} accent="rim">
              <div className="p-4">{rightPanel}</div>
            </Plate>
          </aside>
        )}
      </div>
    </div>
  );
}
