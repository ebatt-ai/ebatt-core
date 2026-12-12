"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { useMfrAuthCheck } from "@/hooks/useMfrAuthCheck";
import TransmittalInbox from "./TransmittalInbox";
import MfrRfiPanel from "./MfrRfiPanel";
import { PortalTabs, portalTabsFor, type PortalTab } from "./PortalTabs";
import VendorStatementsClient from "@/components/statements/VendorStatementsClient";
import type {
  ManufacturerRfqRow,
  ManufacturerRfqPagination,
  ManufacturerRfqCounts,
} from "../../../generated/types";

const STATUS_TABS = [
  { value: "", label: "All", countKey: "total" as const },
  { value: "sent", label: "New", countKey: "sent" as const },
  { value: "viewed", label: "Viewed", countKey: "viewed" as const },
  { value: "responded", label: "Responded", countKey: "responded" as const },
  { value: "declined", label: "Declined", countKey: "declined" as const },
  { value: "expired", label: "Expired", countKey: "expired" as const },
] as const;

const URGENCY_COLORS: Record<string, string> = {
  urgent: "bg-red-500/20 text-red-300 border-red-500/40",
  high: "bg-orange-500/20 text-orange-300 border-orange-500/40",
  standard: "bg-slate-700/50 text-slate-300 border-slate-600",
  low: "bg-slate-800 text-slate-400 border-slate-700",
};

