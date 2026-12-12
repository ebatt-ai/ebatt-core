"use client";

/**
 * EBATT-534 Sprint 4 — /projects/[id] error boundary (#963).
 *
 * Catches a render failure of the project page (for example a
 * getPackagesByProject rejection, which still fails the render by design —
 * project-page-parallel-reads.test.ts T5). The gate in ./layout.tsx is ABOVE
 * this boundary: redirect()/notFound() there never reach it.
 */
import { startTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

/** Same predicate as src/app/error.tsx:9-15. */
function isChunkLoadError(error: Error): boolean {
  return (
    error.name === "ChunkLoadError" ||
    error.message?.includes("Loading chunk") ||
    error.message?.includes("Failed to fetch dynamically imported module")
  );
}

export default function ProjectError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}): React.ReactElement {
  const router = useRouter();

  // A stale-deployment chunk error belongs to the root boundary, which reloads
  // once (src/app/error.tsx:34-41). Rethrowing hands it up unchanged.
  if (isChunkLoadError(error)) throw error;

  // reset() alone re-renders with the same failed server payload; refresh()
  // fetches a new one. Both in one transition.
  const retry = (): void => {
    startTransition(() => {
      router.refresh();
      reset();
    });
  };

  return (
    <div role="alert" data-testid="project-page-error" className="max-w-3xl mx-auto p-6 space-y-4">
      <h1 className="text-2xl font-semibold text-slate-100">This project could not be opened</h1>
      <p className="text-sm text-slate-400">
        Something went wrong while loading it. Try again, or go back to the Library.
      </p>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={retry}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium"
        >
          Try again
        </button>
        <Link
          href="/projects"
          className="px-4 py-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-sm font-medium"
        >
          Back to Library
        </Link>
      </div>
    </div>
  );
}
