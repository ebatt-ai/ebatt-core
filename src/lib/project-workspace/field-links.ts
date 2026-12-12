/**
 * EBATT-320 Sprint 3: field-links — the ordered ProjectContext summary fields.
 *
 * Each entry is one row of the ContextSummaryCard: a label, a formatter that
 * renders the field's display value (or `null` when unset, so the card shows a
 * muted "Not set"), and a deep-link builder into the owning tool carrying
 * `?projectId=` so the ProjectContextProvider activates the project on arrival
 * (spec §3/§4). Pure lib.
 *
 * EBATT-535 Sprint 4: every row names the requirement fields it displays, and
 * the card gains Application, Standards, Load profile and the five D8 sizing
 * inputs, so it covers all 13 requirement fields.
 */
import type { ProjectContext, RequirementField, SizingInputs } from "@/lib/project-context/types";
import { marginFactorToPercent } from "@/lib/calculations/shared/constants-public";

export interface FieldLink {
  label: string;
  /** EBATT-535: requirement fields this row displays ([] for non-requirement rows). */
  fields: readonly RequirementField[];
  /** Formatted display value, or null when the field is unset. */
  value: (p: ProjectContext) => string | null;
  href: (projectId: string) => string;
}

const sizingHref = (projectId: string): string =>
  `/tools/ieee-485-battery-sizing?projectId=${encodeURIComponent(projectId)}`;

const batterySearchHref = (projectId: string): string =>
  `/battery-search?projectId=${encodeURIComponent(projectId)}`;

/**
 * Substitute the ASCII hyphen-minus (U+002D) that `String(negative)` emits with
 * the typographic MINUS SIGN (U+2212) the spec's display copy requires, e.g.
 * `{min:-10,max:40}` → `"−10 to 40 °C"`. Written as a `\u` escape so the
 * codepoint is unambiguous in review — a naive `${n}` template would ship U+002D
 * and fail the byte-exact test (the EBATT-319 U+2014 copy-parity lesson).
 */
const fmtTemp = (n: number): string => String(n).replace("-", "−");

/** EBATT-535: one D8 sizing-input row. Null-safe: fixtures may omit sizingInputs (D-6). */
const sizingRow = (label: string, field: keyof SizingInputs, fmt: (n: number) => string): FieldLink => ({
  label,
  fields: [field],
  value: (p: ProjectContext): string | null => {
    const v = p.sizingInputs?.[field];
    return v != null ? fmt(v) : null;
  },
  href: sizingHref,
});

/** Ordered summary fields for the ContextSummaryCard (EBATT-320 §5 Sprint 3; EBATT-535 §3 step 4). */
export const SUMMARY_FIELDS: readonly FieldLink[] = [
  {
    label: "System voltage",
    fields: ["systemVoltageV"],
    value: (p: ProjectContext): string | null =>
      p.systemVoltageV != null ? `${p.systemVoltageV} V` : null,
    href: sizingHref,
  },
  {
    label: "Chemistry",
    fields: ["chemistryPreference"],
    value: (p: ProjectContext): string | null =>
      p.chemistryPreference ? p.chemistryPreference : null,
    href: sizingHref,
  },
  {
    label: "Backup time",
    fields: ["backupTimeMinutes"],
    value: (p: ProjectContext): string | null =>
      p.backupTimeMinutes != null ? `${p.backupTimeMinutes} min` : null,
    href: sizingHref,
  },
  {
    label: "Temperature range",
    fields: ["temperatureRangeC"],
    value: (p: ProjectContext): string | null =>
      p.temperatureRangeC != null
        ? `${fmtTemp(p.temperatureRangeC.min)} to ${fmtTemp(p.temperatureRangeC.max)} °C`
        : null,
    href: sizingHref,
  },
  {
    label: "Redundancy",
    fields: ["redundancy"],
    value: (p: ProjectContext): string | null =>
      p.redundancy != null ? p.redundancy : null,
    href: sizingHref,
  },
  {
    label: "Application",
    fields: ["application"],
    value: (p: ProjectContext): string | null => p.application ?? null,
    href: sizingHref,
  },
  {
    label: "Standards",
    fields: ["standards"],
    value: (p: ProjectContext): string | null => (p.standards?.length ? p.standards.join(", ") : null),
    href: sizingHref,
  },
  {
    label: "Load profile",
    fields: ["loadProfile"],
    value: (p: ProjectContext): string | null => {
      const n = p.loadProfile?.steps?.length ?? 0;
      return n > 0 ? `${n} step${n === 1 ? "" : "s"}` : null;
    },
    href: sizingHref,
  },
  sizingRow("Sizing temperature", "sizingTemperatureC", (n) => `${fmtTemp(n)} °C`),
  sizingRow("Aging factor", "agingFactor", (n) => String(n)),
  sizingRow("End-of-discharge voltage", "endOfDischargeVpc", (n) => `${n} V/cell`),
  sizingRow("Design margin", "designMarginFactor", (n) => `${marginFactorToPercent(n)} %`),
  sizingRow("Design life", "designLifeYears", (n) => `${n} years`),
  {
    label: "Selected battery",
    fields: [],
    value: (p: ProjectContext): string | null =>
      p.selectedBattery.batteryId != null
        ? (p.selectedBattery.snapshot?.model ?? "Selected")
        : null,
    href: batterySearchHref,
  },
];
