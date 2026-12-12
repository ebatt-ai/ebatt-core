"use client";
/**
 * EBATT-628 (UNIFIED) Sprint 6: the studio sidebar's tab rail and Outputs section, extracted from
 * RoomLayout3DClient.tsx (the EBATT-251 rail and the box around LayoutResultsPanel). A tab is one STUDIO_SIDEBAR_TABS
 * entry; DISTSWUI (EBATT-631) registers "Distribution", titled "Distribution & Switching", there.
 *
 * The rail markup is byte-identical to the inline version it replaces (same classes, no `type` attribute, same
 * button text), so SSR HTML and the `getByRole("button", { name: "Design" | "Safety" })` locators are unchanged.
 */
import { DesignInputSection } from "./DesignFormPanel";
// DISTSWUI (EBATT-631, D1): topology-starter, not topology-edit, so the editor operations stay out of the eager graph.
import { DISTRIBUTION_TAB_TITLE } from "@/lib/distribution/topology-starter";

export const STUDIO_SIDEBAR_TABS = [
  { id: "design", label: "Design" },
  { id: "safety", label: "Safety" },
  { id: "distribution", label: "Distribution", title: DISTRIBUTION_TAB_TITLE }, // F1 (a): one line at 1280 × 800
] as const;
export type StudioSidebarTab = (typeof STUDIO_SIDEBAR_TABS)[number]["id"];

const TAB_BASE = "flex-1 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors";
const TAB_ACTIVE = "bg-emerald-600 text-white";
const TAB_IDLE = "bg-slate-800 text-slate-400 hover:text-slate-200";

/** The rail: one button per STUDIO_SIDEBAR_TABS entry, in list order; only an entry with a `title` renders one. */
export function StudioSidebarTabs({ tab, onTab }: {
  tab: StudioSidebarTab; onTab: (t: StudioSidebarTab) => void;
}): React.ReactElement {
  return (
    <div className="flex gap-2">
      {STUDIO_SIDEBAR_TABS.map((t) => (
        <button
          key={t.id}
          onClick={() => onTab(t.id)}
          className={`${TAB_BASE} ${tab === t.id ? TAB_ACTIVE : TAB_IDLE}`}
          title={"title" in t ? t.title : undefined}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export const OUTPUTS_TITLE = "Outputs";
/** Claim ↔ Effect: BOM renders below the canvas once a layout is applied (RoomLayout3DClient.tsx bom-outputs);
 *  DrawingsPanel renders there only with a project and a non-empty scene. */
export const OUTPUTS_POINTER =
  "Generated candidates appear here. The bill of materials appears below the 3D view, and so do the drawings when a project is open.";

/** The Outputs box (DesignInputSection chrome): a static pointer line, then the candidate cards passed as children. */
export function StudioOutputsSection({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <DesignInputSection title={OUTPUTS_TITLE} testId="studio-section-outputs">
      <p className="text-xs text-slate-500">{OUTPUTS_POINTER}</p>
      {children}
    </DesignInputSection>
  );
}
