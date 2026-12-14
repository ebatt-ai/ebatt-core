"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useAuthCheck } from "@/hooks/useAuthCheck";
import { WorkflowProgressBar } from "@/components/workflow/WorkflowProgressBar";
import QuoteStatusBadge from "./QuoteStatusBadge";
import QuoteSourceCard from "./QuoteSourceCard";
import QuoteMatchPreview, { type RfqRecipient } from "./QuoteMatchPreview";
import QuoteResponseList from "./QuoteResponseList";
import QuoteSubmitSection from "./QuoteSubmitSection";
import { useQuoteSubmitState } from "./useQuoteSubmitState";
import TechnicalSchedulesPanel from "./TechnicalSchedulesPanel";
import DocRegisterTable from "@/components/documents/DocRegisterTable";
import BuyerChargePanel from "@/components/engineering-charge/BuyerChargePanel";
import type { QuoteResponse } from "./QuoteResponseList";
import type { RfqRoutingBlock } from "@/lib/quotes/routing";
import type { BuyerLetterStatus } from "@/lib/quotes/letter-vendor-view";
import { letterWaitingCopy, type LetterWaitingState } from "@/lib/quotes/letter-of-intent";
import { AcceptedQuotePanel } from "./QuoteAcceptancePanels";

const QuoteComparisonDownload = dynamic(
  () => import("./QuoteComparisonDownload"),
  { ssr: false },
);

const PurchaseOrderDownload = dynamic(
  () => import("./PurchaseOrderDownload"),
  { ssr: false },
);

interface QuoteDetail {
  id: string;
  title: string;
  status: string;
  sourceType: string;
  sourceDataJson: string | null;
  chemistry: string | null;
  systemVoltage: number | null;
  minCapacityAh: number | null;
  quantity: number;
  deliveryRegion: string | null;
  urgency: string;
  requirementsText: string | null;
  sentAt: number | null;
  expiresAt: number | null;
  responseCount: number;
  acceptedResponseId: string | null;
  acceptedAt: number | null;
  createdAt: number;
  updatedAt: number;
  // EBATT-334 Sprint 4: linked project (already returned by GET /api/v1/quotes/[id]).
  projectId: string | null;
}

/** EBATT-785: the quote with the stored recipients GET returns. */
type QuoteState = QuoteDetail & { recipients?: RfqRecipient[] };

interface MatchOutput {
  matches: { manufacturerId: number; manufacturerName: string; relevanceScore: number; matchReasons: string[]; concerns: string[] }[];
  totalCandidates: number;
  filtersSummary: string;
  /** A1: absent on pre-EBATT-659 match responses; present once routing is resolved. */
  routing?: RfqRoutingBlock | null;
}

interface LetterStatusResponse {
  success?: boolean;
  result?: { status?: BuyerLetterStatus };
}

