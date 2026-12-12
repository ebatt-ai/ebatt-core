"use client";

/**
 * DocStatusBadge — S0–S5 status badge with colour mapping.
 * Reuses colour scheme from doc-register-cards.tsx (EBATT-029A Sprint 3).
 *
 * EBATT-029D Sprint 1.
 */
import React from "react";
import type { DocStatus } from "@/lib/doc-register/types";
import { DOC_STATUS_LABELS } from "@/lib/doc-register/types";

const STATUS_COLORS: Record<DocStatus, string> = {
  S0: "bg-gray-100 text-gray-700",
  S1: "bg-blue-100 text-blue-700",
  S2: "bg-amber-100 text-amber-700",
  S3: "bg-green-100 text-green-700",
  S4: "bg-purple-100 text-purple-700",
  S5: "bg-slate-100 text-slate-600",
};

interface DocStatusBadgeProps {
  status: DocStatus;
}

export default function DocStatusBadge({ status }: DocStatusBadgeProps): React.ReactElement {
  const color = STATUS_COLORS[status] ?? "bg-gray-100 text-gray-700";
  const label = DOC_STATUS_LABELS[status] ?? status;
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${color}`}
    >
      {status} {label}
    </span>
  );
}
