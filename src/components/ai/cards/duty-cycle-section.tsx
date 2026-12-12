"use client";

import React from "react";

/** One row of the duty cycle the tool sized from (`dutyCycle` echo). */
export interface CalcDutyCycleStep {
  description: string;
  startTime: number;
  endTime: number;
  currentA: number;
}

/** One momentary load the tool placed at its own start minute. */
export interface CalcMomentaryEvent {
  label: string;
  amps: number;
  startMinute: number;
  durationSeconds: number;
}

/** The duty-cycle fields the tool echoes into its result card. */
export interface DutyCycleCardData {
  dutyCycle?: CalcDutyCycleStep[];
  momentaryEvents?: CalcMomentaryEvent[];
  loadSource?: "profile" | "scalar";
  /** Hours, carried from the tool result for the footer. */
  totalDurationHours?: number;
  avgCurrentA?: number;
}

/** At most one decimal place for every current the card prints. Display only:
 *  the tool result keeps full precision (`calculation-tools.ts:267`). A trailing
 *  `.0` is dropped so an integer current keeps today's `200 A` rendering. */
function formatAmps(value: number): string {
  return `${Number(value.toFixed(1))} A`;
}

/**
 * True when a description is only the step's own minute window, e.g. "0-1min",
 * "0-1 min" or "0–1min" on a 0–1 step. An extracted period step's label is
 * `${start}-${end}min` (`load-bridge.ts:132`), which restates the range the row
 * already prints. A label for a different window, or a compound label, is kept.
 */
function isWindowEcho(description: string, startTime: number, endTime: number): boolean {
  const window = /^(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*min(?:ute)?s?$/i.exec(
    description.trim(),
  );
  return window !== null
    && Number(window[1]) === startTime
    && Number(window[2]) === endTime;
}

/**
 * EBATT-962 Sprint 2: the card states the duty cycle the tool modelled — every
 * step the sizing used, each momentary load at its own minute (scalar path
 * only: on the profile path the events are not sized and are not shown), where
 * the load came from, and the autonomy/average footer. Returns `null` for data that
 * carries neither a duty cycle nor events, so every other card (and the VRLA
 * golden fixture) renders unchanged.
 */
export function DutyCycleSection({ data }: { data: DutyCycleCardData }): React.ReactElement | null {
  const steps = data.dutyCycle ?? [];
  // On the profile path the profile is the sizing source and `momentaryEvents`
  // is not sized (SPEC §7), so listing them here would claim a load the
  // calculation never modelled. The tool still echoes them; skip the display.
  const events = data.loadSource === "profile" ? [] : (data.momentaryEvents ?? []);
  if (steps.length === 0 && events.length === 0) return null;

  const footerParts: string[] = [];
  if (data.totalDurationHours !== undefined) footerParts.push(`autonomy ${data.totalDurationHours} h`);
  if (data.avgCurrentA !== undefined) footerParts.push(`average ${formatAmps(data.avgCurrentA)}`);

  return (
    <div
      data-testid="duty-cycle-section"
      className="rounded-md border border-[--ink-2]/30 bg-[--bg-near] px-3 py-2"
    >
      <p className="text-xs font-semibold text-[--ink-2] uppercase tracking-wide">Duty cycle modelled</p>
      <p className="mt-1 text-xs text-[--ink-2]">
        {data.loadSource === "profile"
          ? "Sized from the project's saved load profile."
          : "Built from the values you gave."}
      </p>
      <ul className="mt-2 space-y-1">
        {steps.map((s, i) => (
          <li key={i} data-testid="duty-cycle-step" className="flex items-baseline gap-2 text-xs">
            <span className="font-mono text-[--ink]">
              {s.startTime}–{s.endTime} min
            </span>
            <span className="font-mono text-[--rim]">{formatAmps(s.currentA)}</span>
            {!isWindowEcho(s.description, s.startTime, s.endTime) && (
              <span className="text-[--ink-2]">{s.description}</span>
            )}
          </li>
        ))}
      </ul>
      {events.map((e, i) => (
        <p key={i} data-testid="duty-cycle-event" className="mt-1 text-xs text-[--ink-2]">
          {e.label} — {formatAmps(e.amps)} at minute {e.startMinute} for {e.durationSeconds / 60} min
        </p>
      ))}
      {footerParts.length > 0 && (
        <p data-testid="duty-cycle-footer" className="mt-1 text-xs text-[--ink-2]">
          Every step the sizing used; {footerParts.join("; ")}.
        </p>
      )}
    </div>
  );
}
