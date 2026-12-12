"use client";
/**
 * DISTSWUI (EBATT-631): the Distribution & Switching tab body. It mounts DISTSWEDIT's editors and SLD preview on the
 * state useStudioDistribution holds. The preview shows the effective (last valid) topology; Save topology is
 * disabled while the draft has issues (an invalid draft is never carried or saved).
 */
import {
  DISTRIBUTION_STALE_NOTE, DISTRIBUTION_TAB_NOTE, DISTRIBUTION_TAB_TITLE, REMOVE_TOPOLOGY, SAVE_TOPOLOGY, START_TOPOLOGY,
} from "@/lib/distribution/topology-edit";
import { TOPOLOGY_SAVE_TEXT } from "../studio-selection-distribution";
import type { StudioDistribution } from "../use-studio-distribution";
import { DistributionSldPreview } from "./DistributionSldPreview";
import { TopologyBusesEditor } from "./TopologyBusesEditor";
import { TopologyLinksEditor } from "./TopologyLinksEditor";
import { useDistributionCatalogue } from "./use-distribution-catalogue";

const NOTE = "text-xs text-slate-400";
const BUTTON = "rounded-lg bg-slate-800 px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-700 disabled:opacity-50";

export function DistributionTab({ dist }: { dist: StudioDistribution }): React.ReactElement {
  const catalogue = useDistributionCatalogue();           // one per tab (use-distribution-catalogue.ts:17-18)
  const invalid = Object.keys(dist.issues).length > 0;
  const editor = dist.draft && { topology: dist.draft, issues: dist.issues, catalogue, onChange: dist.edit };
  return (
    <section data-testid="dist-tab" className="space-y-4">
      <h2 className="text-sm font-medium text-slate-200">{DISTRIBUTION_TAB_TITLE}</h2>
      <p data-testid="dist-tab-note" className={NOTE}>{DISTRIBUTION_TAB_NOTE}</p>
      {editor ? (
        <>
          <TopologyBusesEditor {...editor} />
          <TopologyLinksEditor {...editor} />
          {dist.issues[""] && <p className={NOTE}>{dist.issues[""].join("; ")}</p>}
          <button type="button" data-testid="dist-tab-remove" className={BUTTON} onClick={dist.remove}>{REMOVE_TOPOLOGY}</button>
        </>
      ) : (
        <button type="button" data-testid="dist-tab-start" className={BUTTON} onClick={dist.start}>{START_TOPOLOGY}</button>
      )}
      {invalid && <p data-testid="dist-tab-stale" className="text-xs text-amber-300">{DISTRIBUTION_STALE_NOTE}</p>}
      {dist.effective && <DistributionSldPreview topology={dist.effective} />}
      <button type="button" data-testid="dist-tab-save" className={BUTTON} onClick={dist.saveTopology}
        disabled={invalid || dist.saveState === "saving"}>{SAVE_TOPOLOGY}</button>
      {dist.saveState !== "idle" && (
        <p data-testid="dist-tab-save-state" role="status" className={NOTE}>{TOPOLOGY_SAVE_TEXT[dist.saveState]}</p>
      )}
    </section>
  );
}