function formatDate(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function DetailRow({ label, value }: { label: string; value: string | number | null }): React.ReactElement | null {
  if (value == null || value === "") return null;
  return (
    <div className="flex justify-between text-sm py-1">
      <span className="text-slate-400">{label}</span>
      <span className="text-slate-200">{value}</span>
    </div>
  );
}

export default function QuoteDetailClient(): React.ReactElement {
  const { state: authState, user } = useAuthCheck();
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const quoteId = params.id as string;
  const workflowId = searchParams.get("workflow");

  const [quote, setQuote] = useState<QuoteState | null>(null);
  const [responses, setResponses] = useState<QuoteResponse[]>([]);
  const [matchResults, setMatchResults] = useState<MatchOutput | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [matchLoading, setMatchLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<"details" | "documents">("details");
  const [linkedWorkflowId, setLinkedWorkflowId] = useState<string | null>(null);
  const [letterWaiting, setLetterWaiting] = useState<string | null>(null);
  const [letterPath, setLetterPath] = useState<string | null>(null);
  const [letterStatusSettled, setLetterStatusSettled] = useState(false);
  const completedQuote = quote?.status === "completed";

  const fetchQuote = useCallback(async (quiet = false): Promise<void> => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/quotes/${quoteId}`, {
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `Request failed (${res.status})`);
      }
      const data = await res.json();
      setQuote(data.result?.quote ? { ...data.result.quote, recipients: data.result.recipients } : null);
      setResponses(data.result?.responses ?? []);
      setLinkedWorkflowId(data.result?.workflowId ?? null);
    } catch (err) {
      // EBATT-984: a quiet re-read must not replace the page with the error screen or unmount the section that is still reporting a filing failure.
      if (!quiet) setError(err instanceof Error ? err.message : "Failed to load quote");
    } finally {
      setLoading(false);
    }
  }, [quoteId]);

  const sent = useQuoteSubmitState<QuoteState>({ fetchQuote, setQuote });

  const fetchMatches = useCallback(async (): Promise<void> => {
    setMatchLoading(true);
    try {
      const res = await fetch(`/api/v1/quotes/${quoteId}/match`, {
        method: "POST",
        credentials: "include",
        cache: "no-store",
      });
      if (res.ok) {
        const data = await res.json();
        setMatchResults(data.result ?? null);
      }
    } catch {
      // Match preview is non-critical — silent failure
    } finally {
      setMatchLoading(false);
    }
  }, [quoteId]);

  useEffect(() => {
    if (authState === "authenticated") {
      fetchQuote();
    }
  }, [authState, fetchQuote]);

  useEffect(() => {
    if (authState !== "authenticated" || !completedQuote) {
      setLetterWaiting(null);
      setLetterPath(null);
      setLetterStatusSettled(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/v1/quotes/${encodeURIComponent(quoteId)}/letter/status`, {
          credentials: "include",
          cache: "no-store",
        });
        if (cancelled) return;
        if (!res.ok) {
          // Only an explicit 404 means "no letter": the pre-switch PO download still opens.
          setLetterPath(null);
          setLetterStatusSettled(res.status === 404);
          return;
        }
        setLetterPath(`/quotes/${encodeURIComponent(quoteId)}/letter/read`);
        setLetterStatusSettled(true);
        const body = (await res.json()) as LetterStatusResponse | null;
        if (cancelled || body?.success !== true) return;
        const status = body.result?.status;
        if (status === undefined) return;
        const state: LetterWaitingState =
          status.vendorAgreedAt !== null
            ? "agreed"
            : status.lapsed
              ? "lapsed"
              : status.vendorEmail;
        const agreement =
          status.vendorAgreedAt !== null &&
          status.agreedByName !== null &&
          status.agreedByTitle !== null
            ? {
                name: status.agreedByName,
                title: status.agreedByTitle,
                agreedAt: status.vendorAgreedAt,
              }
            : null;
        setLetterWaiting(letterWaitingCopy(state, agreement));
      } catch (_error) {
        // A transport failure leaves the read unsettled: no waiting copy, no letter link and no
        // PO download, so the page asserts no order it cannot prove.
      }
    })();
    return () => { cancelled = true; };
  }, [authState, completedQuote, quoteId]);

  useEffect(() => {
    if (quote?.status === "draft") {
      fetchMatches();
    }
  }, [quote?.status, fetchMatches]);

  if (authState === "loading" || loading) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="text-slate-400">Loading...</div>
      </div>
    );
  }

  if (authState === "unauthenticated") {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="max-w-md text-center space-y-4">
          <div className="text-amber-400 text-lg font-medium">Sign in required</div>
          <p className="text-slate-400">Sign in to view your quote details.</p>
          <div className="flex gap-3 justify-center">
            <Link href="/auth/signup" className="btn-primary">Create Free Account</Link>
            <Link href="/auth/login" className="text-blue-400 hover:text-blue-300 px-4 py-2">Log in</Link>
          </div>
        </div>
      </div>
    );
  }

  if (error || !quote) {
    return (
      <div className="min-h-screen bg-slate-950">
        <div className="max-w-4xl mx-auto px-4 py-8">
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-red-300">
            {error ?? "Quote not found"}
          </div>
          <Link href="/quotes" className="mt-4 inline-block text-blue-400 hover:text-blue-300 text-sm">
            Back to Quotes
          </Link>
        </div>
      </div>
    );
  }

  const isDraft = quote.status === "draft";
  const isCompleted = quote.status === "completed";
  // A1: after a submit the routing comes from the submit response (a sibling of matchResults);
  // before one it comes from the match response.
  const routing = sent.routing ?? matchResults?.routing ?? null;
  const acceptedResponse = responses.find((r) => r.status === "accepted") ?? null;
  const poNumber = isCompleted ? `EB-PO-${quoteId.slice(0, 8).toUpperCase()}` : null;

  return (
    <div className="min-h-screen bg-slate-950">
      {/* Workflow progress bar (EBATT-051 Sprint 6), only for the workflow that created this RFQ (EBATT-772) */}
      {workflowId && workflowId === linkedWorkflowId && <WorkflowProgressBar workflowId={workflowId} />}

      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Breadcrumb */}
        <div className="mb-4 flex items-center gap-3">
          <Link href="/quotes" className="text-sm text-blue-400 hover:text-blue-300">
            &larr; Back to Quotes
          </Link>
          {quote.projectId && (
            <Link
              href={`/projects/${quote.projectId}`}
              className="text-sm text-blue-400 hover:text-blue-300"
            >
              View in Workspace &rarr;
            </Link>
          )}
        </div>

        {/* Title + status */}
        <div className="flex items-start justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold text-white">{quote.title}</h1>
            <p className="text-sm text-slate-400 mt-1">
              Created {formatDate(quote.createdAt)}
            </p>
          </div>
          <QuoteStatusBadge status={quote.status} />
        </div>

        {/* Tab bar (EBATT-029D Sprint 1) */}
        <div className="flex gap-1 mb-6 border-b border-slate-700">
          <button
            onClick={() => setActiveTab("details")}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
              activeTab === "details"
                ? "border-blue-500 text-blue-400"
                : "border-transparent text-slate-400 hover:text-slate-300"
            }`}
          >
            Details
          </button>
          <button
            onClick={() => setActiveTab("documents")}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
              activeTab === "documents"
                ? "border-blue-500 text-blue-400"
                : "border-transparent text-slate-400 hover:text-slate-300"
            }`}
          >
            Documents
          </button>
        </div>

        {activeTab === "documents" ? (
          /* Documents tab (EBATT-029D Sprint 1); project from the quote (EBATT-781) */
          quote.projectId ? (
            <DocRegisterTable projectId={quote.projectId} userId={user?.id} />
          ) : (
            <div className="rounded-lg border border-slate-700 bg-slate-800/30 p-8 text-center">
              <p className="text-slate-500 text-sm">
                Documents are available once this quote is linked to a project.
              </p>
            </div>
          )
        ) : (
          /* Details tab (existing content) */
          <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Left column: quote details */}
            <div className="space-y-4">
              {letterWaiting !== null && (
                <p data-testid="letter-waiting" className="rounded-lg border border-slate-700 bg-slate-800/50 p-4 text-sm text-slate-300">
                  {letterWaiting}
                </p>
              )}
              <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-4">
                <h2 className="text-sm font-medium text-slate-300 mb-3">Quote Details</h2>
                <div className="space-y-1">
                  <DetailRow label="Chemistry" value={quote.chemistry} />
                  <DetailRow label="System Voltage" value={quote.systemVoltage ? `${quote.systemVoltage}V` : null} />
                  <DetailRow label="Min Capacity" value={quote.minCapacityAh ? `${quote.minCapacityAh} Ah` : null} />
                  <DetailRow label="Quantity" value={quote.quantity} />
                  <DetailRow label="Region" value={quote.deliveryRegion?.replace(/_/g, " ") ?? null} />
                  <DetailRow label="Urgency" value={quote.urgency} />
                  {quote.sentAt && <DetailRow label="Sent" value={formatDate(quote.sentAt)} />}
                  {quote.expiresAt && <DetailRow label="Expires" value={formatDate(quote.expiresAt)} />}
                </div>
                {quote.requirementsText && (
                  <div className="mt-3 border-t border-slate-700 pt-3">
                    <p className="text-xs text-slate-400 mb-1">Requirements</p>
                    <p className="text-sm text-slate-300 whitespace-pre-wrap">{quote.requirementsText}</p>
                  </div>
                )}
              </div>

              {/* Source data */}
              <QuoteSourceCard sourceType={quote.sourceType} sourceDataJson={quote.sourceDataJson} />
            </div>

            {/* Right column: actions + match preview */}
            <div className="space-y-4">
              {/* Submit action: a draft, or a request sent while its documents are still filing (EBATT-984) */}
              {(isDraft || sent.sectionOpen) && (
                <QuoteSubmitSection quoteId={quoteId} routing={routing} onSent={sent.onSent} onSubmitted={sent.onSubmitted} />
              )}

              {/* Match preview */}
              <QuoteMatchPreview matchResults={matchResults} loading={matchLoading} isDraft={isDraft} routing={routing} recipients={quote.recipients} />

              {!isDraft && <BuyerChargePanel rfqId={quoteId} />}

              {/* Manufacturer responses */}
              {!isDraft && (
                <QuoteResponseList
                  responses={responses}
                  requestedChemistry={quote.chemistry}
                  quoteId={quoteId}
                  quoteStatus={quote.status}
                  onAccepted={() => void fetchQuote()}
                />
              )}

              {/* Quote comparison PDF download */}
              {!isDraft && responses.length > 0 && (
                <QuoteComparisonDownload quote={quote} responses={responses} />
              )}

              {/* Completed quote: a stored letter wins; otherwise the pre-switch PO download. */}
              {isCompleted && letterPath !== null && <AcceptedQuotePanel letterPath={letterPath} />}
              {isCompleted && letterStatusSettled && letterPath === null && (
                <PurchaseOrderDownload
                  quoteId={quoteId}
                  quoteTitle={quote.title}
                  quoteStatus={quote.status}
                  buyerName={null}
                  buyerEmail={user?.email ?? ""}
                  acceptedResponse={acceptedResponse}
                  acceptedAt={quote.acceptedAt}
                  poNumber={poNumber}
                  manufacturerCompanyName={acceptedResponse?.manufacturerName ?? null}
                  manufacturerEmail={null}
                  isAuthenticated={authState === "authenticated"}
                />
              )}

              {/* Edit link for drafts */}
              {isDraft && (
                <div className="flex justify-end">
                  <button
                    onClick={() => router.push("/quotes")}
                    className="text-sm text-slate-400 hover:text-slate-300"
                  >
                    Back to Dashboard
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Technical Schedules (EBATT-333 Sprint 3) */}
          <div className="mt-6">
            <TechnicalSchedulesPanel quoteId={quoteId} projectId={quote.projectId} />
          </div>
          </>
        )}
      </div>
    </div>
  );
}
