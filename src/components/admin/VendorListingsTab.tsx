"use client";

import React, { useEffect, useState } from "react";
import type {
  VendorListingRow,
  VendorServiceRow,
} from "@/lib/vendor-listings/types";

type ModalTarget =
  | { kind: "listing"; id: string; name: string }
  | { kind: "service"; id: string; name: string }
  | null;

const formatDate = (ts: number): string =>
  new Date(ts * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

const formatPrice = (amount: number | null, currency: string): string =>
  amount == null ? "—" : `${currency} ${amount.toLocaleString()}`;

export default function VendorListingsTab(): React.ReactElement {
  const [listings, setListings] = useState<VendorListingRow[]>([]);
  const [services, setServices] = useState<VendorServiceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actingId, setActingId] = useState<string | null>(null);

  const [modalTarget, setModalTarget] = useState<ModalTarget>(null);
  const [modalReason, setModalReason] = useState("");
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/v1/admin/vendor-listings", {
          credentials: "include",
          cache: "no-store",
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => null);
          if (!cancelled) setError(errData?.error?.message ?? `Error ${res.status}`);
          return;
        }
        const data = await res.json();
        if (cancelled) return;
        setListings(data.result?.listings ?? []);
        setServices(data.result?.services ?? []);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const approve = async (kind: "listing" | "service", id: string): Promise<void> => {
    setActingId(id);
    setError(null);
    try {
      const path =
        kind === "listing"
          ? `/api/v1/admin/vendor-listings/${id}`
          : `/api/v1/admin/vendor-services/${id}`;
      const res = await fetch(path, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve" }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        setError(errData?.error?.message ?? `Error ${res.status}`);
        return;
      }
      if (kind === "listing") {
        setListings((prev) => prev.filter((row) => row.id !== id));
      } else {
        setServices((prev) => prev.filter((row) => row.id !== id));
      }
    } finally {
      setActingId(null);
    }
  };

  const submitReject = async (): Promise<void> => {
    if (!modalTarget) return;
    const reason = modalReason.trim();
    if (reason.length === 0) {
      setModalError("Reason is required.");
      return;
    }
    setModalSubmitting(true);
    setModalError(null);
    try {
      const path =
        modalTarget.kind === "listing"
          ? `/api/v1/admin/vendor-listings/${modalTarget.id}`
          : `/api/v1/admin/vendor-services/${modalTarget.id}`;
      const res = await fetch(path, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reject", reason }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        setModalError(errData?.error?.message ?? `Error ${res.status}`);
        return;
      }
      const removedId = modalTarget.id;
      if (modalTarget.kind === "listing") {
        setListings((prev) => prev.filter((row) => row.id !== removedId));
      } else {
        setServices((prev) => prev.filter((row) => row.id !== removedId));
      }
      setModalTarget(null);
      setModalReason("");
    } finally {
      setModalSubmitting(false);
    }
  };

  if (loading) {
    return <div className="p-8 text-center text-slate-400">Loading vendor queue...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="text-sm text-slate-400">
        Pending listings: <span className="text-slate-100 font-medium">{listings.length}</span>
        {" · "}
        Pending services: <span className="text-slate-100 font-medium">{services.length}</span>
      </div>

      {error && (
        <div className="bg-red-900/30 border border-red-600/40 rounded-lg p-3 text-red-200 text-sm">
          {error}
        </div>
      )}

      <section className="bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-700">
          <h3 className="text-sm font-semibold text-slate-100">Pending Listings</h3>
        </div>
        {listings.length === 0 ? (
          <div className="p-6 text-sm text-slate-500 text-center">No pending listings.</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-800/60 text-slate-400 text-xs uppercase tracking-wide">
              <tr>
                <th className="text-left px-4 py-2">Product</th>
                <th className="text-left px-4 py-2">Category</th>
                <th className="text-left px-4 py-2">Price</th>
                <th className="text-left px-4 py-2">Manufacturer</th>
                <th className="text-left px-4 py-2">Listed</th>
                <th className="text-right px-4 py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {listings.map((row) => {
                const isActing = actingId === row.id;
                return (
                  <tr key={row.id} className="border-t border-slate-700">
                    <td className="px-4 py-2 text-slate-100">{row.product_name}</td>
                    <td className="px-4 py-2 text-slate-300">{row.category}</td>
                    <td className="px-4 py-2 text-slate-300">
                      {formatPrice(row.price_amount, row.price_currency)} ({row.price_type})
                    </td>
                    <td className="px-4 py-2 text-slate-400">#{row.manufacturer_id}</td>
                    <td className="px-4 py-2 text-slate-400">{formatDate(row.listed_at)}</td>
                    <td className="px-4 py-2 text-right">
                      <div className="inline-flex gap-2">
                        <button
                          disabled={isActing}
                          onClick={() => approve("listing", row.id)}
                          className="text-xs px-3 py-1.5 bg-green-800 hover:bg-green-700 text-green-200 rounded min-h-[44px] disabled:opacity-50"
                        >
                          {isActing ? "..." : "Approve"}
                        </button>
                        <button
                          disabled={isActing}
                          onClick={() => {
                            setModalTarget({ kind: "listing", id: row.id, name: row.product_name });
                            setModalReason("");
                            setModalError(null);
                          }}
                          className="text-xs px-3 py-1.5 bg-red-900/60 hover:bg-red-800 text-red-200 rounded min-h-[44px] disabled:opacity-50"
                        >
                          Reject
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <section className="bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-700">
          <h3 className="text-sm font-semibold text-slate-100">Pending Services</h3>
        </div>
        {services.length === 0 ? (
          <div className="p-6 text-sm text-slate-500 text-center">No pending services.</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-800/60 text-slate-400 text-xs uppercase tracking-wide">
              <tr>
                <th className="text-left px-4 py-2">Service</th>
                <th className="text-left px-4 py-2">Pricing</th>
                <th className="text-left px-4 py-2">Price</th>
                <th className="text-left px-4 py-2">Manufacturer</th>
                <th className="text-left px-4 py-2">Listed</th>
                <th className="text-right px-4 py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {services.map((row) => {
                const isActing = actingId === row.id;
                return (
                  <tr key={row.id} className="border-t border-slate-700">
                    <td className="px-4 py-2 text-slate-100">{row.service_type}</td>
                    <td className="px-4 py-2 text-slate-300">{row.pricing_model}</td>
                    <td className="px-4 py-2 text-slate-300">
                      {formatPrice(row.price_amount, row.price_currency)}
                    </td>
                    <td className="px-4 py-2 text-slate-400">#{row.manufacturer_id}</td>
                    <td className="px-4 py-2 text-slate-400">{formatDate(row.listed_at)}</td>
                    <td className="px-4 py-2 text-right">
                      <div className="inline-flex gap-2">
                        <button
                          disabled={isActing}
                          onClick={() => approve("service", row.id)}
                          className="text-xs px-3 py-1.5 bg-green-800 hover:bg-green-700 text-green-200 rounded min-h-[44px] disabled:opacity-50"
                        >
                          {isActing ? "..." : "Approve"}
                        </button>
                        <button
                          disabled={isActing}
                          onClick={() => {
                            setModalTarget({ kind: "service", id: row.id, name: row.service_type });
                            setModalReason("");
                            setModalError(null);
                          }}
                          className="text-xs px-3 py-1.5 bg-red-900/60 hover:bg-red-800 text-red-200 rounded min-h-[44px] disabled:opacity-50"
                        >
                          Reject
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      {modalTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-lg p-5 w-full max-w-md">
            <h4 className="text-base font-semibold text-slate-100 mb-1">
              Reject {modalTarget.kind}
            </h4>
            <p className="text-sm text-slate-400 mb-3">{modalTarget.name}</p>
            <textarea
              value={modalReason}
              onChange={(e) => setModalReason(e.target.value.slice(0, 500))}
              placeholder="Reason for rejection (max 500 chars)"
              rows={4}
              maxLength={500}
              className="w-full text-sm px-3 py-2 rounded bg-slate-800 border border-slate-600 text-white placeholder:text-slate-500 resize-none"
            />
            <div className="flex justify-between items-center text-xs text-slate-500 mt-1">
              <span>{modalReason.length}/500</span>
              {modalError && <span className="text-red-400">{modalError}</span>}
            </div>
            <div className="flex justify-end gap-2 mt-4">
              <button
                disabled={modalSubmitting}
                onClick={() => {
                  setModalTarget(null);
                  setModalReason("");
                  setModalError(null);
                }}
                className="text-sm px-4 py-2 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded min-h-[44px] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                disabled={modalSubmitting || modalReason.trim().length === 0}
                onClick={submitReject}
                className="text-sm px-4 py-2 bg-red-800 hover:bg-red-700 text-red-200 rounded min-h-[44px] disabled:opacity-50"
              >
                {modalSubmitting ? "Submitting..." : "Confirm Reject"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
