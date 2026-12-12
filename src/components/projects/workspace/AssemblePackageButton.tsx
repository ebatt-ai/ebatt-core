'use client';

/**
 * EBATT-547 (P15, PRD D6, #1135): the project page's one "Assemble project package"
 * action, mounted in the E6 PackageBuilderPanel. The dialog lists the E6 checklist slots
 * the package includes and those missing (computePackageChecklist over the page's
 * documents and the panel's N/A marks) and states the cost. Opening it sends no request;
 * only the confirm button POSTs /api/v1/projects/{id}/package, which charges after the
 * package is filed. Its id, ASSEMBLE_PACKAGE_ANCHOR, is also the URL fragment that opens
 * the dialog (EBATT-551): E6's primary action links to it.
 *
 * The spec's single component body is split into DialogShell / DoneView / ConfirmView / requestAssembly
 * to meet the 50-line function cap; rendered text, roles, ids and labels are unchanged
 * (J9 selects on them).
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import type { DocumentsCardRow } from '@/lib/doc-register/queries';
import { computePackageChecklist } from '@/lib/project-workspace/package-checklist';
import { CREDIT_COSTS } from '@/lib/credits/types';
import { ASSEMBLE_PACKAGE_ANCHOR } from '@/lib/project-workspace/phase-model';
import { useTenantBrand } from '@/components/layout/TenantBrandProvider';
import { siteSettingsOf } from '@/lib/tenant/site-settings';
// Type-only: project-package.ts pulls D1 and pdf-lib code, which must not reach the client.
import type { ProjectPackageResult } from '@/lib/packages/project-package';

export interface AssemblePackageButtonProps {
  projectId: string;
  /** The panel's documents (ProjectPageClient's `documents`, the 50 most recent). */
  documents: DocumentsCardRow[];
  /** PackageBuilderPanel's N/A slot keys (`dismissed`). */
  notApplicable: ReadonlySet<string>;
}

type Phase =
  | { kind: 'closed' }
  | { kind: 'confirm'; error?: string; short?: boolean }
  | { kind: 'busy' }
  | { kind: 'done'; pkg: ProjectPackageResult };

const NETWORK_ERROR = 'The request did not complete. Check the Documents list before trying again.';

/** POSTs the assembly and maps the response (or a rejected fetch) to the next dialog phase. */
async function requestAssembly(projectId: string, notApplicable: ReadonlySet<string>): Promise<Phase> {
  try {
    const res = await fetch(`/api/v1/projects/${encodeURIComponent(projectId)}/package`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notApplicable: [...notApplicable] }),
    });
    const body = (await res.json().catch(() => null)) as {
      result?: ProjectPackageResult;
      error?: { message?: string };
    } | null;
    if (res.ok && body?.result) return { kind: 'done', pkg: body.result };
    return { kind: 'confirm', short: res.status === 402, error: body?.error?.message ?? `Assembly failed (${res.status}).` };
  } catch {
    // Network failure: the POST may or may not have landed, so point the user at the Documents list.
    return { kind: 'confirm', error: NETWORK_ERROR };
  }
}

/** Escape closes the dialog while `active` (open and not busy). */
function useEscapeToClose(active: boolean, onClose: () => void): void {
  React.useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active, onClose]);
}

const ANCHOR_HASH = `#${ASSEMBLE_PACKAGE_ANCHOR}`;

/**
 * Opens the dialog when the URL fragment names this button: once on mount (a link from another
 * page, or a reload) and on every `hashchange` (NextStepHint's same-page link). EBATT-551, D4.
 */
function useOpenOnAnchor(open: () => void): void {
  React.useEffect(() => {
    const openIfNamed = (): void => {
      if (window.location.hash === ANCHOR_HASH) open();
    };
    openIfNamed();
    window.addEventListener('hashchange', openIfNamed);
    return () => window.removeEventListener('hashchange', openIfNamed);
  }, [open]);
}

/** Drops the fragment, so the same link opens the dialog again. Keeps Next's history state. */
function clearAnchor(): void {
  if (window.location.hash !== ANCHOR_HASH) return;
  window.history.replaceState(
    window.history.state,
    '',
    `${window.location.pathname}${window.location.search}`,
  );
}

interface DialogControl {
  phase: Phase;
  setPhase: React.Dispatch<React.SetStateAction<Phase>>;
  open: () => void;
  close: () => void;
}

/** The dialog phase and the opener/closer shared by the button, the deep link and Escape. */
function useDialogControl(): DialogControl {
  const [phase, setPhase] = React.useState<Phase>({ kind: 'closed' });
  // Only a closed dialog opens: a fragment arriving mid-assembly must not reset it.
  const open = React.useCallback(
    (): void => setPhase((p) => (p.kind === 'closed' ? { kind: 'confirm' } : p)),
    [],
  );
  const close = React.useCallback((): void => {
    clearAnchor();
    setPhase({ kind: 'closed' });
  }, []);
  useOpenOnAnchor(open);
  return { phase, setPhase, open, close };
}

/** Slot labels the package includes and those still missing (N/A slots are in neither). */
function slotLabels(
  documents: DocumentsCardRow[],
  notApplicable: ReadonlySet<string>,
): { included: string[]; missing: string[] } {
  const rows = computePackageChecklist(documents, notApplicable);
  const labels = (states: string[]): string[] =>
    rows.filter((r) => states.includes(r.state)).map((r) => r.slot.label);
  return { included: labels(['generated', 'uploaded']), missing: labels(['missing', 'vendor-pending']) };
}

