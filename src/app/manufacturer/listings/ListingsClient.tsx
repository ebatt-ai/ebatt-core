"use client";
/**
 * Vendor portal — listings dashboard client harness (EBATT-228b Sprint 2).
 * Stats strip + tabbed table (Listings / Services) + modal-hosted VendorListingForm.
 */
import React, { useState } from "react";
import Link from "next/link";
import type {
  VendorLeadSummary,
  VendorListingRow,
  VendorServiceRow,
} from "@/lib/vendor-listings/types";
import VendorListingForm from "@/components/vendor-listings/VendorListingForm";
import VendorServiceForm from "@/components/vendor-listings/VendorServiceForm";
import VendorLeadsInbox from "@/components/vendor-listings/VendorLeadsInbox";
import { readApiError } from "@/lib/api/read-error";

export interface ListingsClientProps {
  manufacturerId: number;
  initialListings: VendorListingRow[];
  initialServices: VendorServiceRow[];
  initialLeads: VendorLeadSummary[];
}

const STATUS_BADGE: Record<string, string> = {
  active: "bg-green-500/20 text-green-300",
  pending: "bg-yellow-500/20 text-yellow-300",
  rejected: "bg-red-500/20 text-red-300",
};

export default function ListingsClient(props: ListingsClientProps): React.ReactElement {
  const [listings, setListings] = useState<VendorListingRow[]>(props.initialListings);
  const [services, setServices] = useState<VendorServiceRow[]>(props.initialServices);
  const [tab, setTab] = useState<"listings" | "services" | "leads">("listings");
  const [editing, setEditing] = useState<VendorListingRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [editingService, setEditingService] = useState<VendorServiceRow | null>(null);
  const [creatingService, setCreatingService] = useState(false);
  const modalOpen = creating || editing !== null;
  const serviceModalOpen = creatingService || editingService !== null;

  const totalListings = listings.length;
  const activeCount = listings.filter((l) => l.status === "active").length;
  const pendingCount = listings.filter((l) => l.status === "pending").length;

  function handleCreated(row: VendorListingRow): void {
    setListings((prev) => [row, ...prev]);
    setCreating(false);
  }

  function handleUpdated(row: VendorListingRow): void {
    setListings((prev) => prev.map((l) => (l.id === row.id ? row : l)));
    setEditing(null);
  }

  async function handleDelete(id: string): Promise<void> {
    if (!confirm("Delete this listing? This cannot be undone.")) return;
    const res = await fetch(`/api/v1/vendor/listings/${id}`, {
      method: "DELETE",
      credentials: "include",
    });
    if (res.ok) setListings((prev) => prev.filter((l) => l.id !== id));
    else alert(await readApiError(res));
  }

  function handleServiceCreated(row: VendorServiceRow): void {
    setServices((prev) => [row, ...prev]);
    setCreatingService(false);
  }

  function handleServiceUpdated(row: VendorServiceRow): void {
    setServices((prev) => prev.map((s) => (s.id === row.id ? row : s)));
    setEditingService(null);
  }

  async function handleServiceDelete(id: string): Promise<void> {
    if (!confirm("Delete this service? This cannot be undone.")) return;
    const res = await fetch(`/api/v1/vendor/services/${id}`, { method: "DELETE", credentials: "include" });
    if (res.ok) setServices((prev) => prev.filter((s) => s.id !== id));
    else alert(await readApiError(res));
  }

  return (
    <div className="min-h-screen bg-slate-950">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <Link href="/manufacturer/portal" className="text-sm text-blue-400 hover:text-blue-300 mb-4 inline-block">&larr; Back to Dashboard</Link>
        <h1 className="text-2xl font-bold text-white mb-6">My Listings</h1>

        {/* Stats strip */}
        <div className="grid grid-cols-4 gap-3 mb-6">
          <Stat label="Total" value={totalListings} />
          <Stat label="Active" value={activeCount} />
          <Stat label="Pending" value={pendingCount} />
          <Stat label="Leads" value={props.initialLeads.length} />
        </div>

        {/* Tab bar */}
        <div className="flex gap-2 mb-4 border-b border-slate-700">
          <TabBtn active={tab === "listings"} onClick={() => setTab("listings")}>Listings</TabBtn>
          <TabBtn active={tab === "services"} onClick={() => setTab("services")}>Services</TabBtn>
          <TabBtn active={tab === "leads"} onClick={() => setTab("leads")}>Leads</TabBtn>
          <div className="ml-auto pb-2">
            <button
              onClick={() => tab === "services" ? setCreatingService(true) : setCreating(true)}
              disabled={tab === "leads"}
              className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-50"
            >
              {tab === "services" ? "+ New service" : "+ New listing"}
            </button>
          </div>
        </div>

        {/* Tab body */}
        {tab === "listings" ? (
          listings.length === 0 ? (
            <p className="text-slate-400 text-sm py-8 text-center">No listings yet · Create your first listing</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-700">
              <table className="w-full text-sm">
                <thead className="bg-slate-800/50 text-slate-300">
                  <tr>
                    <th className="text-left px-3 py-2">Product</th>
                    <th className="text-left px-3 py-2">Category</th>
                    <th className="text-left px-3 py-2">Price</th>
                    <th className="text-left px-3 py-2">Status</th>
                    <th className="text-right px-3 py-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {listings.map((row) => (
                    <tr key={row.id} className="border-t border-slate-700 text-slate-200">
                      <td className="px-3 py-2">{row.product_name}</td>
                      <td className="px-3 py-2">{row.category}</td>
                      <td className="px-3 py-2">{row.price_amount != null ? `${row.price_amount} ${row.price_currency}` : "—"}</td>
                      <td className="px-3 py-2">
                        <span className={`px-2 py-0.5 rounded text-xs font-medium ${STATUS_BADGE[row.status] ?? "bg-slate-700 text-slate-300"}`}>
                          {row.status}
                        </span>
                        {row.status === "rejected" && row.rejection_reason && (
                          <div className="text-xs text-red-300 mt-1">{row.rejection_reason}</div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button onClick={() => setEditing(row)} className="text-blue-400 hover:text-blue-300 mr-3">Edit</button>
                        <button onClick={() => handleDelete(row.id)} className="text-red-400 hover:text-red-300">Delete</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : tab === "services" ? (
          services.length === 0 ? (
            <p className="text-slate-400 text-sm py-8 text-center">No services yet</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-700">
              <table className="w-full text-sm">
                <thead className="bg-slate-800/50 text-slate-300">
                  <tr>
                    <th className="text-left px-3 py-2">Type</th>
                    <th className="text-left px-3 py-2">Pricing</th>
                    <th className="text-left px-3 py-2">Status</th>
                    <th className="text-right px-3 py-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {services.map((row) => (
                    <tr key={row.id} className="border-t border-slate-700 text-slate-200">
                      <td className="px-3 py-2">{row.service_type}</td>
                      <td className="px-3 py-2">{row.pricing_model}</td>
                      <td className="px-3 py-2">
                        <span className={`px-2 py-0.5 rounded text-xs font-medium ${STATUS_BADGE[row.status] ?? "bg-slate-700 text-slate-300"}`}>
                          {row.status}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button onClick={() => setEditingService(row)} className="text-blue-400 hover:text-blue-300 mr-3">Edit</button>
                        <button onClick={() => handleServiceDelete(row.id)} className="text-red-400 hover:text-red-300">Delete</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : (
          <VendorLeadsInbox initialLeads={props.initialLeads} manufacturerId={props.manufacturerId} />
        )}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 bg-black/60 flex items-start justify-center z-50 overflow-y-auto py-8">
          <div className="bg-slate-900 border border-slate-700 rounded-lg p-6 max-w-2xl w-full mx-4">
            <VendorListingForm
              mode={editing ? "edit" : "create"}
              initialData={editing ?? undefined}
              onSuccess={editing ? handleUpdated : handleCreated}
              onCancel={() => { setEditing(null); setCreating(false); }}
            />
          </div>
        </div>
      )}
      {serviceModalOpen && (
        <div className="fixed inset-0 bg-black/60 flex items-start justify-center z-50 overflow-y-auto py-8">
          <div className="bg-slate-900 border border-slate-700 rounded-lg p-6 max-w-2xl w-full mx-4">
            <VendorServiceForm
              mode={editingService ? "edit" : "create"}
              initialData={editingService ?? undefined}
              onSuccess={editingService ? handleServiceUpdated : handleServiceCreated}
              onCancel={() => { setEditingService(null); setCreatingService(false); }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }): React.ReactElement {
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-3">
      <div className="text-xs text-slate-400 uppercase tracking-wider">{label}</div>
      <div className="text-2xl font-semibold text-white mt-0.5">{value}</div>
    </div>
  );
}

function TabBtn({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }): React.ReactElement {
  return (
    <button
      onClick={onClick}
      className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px ${active ? "border-blue-500 text-white" : "border-transparent text-slate-400 hover:text-slate-200"}`}
    >
      {children}
    </button>
  );
}
