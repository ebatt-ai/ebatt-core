"use client";

import React, { useState } from "react";
import type { PendingRegistration } from "../../../generated/types";

const CHEMISTRY_LABELS: Record<string, string> = {
  VRLA: "VRLA", LiFePO4: "LiFePO4", NiCd: "NiCd", VLA: "VLA",
};

const REGION_LABELS: Record<string, string> = {
  north_america: "North America", europe: "Europe", asia_pacific: "Asia Pacific",
  middle_east: "Middle East", latin_america: "Latin America", africa: "Africa",
};

const formatDate = (ts: number): string =>
  new Date(ts * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

function parseSafe(json: string): string[] {
  try { return JSON.parse(json); } catch { return []; }
}

interface Props {
  registrations: PendingRegistration[];
  onApprove: (manufacturerId: number) => Promise<void>;
  onReject: (manufacturerId: number, reason?: string) => Promise<void>;
}

export default function PendingRegistrationsList({ registrations, onApprove, onReject }: Props): React.ReactElement {
  const [actionId, setActionId] = useState<number | null>(null);
  const [rejectId, setRejectId] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const handleApprove = async (mfrId: number): Promise<void> => {
    setActionId(mfrId);
    await onApprove(mfrId);
    setActionId(null);
  };

  const handleReject = async (mfrId: number): Promise<void> => {
    setActionId(mfrId);
    await onReject(mfrId, rejectReason.trim() || undefined);
    setActionId(null);
    setRejectId(null);
    setRejectReason("");
  };

  if (registrations.length === 0) {
    return <p className="text-sm text-slate-500 mb-6">No pending registrations.</p>;
  }

  return (
    <div className="space-y-3 mb-6">
      {registrations.map((reg) => {
        const chemistries = parseSafe(reg.chemistriesOffered);
        const regions = parseSafe(reg.regionsServed);
        const isActing = actionId === reg.manufacturerId;

        return (
          <div key={reg.id} className="bg-slate-800/50 border border-slate-700 rounded-lg p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="font-medium text-slate-100">{reg.companyName}</div>
                <div className="text-sm text-slate-400 mt-0.5">
                  {reg.firstName} {reg.lastName} &middot; {reg.email}
                </div>
                <div className="text-xs text-slate-500 mt-1">Registered {formatDate(reg.registeredAt)}</div>

                {chemistries.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-2">
                    {chemistries.map((c) => (
                      <span key={c} className="text-xs px-1.5 py-0.5 rounded bg-cyan-900/40 border border-cyan-700/40 text-cyan-200">
                        {CHEMISTRY_LABELS[c] ?? c}
                      </span>
                    ))}
                  </div>
                )}
                {regions.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1">
                    {regions.map((r) => (
                      <span key={r} className="text-xs px-1.5 py-0.5 rounded bg-slate-700/60 text-slate-300">
                        {REGION_LABELS[r] ?? r}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex gap-2 shrink-0">
                {isActing ? (
                  <span className="text-xs text-slate-400">Processing...</span>
                ) : rejectId === reg.manufacturerId ? (
                  <div className="flex flex-col gap-1.5 w-48">
                    <textarea
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="Rejection reason (optional)"
                      rows={2}
                      className="text-xs px-2 py-1.5 rounded bg-slate-800 border border-slate-600 text-white placeholder:text-slate-500 resize-none"
                    />
                    <div className="flex gap-1.5">
                      <button onClick={() => handleReject(reg.manufacturerId)}
                        className="flex-1 text-xs px-2 py-1 bg-red-800 hover:bg-red-700 text-red-200 rounded min-h-[36px]">
                        Confirm Reject
                      </button>
                      <button onClick={() => { setRejectId(null); setRejectReason(""); }}
                        className="text-xs px-2 py-1 bg-slate-700 hover:bg-slate-600 text-slate-300 rounded min-h-[36px]">
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <button onClick={() => handleApprove(reg.manufacturerId)}
                      className="text-xs px-3 py-1.5 bg-green-800 hover:bg-green-700 text-green-200 rounded min-h-[36px]">
                      Approve
                    </button>
                    <button onClick={() => setRejectId(reg.manufacturerId)}
                      className="text-xs px-3 py-1.5 bg-red-900/60 hover:bg-red-800 text-red-200 rounded min-h-[36px]">
                      Reject
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
