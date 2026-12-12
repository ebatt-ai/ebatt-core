"use client";

import React from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import { ResultTable } from "@/components/ui/ResultTable";
import { Pill } from "@/components/ui/Pill";
import { Kicker } from "@/components/ui/Kicker";
import { Button } from "@/components/ui/Button";

/** Single quote status summary from getQuoteStatus. */
export interface QuoteStatusSummary {
  id: string;
  title: string;
  status: string;
  chemistry: string | null;
  systemVoltage: number | null;
  quantity: number;
  urgency: string;
  responseCount: number;
  createdAt: number;
  expiresAt: number | null;
}

/** Output shape for getQuoteStatus tool. */
export interface QuoteStatusOutput {
  quote?: QuoteStatusSummary;
  quotes?: QuoteStatusSummary[];
  total?: number;
  message: string;
}

type ShellStatus = "ok" | "warn" | "fault" | "idle";

function statusToShellStatus(status: string): ShellStatus {
  switch (status) {
    case "completed":
    case "responses_received":
      return "ok";
    case "expired":
      return "warn";
    case "cancelled":
      return "fault";
    default:
      return "idle";
  }
}

function formatDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleDateString();
}

function SingleQuoteCard({ quote }: { quote: QuoteStatusSummary }): React.ReactElement {
  const rows = [
    ...(quote.chemistry ? [{ label: "Chemistry", value: quote.chemistry }] : []),
    ...(quote.systemVoltage != null
      ? [{ label: "System voltage", value: quote.systemVoltage, suffix: "V" }]
      : []),
    { label: "Quantity", value: quote.quantity },
    { label: "Responses", value: quote.responseCount },
    { label: "Created", value: formatDate(quote.createdAt) },
    ...(quote.expiresAt != null
      ? [{ label: "Expires", value: formatDate(quote.expiresAt) }]
      : []),
  ];

  return (
    <ToolCardShell
      toolName="getQuoteStatus"
      status={statusToShellStatus(quote.status)}
      kicker="QUOTE STATUS"
      actions={
        <a href={`/quotes/${quote.id}`}>
          <Button variant="ghost" size="sm">
            View details
          </Button>
        </a>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Pill
            status={statusToShellStatus(quote.status)}
            label={quote.status.replace(/_/g, " ").toUpperCase()}
          />
        </div>
        <p className="font-display text-sm font-semibold text-ink-bright">
          {quote.title}
        </p>
        <ResultTable rows={rows} />
      </div>
    </ToolCardShell>
  );
}

export function QuoteStatusCard({ data }: { data: QuoteStatusOutput }): React.ReactElement {
  if (data.quote) {
    return <SingleQuoteCard quote={data.quote} />;
  }

  const quotes = data.quotes ?? [];
  if (quotes.length === 0) {
    return (
      <ToolCardShell toolName="getQuoteStatus" status="idle" kicker="QUOTES">
        <p className="text-sm text-ink-2">{data.message}</p>
      </ToolCardShell>
    );
  }

  const tableRows = quotes.map((q) => ({
    label: q.title,
    value: (
      <div className="flex items-center gap-2">
        <Pill
          status={statusToShellStatus(q.status)}
          label={q.status.replace(/_/g, " ").toUpperCase()}
        />
        <a href={`/quotes/${q.id}`} className="text-xs text-rim hover:opacity-80">
          View
        </a>
      </div>
    ),
  }));

  return (
    <ToolCardShell toolName="getQuoteStatus" status="idle" kicker="YOUR QUOTES">
      <div className="space-y-3">
        <Kicker as="span">{data.total ?? quotes.length} TOTAL</Kicker>
        <ResultTable rows={tableRows} />
        {data.message && (
          <p className="text-xs text-ink-2">{data.message}</p>
        )}
      </div>
    </ToolCardShell>
  );
}