function formatDate(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function JunctionStatusBadge({ status }: { status: string }): React.ReactElement {
  const colors: Record<string, string> = {
    sent: "bg-blue-500/20 text-blue-300",
    viewed: "bg-yellow-500/20 text-yellow-300",
    responded: "bg-green-500/20 text-green-300",
    declined: "bg-slate-700 text-slate-400",
    expired: "bg-red-500/20 text-red-300",
  };
  return (
    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${colors[status] ?? "bg-slate-700 text-slate-400"}`}>
      {status}
    </span>
  );
}

export default function ManufacturerPortalClient({
  statementsEnabled,
}: {
  statementsEnabled: boolean;
}): React.ReactElement {
  const { state: authState, manufacturer } = useMfrAuthCheck();
  const searchParams = useSearchParams();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<PortalTab>("rfqs");
  const tabs = portalTabsFor(statementsEnabled);

  const [rfqs, setRfqs] = useState<ManufacturerRfqRow[]>([]);
  const [pagination, setPagination] = useState<ManufacturerRfqPagination | null>(null);
  const [counts, setCounts] = useState<ManufacturerRfqCounts | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const currentStatus = searchParams.get("status") ?? "";
  const currentPage = parseInt(searchParams.get("page") ?? "1", 10);

  const fetchRfqs = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (currentStatus) params.set("status", currentStatus);
      params.set("page", String(currentPage));
      params.set("limit", "20");

      const res = await fetch(`/api/v1/manufacturer/rfqs?${params}`, {
        credentials: "include",
        cache: "no-store",
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `Request failed (${res.status})`);
      }

      const data = await res.json();
      setRfqs(data.result?.rfqs ?? []);
      setPagination(data.result?.pagination ?? null);
      setCounts(data.result?.counts ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load RFQ requests");
    } finally {
      setLoading(false);
    }
  }, [currentStatus, currentPage]);

  useEffect(() => {
    if (authState === "authenticated") {
      fetchRfqs();
    }
  }, [authState, fetchRfqs]);

  function setFilter(status: string): void {
    const params = new URLSearchParams();
    if (status) params.set("status", status);
    router.push(`/manufacturer/portal${params.toString() ? `?${params}` : ""}`);
  }

  function goToPage(page: number): void {
    const params = new URLSearchParams();
    if (currentStatus) params.set("status", currentStatus);
    if (page > 1) params.set("page", String(page));
    router.push(`/manufacturer/portal${params.toString() ? `?${params}` : ""}`);
  }

  if (authState === "loading") {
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
          <div className="text-amber-400 text-lg font-medium">Manufacturer login required</div>
          <p className="text-slate-400">Please log in to access the manufacturer portal.</p>
          <Link
            href="/manufacturer/login"
            className="inline-block px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium transition-colors"
          >
            Log in
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold text-white">Manufacturer Portal</h1>
            <p className="text-sm text-slate-400 mt-1">
              {manufacturer?.email ? `Logged in as ${manufacturer.email}` : "View and respond to quote requests"}
            </p>
          </div>
          <div className="flex items-center gap-4">
            <Link href="/manufacturer/portal/profile" className="text-sm text-blue-400 hover:text-blue-300 transition-colors">
              Profile
            </Link>
            <button
              onClick={() => fetch("/api/v1/manufacturer/auth/logout", { method: "POST", credentials: "include" }).then(() => router.push("/manufacturer/login"))}
              className="text-sm text-slate-400 hover:text-slate-300 transition-colors"
            >
              Log out
            </button>
          </div>
        </div>

        {/* Top-level portal tabs */}
        <PortalTabs tabs={tabs} active={activeTab} onSelect={setActiveTab} />

        {activeTab === "transmittals" && manufacturer && (
          <TransmittalInbox manufacturerId={manufacturer.id} />
        )}

        {activeTab === "rfis" && manufacturer && (
          <MfrRfiPanel manufacturerId={manufacturer.id} />
        )}

        {activeTab === "statements" && <VendorStatementsClient />}

        {activeTab === "rfqs" && (
          <>
        {/* Status tabs with counts */}
        <div className="flex flex-wrap gap-2 mb-6">
          {STATUS_TABS.map((tab) => {
            const count = counts ? counts[tab.countKey] : 0;
            return (
              <button
                key={tab.value}
                onClick={() => setFilter(tab.value)}
                className={`px-3 py-1.5 rounded-full text-sm font-medium transition-colors ${
                  currentStatus === tab.value
                    ? "bg-blue-500/20 text-blue-300 border border-blue-500/40"
                    : "bg-slate-800 text-slate-400 border border-slate-700 hover:text-slate-300"
                }`}
              >
                {tab.label}
                {count > 0 && (
                  <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-slate-700/50 text-xs">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-red-300 text-sm">
            {error}
          </div>
        )}

        {loading && (
          <div className="text-center py-12 text-slate-400">Loading RFQ requests...</div>
        )}

        {!loading && !error && rfqs.length === 0 && (
          <div className="text-center py-16 space-y-3">
            <p className="text-slate-400">
              {currentStatus
                ? `No ${currentStatus} RFQ requests found.`
                : "No RFQ requests have been sent to your company yet."}
            </p>
            <p className="text-slate-500 text-sm">
              When buyers match your product capabilities, RFQ requests will appear here.
            </p>
          </div>
        )}

        {!loading && rfqs.length > 0 && (
          <div className="space-y-3">
            {rfqs.map((rfq) => (
              <Link
                key={rfq.id}
                href={`/manufacturer/portal/rfq/${rfq.id}`}
                className="block rounded-lg border border-slate-700 bg-slate-800/50 p-4 hover:border-slate-600 transition-colors"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <h3 className="text-white font-medium truncate">{rfq.title}</h3>
                      <JunctionStatusBadge status={rfq.junctionStatus} />
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-400">
                      {rfq.chemistry && <span>{rfq.chemistry}</span>}
                      {rfq.systemVoltage && <span>{rfq.systemVoltage}V</span>}
                      {rfq.minCapacityAh && <span>{rfq.minCapacityAh} Ah</span>}
                      <span>Qty: {rfq.quantity}</span>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className={`inline-block px-2 py-0.5 rounded text-xs font-medium border ${URGENCY_COLORS[rfq.urgency] ?? URGENCY_COLORS.standard}`}>
                      {rfq.urgency}
                    </span>
                    <div className="text-xs text-slate-500 mt-1">
                      {formatDate(rfq.createdAt)}
                    </div>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}

        {pagination && pagination.totalPages > 1 && (
          <div className="flex items-center justify-between mt-4">
            <p className="text-sm text-slate-400">
              Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => goToPage(pagination.page - 1)}
                disabled={pagination.page <= 1}
                className="px-3 py-1.5 rounded text-sm bg-slate-800 text-slate-300 border border-slate-700 disabled:opacity-40 hover:bg-slate-700"
              >
                Previous
              </button>
              <button
                onClick={() => goToPage(pagination.page + 1)}
                disabled={pagination.page >= pagination.totalPages}
                className="px-3 py-1.5 rounded text-sm bg-slate-800 text-slate-300 border border-slate-700 disabled:opacity-40 hover:bg-slate-700"
              >
                Next
              </button>
            </div>
          </div>
        )}
        </>
        )}
      </div>
    </div>
  );
}
