"use client";

import UserTable, {
  type AdminUserSummary,
  type PaginationInfo,
} from "@/components/admin/UserTable";
import type { UserRole } from "@/lib/auth/types";

/** EBATT-472 Sprint 2 — the Users panel, moved verbatim out of
 *  AdminDashboardClient.tsx:168–219. Presentational only; the dashboard still
 *  owns every value and handler, and keeps the shared error banner (spec §2). */
export interface UsersTabProps {
  users: AdminUserSummary[];
  pagination: PaginationInfo | null;
  loading: boolean;
  page: number;
  currentUserId: string;
  isSuperAdmin: boolean;
  updatingUserId: string | null;
  onRoleChange: (userId: string, newRole: UserRole) => Promise<void>;
  onPageChange: (nextPage: number) => void;
}

export default function UsersTab({
  users,
  pagination,
  loading,
  page,
  currentUserId,
  isSuperAdmin,
  updatingUserId,
  onRoleChange,
  onPageChange,
}: UsersTabProps): React.ReactElement {
  return (
    <div className="bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-700">
        <h2 className="text-lg font-semibold">
          Users{" "}
          {pagination && (
            <span className="text-sm font-normal text-slate-400">
              ({pagination.total} total)
            </span>
          )}
        </h2>
      </div>

      {loading ? (
        <div className="p-8 text-center text-slate-400">Loading users...</div>
      ) : users.length === 0 ? (
        <div className="p-8 text-center text-slate-400">No users found</div>
      ) : (
        <UserTable
          users={users}
          currentUserId={currentUserId}
          isSuperAdmin={isSuperAdmin}
          updatingUserId={updatingUserId}
          onRoleChange={onRoleChange}
        />
      )}

      {pagination && pagination.totalPages > 1 && (
        <div className="px-4 py-3 border-t border-slate-700 flex items-center justify-between text-sm">
          <span className="text-slate-400">
            Page {pagination.page} of {pagination.totalPages}
          </span>
          <div className="flex gap-2">
            <button
              onClick={() => onPageChange(Math.max(1, page - 1))}
              disabled={page <= 1}
              className="px-3 py-1 bg-slate-800 border border-slate-600 rounded text-slate-300 disabled:opacity-50 min-h-[44px]"
            >
              Previous
            </button>
            <button
              onClick={() =>
                onPageChange(Math.min(pagination.totalPages, page + 1))
              }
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
