"use client";

import React from "react";

const STATUS_STYLES: Record<string, { bg: string; text: string; label: string }> = {
  draft: { bg: "bg-slate-500/20", text: "text-slate-300", label: "Draft" },
  submitted: { bg: "bg-blue-500/20", text: "text-blue-300", label: "Submitted" },
  sent: { bg: "bg-cyan-500/20", text: "text-cyan-300", label: "Sent" },
  responses_received: { bg: "bg-amber-500/20", text: "text-amber-300", label: "Responses Received" },
  completed: { bg: "bg-green-500/20", text: "text-green-300", label: "Order Placed" },
  expired: { bg: "bg-red-500/20", text: "text-red-300", label: "Expired" },
  cancelled: { bg: "bg-gray-500/20", text: "text-gray-400", label: "Cancelled" },
};

interface QuoteStatusBadgeProps {
  status: string;
}

export default function QuoteStatusBadge({ status }: QuoteStatusBadgeProps): React.ReactElement {
  const style = STATUS_STYLES[status] ?? STATUS_STYLES.draft;
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${style.bg} ${style.text}`}>
      {style.label}
    </span>
  );
}