export default function AssemblePackageButton({
  projectId,
  documents,
  notApplicable,
}: AssemblePackageButtonProps): React.ReactElement {
  const router = useRouter();
  const { phase, setPhase, open, close } = useDialogControl();
  // EBATT-899 (BS-UI): on a waived site the package is free and there is no /credits to visit.
  const waived = siteSettingsOf(useTenantBrand()).creditsWaived;
  const cost = CREDIT_COSTS.project_package;
  const { included, missing } = slotLabels(documents, notApplicable);
  const busy = phase.kind === 'busy';

  useEscapeToClose(phase.kind !== 'closed' && !busy, close);

  async function assemble(): Promise<void> {
    setPhase({ kind: 'busy' });
    const next = await requestAssembly(projectId, notApplicable);
    setPhase(next);
    if (next.kind === 'done') router.refresh();
  }

  return (
    <>
      <button type="button" id={ASSEMBLE_PACKAGE_ANCHOR} onClick={open}
        className="inline-flex items-center rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20">
        Assemble project package
      </button>
      {phase.kind !== 'closed' && (
        <DialogShell>
          {phase.kind === 'done' ? (
            <DoneView pkg={phase.pkg} waived={waived} onClose={close} />
          ) : (
            <ConfirmView
              cost={cost}
              waived={waived}
              included={included}
              missing={missing}
              error={phase.kind === 'confirm' ? phase.error : undefined}
              short={phase.kind === 'confirm' && phase.short === true}
              busy={busy}
              projectId={projectId}
              onConfirm={assemble}
              onCancel={close}
            />
          )}
        </DialogShell>
      )}
    </>
  );
}

function DialogShell({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="assemble-package-heading"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-lg space-y-3 rounded-lg border border-slate-700 bg-slate-900 p-5 text-sm text-slate-200">
        <h2 id="assemble-package-heading" className="text-base font-semibold">Assemble project package</h2>
        {children}
      </div>
    </div>
  );
}

function DoneView({ pkg, waived, onClose }: { pkg: ProjectPackageResult; waived: boolean; onClose: () => void }): React.ReactElement {
  const n = pkg.skipped.length;
  return (
    <>
      <p role="status">
        {`Project package assembled: ${pkg.pageCount} ${pkg.pageCount === 1 ? 'page' : 'pages'}, filed as ${pkg.docNumber}. ${waived ? 'No charge on this site.' : `${pkg.creditsDeducted} credits charged.`}`}
        {n > 0 &&
          ` ${n} filed ${n === 1 ? 'document' : 'documents'} could not be merged; the cover sheet lists ${n === 1 ? 'it' : 'them'}.`}
      </p>
      <div className="flex gap-2">
        <a href={pkg.downloadUrl} target="_blank" rel="noopener noreferrer" className="text-emerald-400 hover:underline">Open the package</a>
        <button type="button" onClick={onClose} className="text-slate-300">Close</button>
      </div>
    </>
  );
}

interface ConfirmViewProps {
  cost: number;
  waived: boolean;
  included: string[];
  missing: string[];
  error: string | undefined;
  short: boolean;
  busy: boolean;
  projectId: string;
  onConfirm: () => void;
  onCancel: () => void;
}

function ConfirmView({
  cost, waived, included, missing, error, short, busy, projectId, onConfirm, onCancel,
}: ConfirmViewProps): React.ReactElement {
  return (
    <>
      <p>{waived
        ? 'Every filed PDF is merged behind a cover sheet that lists what is included and what is missing. No charge on this site.'
        : `Every filed PDF is merged behind a cover sheet that lists what is included and what is missing. Assembling costs ${cost} credits, charged only after the package is filed.`}</p>
      <SlotList title="Included" labels={included}
        empty="No deliverables are filed yet. The package will be the cover sheet alone." />
      <SlotList title="Missing" labels={missing} empty="Nothing is missing." />
      {error && (
        <p role="alert" className="text-red-400">
          {error}{' '}
          {short && !waived && (
            <a href={`/credits?returnTo=${encodeURIComponent(`/projects/${projectId}`)}`} className="underline">Buy credits</a>
          )}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={onConfirm} disabled={busy} className="rounded-md border border-emerald-500/40 px-3 py-1.5 text-emerald-300 disabled:opacity-60">
          {busy ? 'Assembling…' : waived ? 'Assemble from what is saved · No charge on this site' : `Assemble from what is saved · ${cost} credits`}
        </button>
        <button type="button" onClick={onCancel} disabled={busy} className="rounded-md border border-slate-700 px-3 py-1.5 text-slate-300 disabled:opacity-60">
          Cancel
        </button>
      </div>
    </>
  );
}

function SlotList({ title, labels, empty }: { title: string; labels: string[]; empty: string }): React.ReactElement {
  return (
    <section>
      <h3 className="font-medium">{`${title} (${labels.length})`}</h3>
      {labels.length === 0 ? <p className="text-slate-400">{empty}</p> : (
        <ul className="list-disc pl-5 text-slate-300">{labels.map((l) => <li key={l}>{l}</li>)}</ul>
      )}
    </section>
  );
}
