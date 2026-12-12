"use client";
/**
 * DISTSWUI (EBATT-631): the studio's DC distribution topology, outside FormState (a form field would re-run the
 * metered auto-update, useLayoutGeneration.ts:839-865, and miss the EBATT-605 keep, mode-scene-cache.ts:95).
 * Holds the editors' draft and the last valid (effective) topology; restores it once on reopen unless the EBATT-612
 * hold is set or a draft exists; carries the effective topology into every layout write (DP-B (a)); and saves it
 * alone through the same debounced queue, on the newest queued selection (the provider coalesces patches by key).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BomLineItem } from "@/lib/3d/bom-lines";
import { distributionBomLines } from "@/lib/distribution/topology-bom";
import { STARTER_TOPOLOGY, topologyIssues } from "@/lib/distribution/topology-starter";
import { distributionTopologySchema, type DistributionTopology } from "@/lib/distribution/topology-schema";
import type { ProjectContext, ProjectContextPatch } from "@/lib/project-context/types";
import {
  carryDistribution, storedDistributionOf, topologySavePatch, type TopologySaveState,
} from "./studio-selection-distribution";

type OnSettled = (ok: boolean) => void;

/** What the Distribution tab and the studio's layout writes read from useStudioDistribution. */
export interface StudioDistribution {
  draft: DistributionTopology | null;          // what the editors show; null = no topology
  effective: DistributionTopology | null;      // the last schema-valid draft (parse output); null without a draft
  issues: Readonly<Record<string, string[]>>;  // topologyIssues(draft); {} when valid or absent
  bomLines: BomLineItem[];                     // distributionBomLines(effective); [] without one
  saveState: TopologySaveState;
  start: () => void;                           // draft = STARTER_TOPOLOGY
  edit: (t: DistributionTopology) => void;     // the editors' onChange
  remove: () => void;                          // draft = null (effective follows)
  carry: (patch: ProjectContextPatch | null) => ProjectContextPatch | null;  // onSaveClick's patch
  queue: (patch: ProjectContextPatch, onSettled?: OnSettled) => void;      // patchLayout's send
  saveTopology: () => void;
}

/** The studio state useStudioDistribution reads: the open project, the provider's debounced PATCH, the hold. */
export interface StudioDistributionArgs {
  project: ProjectContext | null;
  patchContextDebounced: (patch: ProjectContextPatch, onSettled?: OnSettled) => void;
  holdRef: { readonly current: unknown };      // saveNowRef: set ⇒ nothing is restored over the screen
}

/** The studio's distribution topology: draft and effective state, reopen restore, carriage and Save topology. */
export function useStudioDistribution(
  { project, patchContextDebounced, holdRef }: StudioDistributionArgs,
): StudioDistribution {
  const [draft, setDraft] = useState<DistributionTopology | null>(null);
  const [lastValid, setLastValid] = useState<DistributionTopology | null>(null);
  const [saveState, setSaveState] = useState<TopologySaveState>("idle");
  const effective = draft === null ? null : lastValid;
  const effectiveRef = useRef(effective);
  effectiveRef.current = effective;   // read at send time, so callbacks stay stable (useLayoutGeneration.ts:238 pattern)
  const queuedRef = useRef<unknown>(undefined);           // the newest unsettled queued selection (J3)
  const restoredRef = useRef(false);
  const saveSeqRef = useRef(0);   // bumped by edit/remove/save: only the newest save's settle may set saved/failed

  const edit = useCallback((t: DistributionTopology): void => {
    setDraft(t);
    saveSeqRef.current += 1;
    setSaveState("idle");                                 // "saved" never describes a later draft
    const parsed = distributionTopologySchema.safeParse(t);
    if (parsed.success) setLastValid(parsed.data);
  }, []);
  const start = useCallback((): void => edit(STARTER_TOPOLOGY), [edit]);
  const remove = useCallback((): void => { setDraft(null); saveSeqRef.current += 1; setSaveState("idle"); }, []);

  // Reopen: once, for the first project seen; the use3DHydration.ts:177-182 rule (the screen wins).
  useEffect(() => {
    if (restoredRef.current || !project) return;
    restoredRef.current = true;
    if (holdRef.current || draft !== null) return;
    const stored = storedDistributionOf(project.studioSelection);
    if (stored) { setDraft(stored); setLastValid(stored); }
  }, [project, draft, holdRef]);

  const carry = useCallback((p: ProjectContextPatch | null): ProjectContextPatch | null =>
    (p === null ? null : carryDistribution(p, effectiveRef.current)), []);
  const queue = useCallback((patch: ProjectContextPatch, onSettled?: OnSettled): void => {
    const out = carryDistribution(patch, effectiveRef.current);
    const sent = out.studioSelection;
    if (sent != null) queuedRef.current = sent;
    patchContextDebounced(out, (ok) => {
      if (queuedRef.current === sent) queuedRef.current = undefined;   // settled: the provider's copy is current
      onSettled?.(ok);
    });
  }, [patchContextDebounced]);
  const saveTopology = useCallback((): void => {
    const seq = ++saveSeqRef.current;
    if (!project) { setSaveState("no-project"); return; }
    const patch = topologySavePatch(queuedRef.current ?? project.studioSelection, effectiveRef.current);
    if (!patch) { setSaveState("no-selection"); return; }
    setSaveState("saving");
    queue(patch, (ok) => { if (saveSeqRef.current === seq) setSaveState(ok ? "saved" : "failed"); });
  }, [project, queue]);

  const issues = useMemo((): Readonly<Record<string, string[]>> => (draft === null ? {} : topologyIssues(draft)), [draft]);
  const bomLines = useMemo((): BomLineItem[] => (effective === null ? [] : distributionBomLines(effective)), [effective]);
  return { draft, effective, issues, bomLines, saveState, start, edit, remove, carry, queue, saveTopology };
}
