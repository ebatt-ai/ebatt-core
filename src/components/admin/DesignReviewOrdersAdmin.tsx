"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  DESIGN_REVIEW_STATUSES,
  type DesignReviewStatus,
} from "@/lib/design-review/types";
import type { AdminDesignReviewOrder } from "@/lib/design-review/admin-queries";

const ENDPOINT = "/api/v1/admin/design-reviews";

const SCOPE_LABELS: Record<string, string> = {
  single_system: "One system",
  by_quote: "More than one system",
};

function formatPrice(amount: number | null, currency: string): string {
  if (amount === null) return "—";
  return `${currency} ${(amount / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function DesignReviewOrdersAdmin(): React.ReactElement {
  const [orders, setOrders] = useState<AdminDesignReviewOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    try {
      const res = await fetch(ENDPOINT, { credentials: "include", cache: "no-store" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(body?.error?.message ?? `Error ${res.status}`);
        return;
      }
      const body = await res.json();
      setOrders(body.result?.orders ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load orders");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    load().finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function changeStatus(id: string, status: DesignReviewStatus): Promise<void> {
    setError(null);
    try {
      const res = await fetch(ENDPOINT, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(body?.error?.message ?? `Error ${res.status}`);
        return;
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update the order");
    }
  }

  return (
    <div className="space-y-4">
      <div className="text-sm text-slate-400">
        Reviewed-design orders:{" "}
        <span className="text-slate-100 font-medium">{orders.length}</span>
      </div>
      {error ? (
        <div
          role="alert"
          className="bg-red-900/30 border border-red-600/40 rounded-lg p-3 text-red-200 text-sm"
        >
          {error}
        </div>
      ) : null}
      <section className="bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-slate-400">Loading orders...</div>
        ) : orders.length === 0 ? (
          <div className="p-8 text-center text-slate-500">No orders</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-800/60 text-slate-400 text-xs uppercase tracking-wide">
              <tr>
                <th className="text-left px-4 py-2">Account</th>
                <th className="text-left px-4 py-2">Scope</th>
                <th className="text-left px-4 py-2">Status</th>
                <th className="text-left px-4 py-2">Price</th>
                <th className="text-left px-4 py-2">Dates</th>
                <th className="text-left px-4 py-2">Notes</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order.id} className="border-t border-slate-800 align-top">
                  <td className="px-4 py-2 text-slate-200">{order.userEmail ?? "—"}</td>
                  <td className="px-4 py-2 text-slate-300">
                    {SCOPE_LABELS[order.scope] ?? order.scope}
                  </td>
                  <td className="px-4 py-2">
                    <select
                      aria-label={`Status for ${order.id}`}
                      value={order.status}
                      onChange={(event) =>
                        void changeStatus(
                          order.id,
                          event.target.value as DesignReviewStatus,
                        )
                      }
                      className="text-sm px-2 py-1.5 rounded bg-slate-800 border border-slate-600 text-slate-100"
                    >
                      {DESIGN_REVIEW_STATUSES.map((status) => (
                        <option key={status} value={status}>
                          {status}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-2 text-slate-300">
                    {formatPrice(order.priceMinor, order.currency)}
                  </td>
                  <td className="px-4 py-2 text-slate-400">
                    <div>Created {order.createdAt}</div>
                    <div>Updated {order.updatedAt}</div>
                  </td>
                  <td className="px-4 py-2 text-slate-400">{order.notes ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
