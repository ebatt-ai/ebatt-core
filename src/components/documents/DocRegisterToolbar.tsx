"use client";

/**
 * DocRegisterToolbar — Action toolbar for document register table.
 * Upload Document, Issue Transmittal, Raise RFI buttons + Package Download.
 *
 * EBATT-029D Sprint 2 + Sprint 4 (PackageDownloadButton).
 */
import React from "react";
import PackageDownloadButton from "./PackageDownloadButton";

interface DocRegisterToolbarProps {
  selectedCount: number;
  selectedDocIds: string[];
  projectId: string;
  hasUserId: boolean;
  onUpload: () => void;
  onTransmittal: () => void;
  onRfi: () => void;
}

export default function DocRegisterToolbar({
  selectedCount,
  selectedDocIds,
  projectId,
  hasUserId,
  onUpload,
  onTransmittal,
  onRfi,
}: DocRegisterToolbarProps): React.ReactElement {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <button
          onClick={onUpload}
          className="px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-500 transition-colors"
        >
          Upload Document
        </button>
        <button
          onClick={onTransmittal}
          disabled={selectedCount === 0 || !hasUserId}
          className="px-3 py-1.5 text-xs font-medium rounded-md transition-colors disabled:opacity-40 disabled:cursor-not-allowed bg-slate-700 text-slate-200 hover:bg-slate-600"
        >
          Issue Transmittal{selectedCount > 0 ? ` (${selectedCount})` : ""}
        </button>
        <button
          onClick={onRfi}
          disabled={!hasUserId}
          className="px-3 py-1.5 text-xs font-medium rounded-md transition-colors disabled:opacity-40 disabled:cursor-not-allowed bg-slate-700 text-slate-200 hover:bg-slate-600"
        >
          Raise RFI
        </button>
      </div>
      <div className="flex items-center gap-2">
        <PackageDownloadButton
          projectId={projectId}
          selectedDocIds={selectedDocIds}
        />
        {selectedCount > 0 && (
          <span className="text-xs text-slate-400">
            {selectedCount} selected
          </span>
        )}
      </div>
    </div>
  );
}
