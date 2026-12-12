"use client";

import React from "react";
import type { RfqRoutingBlock } from "@/lib/quotes/routing";
import type { RfqRecipient } from "@/lib/quotes/recipients";

export type { RfqRecipient };

/** A non-draft RFQ with no stored recipient row (EBATT-785). */
export const NO_RECIPIENTS = "This request was not sent to any vendor.";

interface MatchResult {
  manufacturerId: number;
  manufacturerName: string;
  relevanceScore: number | null;
  matchReasons: string[];
  concerns: string[];
}

interface MatchOutput {
  matches: MatchResult[];
  totalCandidates: number;
  filtersSummary: string;
}

interface QuoteMatchPreviewProps {
  matchResults: MatchOutput | null;
  loading: boolean;
  isDraft: boolean;
  routing?: RfqRoutingBlock | null;
  /** EBATT-785: the stored recipients of a non-draft RFQ; undefined until GET returns them. */
  recipients?: RfqRecipient[];
}

/** "Sent to" for a non-draft RFQ: the stored recipients, never a fresh match (EBATT-785). */
function SentToList({ recipients }: { recipients: RfqRecipient[] | undefined }): React.ReactElement {
  if (recipients === undefined) return <p className="text-sm text-slate-400">Loading recipients...</p>;
  if (recipients.length === 0) return <p className="text-sm text-slate-400">{NO_RECIPIENTS}</p>;
  return (
    <div data-testid="rfq-sent-to">
      <p className="text-xs font-medium text-slate-400 mb-2">Sent to</p>
      <ul className="space-y-2">
        {recipients.map((r) => (
          <li
            key={`${r.kind}:${r.id}`}
            className="rounded border border-slate-600 bg-slate-800 p-2 text-sm font-medium text-white"
          >
            {r.name}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function QuoteMatchPreview({
  matchResults,
  loading,
  isDraft,
  routing,
  recipients,
}: QuoteMatchPreviewProps): React.ReactElement {
  const ownerRouted = routing?.mode === "owner_only";
  const publisherRouted = routing?.mode === "publisher_routed";
  const invitationRouted = ownerRouted || publisherRouted;
  const platformRouted = routing?.mode === "platform";
  const showPreview = isDraft && !invitationRouted;
  const ownerName = routing?.siteOwnerName ?? "the site owner";
  const publisherName = routing?.publisherName ?? "the publisher";
  // A1: the platform heading is claimed only when the routing block says "platform". On a reload of
  // a submitted quote the block is unknown (submitRouting is session state and matches are not
  // fetched for a submitted quote), so the heading stays neutral instead of claiming a manufacturer
  // match. The same neutral heading covers the draft window before the match response arrives (L1).
  // EBATT-785: below the heading, a non-draft lists its recipients from the rows submit stored.
  const heading = ownerRouted
    ? isDraft
      ? "Site Owner Routing"
      : "Routed to the Site Owner"
    : publisherRouted
      ? isDraft
        ? "Publisher Routing"
        : "Routed to the Publisher"
      : platformRouted
        ? isDraft
          ? "Manufacturer Match Preview"
          : "Matched Manufacturers"
        : "Request Routing";

  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-4">
      <h2 className="text-sm font-medium text-slate-300 mb-3">{heading}</h2>
      {ownerRouted && (
        <p className="text-sm text-slate-400">
          This request goes to {ownerName}, the site owner for this site. Platform-wide manufacturer
          matching is not run.
        </p>
      )}
      {publisherRouted && (
        <p className="text-sm text-slate-400">
          This request goes to {publisherName}, the publisher of the selected standard system.
          Platform-wide manufacturer matching is not run.
        </p>
      )}
      {showPreview && loading && <p className="text-sm text-slate-400">Loading matches...</p>}
      {showPreview && !loading && matchResults && matchResults.matches.length === 0 && (
        <p className="text-sm text-slate-400">
          No manufacturers matched. Your request will still be submitted and manufacturers can be matched later.
        </p>
      )}
      {showPreview && !loading && matchResults && matchResults.matches.length > 0 && (
        <div className="space-y-2">
          {matchResults.matches.map((m) => (
            <div key={m.manufacturerId} className="rounded border border-slate-600 bg-slate-800 p-2">
              <div className="flex justify-between items-center">
                <span className="text-sm font-medium text-white">{m.manufacturerName}</span>
                {m.relevanceScore !== null && (
                  <span className="text-xs text-slate-400">
                    {Math.round(m.relevanceScore * 100)}% match
                  </span>
                )}
              </div>
              {m.matchReasons.length > 0 && (
                <p className="text-xs text-slate-400 mt-1">{m.matchReasons.join(", ")}</p>
              )}
            </div>
          ))}
          <p className="text-xs text-slate-500 mt-1">{matchResults.filtersSummary}</p>
        </div>
      )}
      {!isDraft && <SentToList recipients={recipients} />}
    </div>
  );
}
