"use client";

/**
 * /battery-search's design-life minimum (EBATT-526; ADR-0009 §Decision.1).
 *
 * The app's ONLY producer of a user-confirmed requirement: typing a minimum here
 * and pressing Search is the confirmation. It never emits `template_seeded`.
 * A minimum pre-filled from the project (EBATT-548 D-3) arrives PENDING: it is
 * shown with no strength chosen and is sent only after the user picks Preference
 * or Requirement or edits it. A value nobody confirmed here is never relabelled
 * user-confirmed (spec EBATT-526 §2.2 D5; ADR-0009 guard 1).
 *
 * No element's text is exactly "Design life": EBATT-524's tests assert none is
 * (the retired score bar's label; battery-search-guidance.test.tsx:254).
 */
import React from "react";
import type { DesignLifeRequirement } from "@/lib/batteries/design-life-schemas";

export type DesignLifeStrength = "soft" | "hard";

const STRENGTHS: ReadonlyArray<{ value: DesignLifeStrength; label: string; effect: string }> = [
  { value: "soft", label: "Preference", effect: "Batteries not shown to meet it rank after those that do." },
  { value: "hard", label: "Requirement", effect: "Batteries not shown to meet it are excluded, each with its reason." },
];

/**
 * The request body field, or `undefined` for a blank minimum (the client then
 * drops the key with its other undefined values in `BatterySearchClient`'s
 * `handleSearch`). A non-integer is sent as typed so the API's 400 reaches the
 * user — never silently discarded here.
 */
export function toDesignLifeRequirement(
  minimumYears: string,
  strength: DesignLifeStrength,
): DesignLifeRequirement | undefined {
  if (minimumYears.trim() === "") return undefined;
  return {
    minimumYears: Number(minimumYears),
    provenance: strength === "hard" ? "user_confirmed_hard" : "user_confirmed_soft",
  };
}

export interface DesignLifeRequirementFieldProps {
  minimumYears: string;
  strength: DesignLifeStrength;
  onMinimumYearsChange: (value: string) => void;
  onStrengthChange: (value: DesignLifeStrength) => void;
  disabled: boolean;
  /** The page's `INPUT_CLASS`, passed in so the class string exists once. */
  inputClassName: string;
  /** EBATT-548 (D-3): the minimum came from the project and is not yet confirmed here. */
  pendingFromProject?: boolean;
}

export default function DesignLifeRequirementField({
  minimumYears,
  strength,
  onMinimumYearsChange,
  onStrengthChange,
  disabled,
  inputClassName,
  pendingFromProject,
}: DesignLifeRequirementFieldProps): React.ReactElement {
  const blank = minimumYears.trim() === "";
  const pending = pendingFromProject === true && !blank;
  const active = STRENGTHS.find((s) => s.value === strength) ?? STRENGTHS[0];
  return (
    <div>
      <label htmlFor="design-life-minimum" className="block text-xs text-slate-400 mb-1">
        Minimum design life (years)
      </label>
      <input
        id="design-life-minimum" type="number" min={1} step={1} value={minimumYears}
        onChange={(e) => onMinimumYearsChange(e.target.value)} placeholder="Optional"
        disabled={disabled} className={inputClassName}
      />
      <div className="mt-2 flex gap-2">
        {STRENGTHS.map((s) => (
          <button
            key={s.value} type="button" aria-pressed={!pending && strength === s.value}
            disabled={disabled || blank} onClick={() => onStrengthChange(s.value)}
            className={`flex-1 rounded px-2 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
              !pending && strength === s.value ? "bg-blue-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>
      {pending ? (
        <p data-testid="design-life-pending" className="mt-1 text-xs text-amber-300">
          From the project. Not applied to this search until you choose Preference or Requirement.
        </p>
      ) : (
        !blank && <p className="mt-1 text-xs text-slate-500">{active.effect}</p>
      )}
    </div>
  );
}
