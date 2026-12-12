"use client";

import { useEffect, useState, useCallback } from "react";
import type { ManufacturerProfileStatus, PendingRegistration } from "../../../generated/types";
import { VENDOR_TYPES, type VendorType } from "@/lib/quotes/schemas";
import CreateManufacturerForm from "./CreateManufacturerForm";
import PendingRegistrationsList from "./PendingRegistrationsList";

interface ManufacturerSummary {
  id: number;
  manufacturerId: number;
  manufacturerName: string;
  country: string | null;
  profileStatus: ManufacturerProfileStatus;
  vendorType: VendorType;
  userCount: number;
  rfqCount: number;
  responseCount: number;
  createdAt: number;
}

interface PaginationInfo {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

const STATUS_BADGE: Record<ManufacturerProfileStatus, string> = {
  pending: "bg-amber-900/40 border-amber-600/40 text-amber-200",
  active: "bg-green-900/40 border-green-600/40 text-green-200",
  suspended: "bg-red-900/40 border-red-600/40 text-red-200",
};

const VENDOR_TYPE_LABEL: Record<VendorType, string> = {
  battery: "Battery",
  dc_system: "DC System",
  both: "Both",
};

const formatDate = (ts: number): string =>
  new Date(ts * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

export default function ManufacturerManagement(): React.ReactElement {
  const [manufacturers, setManufacturers] = useState<ManufacturerSummary[]>([]);
  const [pagination, setPagination] = useState<PaginationInfo | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [pendingRegs, setPendingRegs] = useState<PendingRegistration[]>([]);
  const [pendingError, setPendingError] = useState<string | null>(null);

  const fetchPendingRegistrations = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/admin/manufacturers?registrations=pending", {
        credentials: "include", cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json();
      setPendingRegs(data.result.registrations ?? []);
    } catch {
      // Silent — pending section is supplementary
    }
  }, []);

  const handleApprove = async (manufacturerId: number): Promise<void> => {
    setPendingError(null);
    try {
      const res = await fetch(`/api/v1/admin/manufacturers/${manufacturerId}/approve`, {
        method: "POST", credentials: "include",
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        setPendingError(errData?.error?.message ?? `Approve failed (${res.status})`);
        return;
      }
      await Promise.all([fetchPendingRegistrations(), fetchManufacturers(page)]);
    } catch (err) {
      setPendingError(err instanceof Error ? err.message : "Approve failed");
    }
  };

  const handleReject = async (manufacturerId: number, reason?: string): Promise<void> => {
    setPendingError(null);
    try {
      const res = await fetch(`/api/v1/admin/manufacturers/${manufacturerId}/reject`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        setPendingError(errData?.error?.message ?? `Reject failed (${res.status})`);
        return;
      }
      await fetchPendingRegistrations();
    } catch (err) {
      setPendingError(err instanceof Error ? err.message : "Reject failed");
    }
  };

  const fetchManufacturers = useCallback(async (targetPage: number) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/v1/admin/manufacturers?page=${targetPage}&limit=20`,
        { credentials: "include", cache: "no-store" },
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        setError(errData?.error?.message ?? `Error ${res.status}`);
        return;
      }
      const data = await res.json();
      setManufacturers(data.result.manufacturers);
      setPagination(data.result.pagination);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchManufacturers(page);
    fetchPendingRegistrations();
  }, [page, fetchManufacturers, fetchPendingRegistrations]);

  const handleStatusChange = async (profileId: number, newStatus: ManufacturerProfileStatus): Promise<void> => {
    setUpdatingId(profileId);
    setError(null);
    try {
      const res = await fetch(`/api/v1/admin/manufacturers/${profileId}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profileStatus: newStatus }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        setError(errData?.error?.message ?? `Error ${res.status}`);
        return;
      }
      setManufacturers((prev) =>
        prev.map((m) => (m.id === profileId ? { ...m, profileStatus: newStatus } : m)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update");
    } finally {
      setUpdatingId(null);
    }
  };

  const handleVendorTypeChange = async (profileId: number, newType: VendorType): Promise<void> => {
    setUpdatingId(profileId);
    setError(null);
    try {
      const res = await fetch(`/api/v1/admin/manufacturers/${profileId}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vendorType: newType }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        setError(errData?.error?.message ?? `Error ${res.status}`);
        return;
      }
      setManufacturers((prev) =>
        prev.map((m) => (m.id === profileId ? { ...m, vendorType: newType } : m)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update");
    } finally {
      setUpdatingId(null);
    }
  };

  const handleCreated = (): void => {
    setShowCreateForm(false);
    setPage(1);
    fetchManufacturers(1);
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-lg font-semibold">
          Manufacturers{" "}
          {pagination && <span className="text-sm font-normal text-slate-400">({pagination.total} total)</span>}
        </h2>
        <button
          onClick={() => setShowCreateForm(true)}
          className="px-3 py-1.5 bg-cyan-700 hover:bg-cyan-600 text-white rounded text-sm min-h-[44px]"
        >
          + Create Manufacturer
        </button>
      </div>

      {error && (
        <div className="bg-red-900/30 border border-red-600/40 rounded-lg p-3 mb-4 text-red-200 text-sm">{error}</div>
      )}

      {pendingError && (
        <div className="bg-red-900/30 border border-red-600/40 rounded-lg p-3 mb-4 text-red-200 text-sm">{pendingError}</div>
      )}

      <div className="mb-4">
        <h3 className="text-sm font-semibold text-slate-300 mb-2">
          Pending Registrations{" "}
          {pendingRegs.length > 0 && (
            <span className="ml-1 px-1.5 py-0.5 text-xs bg-amber-900/40 border border-amber-600/40 text-amber-200 rounded">
              {pendingRegs.length}
            </span>
          )}
        </h3>
        <PendingRegistrationsList
          registrations={pendingRegs}
          onApprove={handleApprove}
          onReject={handleReject}
        />
      </div>

      {showCreateForm && (
        <CreateManufacturerForm
          onCreated={handleCreated}
          onCancel={() => setShowCreateForm(false)}
          onError={setError}
        />
      )}

      {loading ? (
        <div className="p-8 text-center text-slate-400">Loading manufacturers...</div>
      ) : manufacturers.length === 0 ? (
        <div className="p-8 text-center text-slate-400">
          No manufacturer profiles yet. Click &quot;Create Manufacturer&quot; to onboard one.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-700 text-left text-slate-400">
                <th className="px-3 py-2">Manufacturer</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Vendor Type</th>
                <th className="px-3 py-2">Users</th>
                <th className="px-3 py-2">RFQs</th>
                <th className="px-3 py-2">Responses</th>
                <th className="px-3 py-2">Created</th>
                <th className="px-3 py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {manufacturers.map((m) => (
                <tr key={m.id} className="border-b border-slate-800 hover:bg-slate-800/50">
                  <td className="px-3 py-2">
                    <div className="font-medium text-slate-100">{m.manufacturerName}</div>
                    {m.country && <div className="text-xs text-slate-400">{m.country}</div>}
                  </td>
                  <td className="px-3 py-2">
                    <span className={`text-xs px-2 py-0.5 rounded border ${STATUS_BADGE[m.profileStatus]}`}>
                      {m.profileStatus}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <select
                      value={m.vendorType}
                      disabled={updatingId === m.id}
                      onChange={(e) => handleVendorTypeChange(m.id, e.target.value as VendorType)}
                      className="text-xs bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-200 min-h-[44px]"
                      aria-label={`Vendor type for ${m.manufacturerName}`}
                    >
                      {VENDOR_TYPES.map((vt) => (
                        <option key={vt} value={vt}>{VENDOR_TYPE_LABEL[vt]}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2 text-slate-300">{m.userCount}</td>
                  <td className="px-3 py-2 text-slate-300">{m.rfqCount}</td>
                  <td className="px-3 py-2 text-slate-300">{m.responseCount}</td>
                  <td className="px-3 py-2 text-slate-400">{formatDate(m.createdAt)}</td>
                  <td className="px-3 py-2">
                    {updatingId === m.id ? (
                      <span className="text-xs text-slate-400">Updating...</span>
                    ) : m.profileStatus === "pending" ? (
                      <button
                        onClick={() => handleStatusChange(m.id, "active")}
                        className="text-xs px-2 py-1 bg-green-800 hover:bg-green-700 text-green-200 rounded min-h-[44px]"
                      >
                        Approve
                      </button>
                    ) : m.profileStatus === "active" ? (
                      <button
                        onClick={() => handleStatusChange(m.id, "suspended")}
                        className="text-xs px-2 py-1 bg-red-900/60 hover:bg-red-800 text-red-200 rounded min-h-[44px]"
                      >
                        Suspend
                      </button>
                    ) : (
                      <button
                        onClick={() => handleStatusChange(m.id, "active")}
                        className="text-xs px-2 py-1 bg-green-800 hover:bg-green-700 text-green-200 rounded min-h-[44px]"
                      >
                        Reactivate
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pagination && pagination.totalPages > 1 && (
        <div className="mt-3 flex items-center justify-between text-sm">
          <span className="text-slate-400">Page {pagination.page} of {pagination.totalPages}</span>
          <div className="flex gap-2">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="px-3 py-1 bg-slate-800 border border-slate-600 rounded text-slate-300 disabled:opacity-50 min-h-[44px]"
            >
              Previous
            </button>
            <button
              onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
              disabled={page >= pagination.totalPages}
              className="px-3 py-1 bg-slate-800 border border-slate-600 rounded text-slate-300 disabled:opacity-50 min-h-[44px]"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
