/**
 * EBATT-534 Sprint 4 — /projects/[id] loading boundary (#963).
 *
 * Shown as soon as a Library navigation commits, while page.tsx's reads finish.
 * It sits INSIDE ./layout.tsx, which has already run the ownership gate, so an
 * unknown id is still a real 404 — this boundary cannot stream a 200 ahead of
 * notFound() (RA-534a guards that on the preview).
 */
export default function ProjectLoading(): React.ReactElement {
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="project-page-loading"
      className="max-w-3xl mx-auto p-6 space-y-6"
    >
      <p className="text-sm text-slate-400">Opening project…</p>
      <div aria-hidden="true" className="space-y-3 animate-pulse">
        <div className="h-7 w-2/3 rounded bg-slate-700/50" />
        <div className="h-4 w-1/3 rounded bg-slate-700/40" />
        <div className="h-40 rounded bg-slate-800/60" />
      </div>
    </div>
  );
}
