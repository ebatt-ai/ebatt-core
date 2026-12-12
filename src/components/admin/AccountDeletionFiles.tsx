"use client";

import React from "react";
import type { R2PreviewSummary } from "@/lib/account-deletion/types";

const KB = 1024;
const MB = KB * 1024;

/** Whole bytes below 1 KB, one-decimal KB below 1 MB, one-decimal MB above. */
export function formatStoredSize(bytes: number): string {
  if (bytes < KB) return `${bytes} B`;
  if (bytes < MB) return `${(bytes / KB).toFixed(1)} KB`;
  return `${(bytes / MB).toFixed(1)} MB`;
}

/** The preview's stored-file count. Never fetches; the summary is the measured answer. */
export default function AccountDeletionFiles({
  r2,
}: {
  r2: R2PreviewSummary;
}): React.ReactElement {
  const size = formatStoredSize(r2.bytes);
  return (
    <div data-testid="deletion-files" className="space-y-1 text-sm text-slate-300">
      <p>
        {r2.complete
          ? `Stored files: ${r2.files} (${size})`
          : `Stored files: at least ${r2.files} (at least ${size}) — the count stopped early`}
      </p>
      {r2.sharedKept > 0 ? (
        <p>Shared files kept (another account uses them): {r2.sharedKept}</p>
      ) : null}
    </div>
  );
}
