"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import type { UserRole } from "@/lib/auth/types";
import {
  roleBadgeColor,
  type AdminUserSummary,
  type PaginationInfo,
} from "@/components/admin/UserTable";
import UsersTab from "@/components/admin/UsersTab";
import {
  visibleAdminTabs,
  DEFAULT_ADMIN_TAB,
  type AdminTab,
  type AdminTabContext,
} from "./admin-tabs";

interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
}

type AuthState = "loading" | "unauthenticated" | "forbidden" | "ready";

export default function AdminDashboardClient(): React.ReactElement {
  const [authState, setAuthState] = useState<AuthState>("loading");
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>(DEFAULT_ADMIN_TAB);
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [pagination, setPagination] = useState<PaginationInfo | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
  const [statementsEnabled, setStatementsEnabled] = useState(false);
  const [testimonialsEnabled, setTestimonialsEnabled] = useState(false);

  useEffect(() => {
    fetch("/api/auth/check", { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) {
          setAuthState("unauthenticated");
          return;
        }
        const data = await res.json();
        if (!data.authenticated || !data.user) {
          setAuthState("unauthenticated");
          return;
        }
        const role = data.user.role as UserRole;
        if (role !== "admin" && role !== "super_admin") {
          setAuthState("forbidden");
          return;
        }
        setCurrentUser({ id: data.user.id, email: data.user.email, role });
        setAuthState("ready");
      })
      .catch(() => setAuthState("unauthenticated"));
  }, []);

  const fetchUsers = useCallback(async (targetPage: number) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/v1/admin/users?page=${targetPage}&pageSize=20`,
        { credentials: "include", cache: "no-store" },
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        setError(errData?.error?.message ?? `Error ${res.status}`);
        return;
      }
      const data = await res.json();
      setUsers(data.result.users);
      setPagination(data.result.pagination);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch users");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authState === "ready") {
      fetchUsers(page);
    }
  }, [authState, page, fetchUsers]);

  useEffect(() => {
    if (authState !== "ready") return;
    let cancelled = false;
    fetch("/api/v1/admin/statements?probe=1", { credentials: "include", cache: "no-store" })
      .then((res) => { if (!cancelled) setStatementsEnabled(res.ok); })
      .catch(() => { if (!cancelled) setStatementsEnabled(false); });
    return () => { cancelled = true; };
  }, [authState]);

  useEffect(() => {
    if (authState !== "ready") return;
    let cancelled = false;
    fetch("/api/v1/admin/testimonials?probe=1", { credentials: "include", cache: "no-store" })
      .then((res) => { if (!cancelled) setTestimonialsEnabled(res.ok); })
      .catch(() => { if (!cancelled) setTestimonialsEnabled(false); });
    return () => { cancelled = true; };
  }, [authState]);

  const handleRoleChange = async (
    userId: string,
    newRole: UserRole,
  ): Promise<void> => {
    setUpdatingUserId(userId);
    setError(null);
    try {
      const res = await fetch(`/api/v1/admin/users/${userId}/role`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: newRole }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        setError(errData?.error?.message ?? `Error ${res.status}`);
        return;
      }
      setUsers((prev) =>
        prev.map((u) => (u.id === userId ? { ...u, role: newRole } : u)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update role");
    } finally {
      setUpdatingUserId(null);
    }
  };

  if (authState === "loading") {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="text-slate-400">Loading...</div>
      </div>
    );
  }

  if (authState === "unauthenticated") {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center px-4">
        <div className="bg-amber-900/30 border border-amber-600/40 rounded-lg p-6 max-w-md text-center">
          <h2 className="text-lg font-semibold text-amber-200 mb-2">
            Authentication Required
          </h2>
          <p className="text-slate-300 mb-4">
            Please log in to access the admin dashboard.
          </p>
          <Link
            href="/auth/login"
            className="inline-block bg-amber-600 hover:bg-amber-500 text-white px-4 py-2 rounded min-h-[44px]"
          >
            Log In
          </Link>
        </div>
      </div>
    );
  }

  if (authState === "forbidden") {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center px-4">
        <div className="bg-red-900/30 border border-red-600/40 rounded-lg p-6 max-w-md text-center">
          <h2 className="text-lg font-semibold text-red-200 mb-2">
            Access Denied
          </h2>
          <p className="text-slate-300">
            You do not have admin privileges to access this page.
          </p>
        </div>
      </div>
    );
  }

  const isSuperAdmin = currentUser?.role === "super_admin";

  // Declared after isSuperAdmin (which it reads) to avoid a TDZ error.
  // Constructing this element on every render is not a behaviour change:
  // building a React element is an object literal — it does not invoke
  // UsersTab, run hooks, or fire effects. React mounts it only when the
  // registry's render() returns it.
  const usersPanel = (
    <UsersTab
      users={users}
      pagination={pagination}
      loading={loading}
      page={page}
      currentUserId={currentUser?.id ?? ""}
      isSuperAdmin={isSuperAdmin}
      updatingUserId={updatingUserId}
      onRoleChange={handleRoleChange}
      onPageChange={setPage}
    />
  );

  const enabledFeatures = new Set<string>();
  if (statementsEnabled) enabledFeatures.add("statements");
  if (testimonialsEnabled) enabledFeatures.add("testimonials");
  const visibleTabs = visibleAdminTabs(
    isSuperAdmin ? "super_admin" : "admin",
    enabledFeatures,
  );
  const activeDefinition = visibleTabs.find((tab) => tab.id === activeTab);
  const tabContext: AdminTabContext = { usersPanel };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 px-4 py-8">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-2xl font-bold">Admin Dashboard</h1>
          <div className="flex items-center gap-3">
            {isSuperAdmin && (
              <Link
                href="/admin-atlas-7"
                className="text-sm text-cyan-300 hover:text-cyan-200 min-h-[44px]"
              >
                Atlas Review →
              </Link>
            )}
            {currentUser && (
              <span
                className={`text-xs px-2 py-1 rounded border ${roleBadgeColor(currentUser.role)}`}
              >
                {currentUser.role}
              </span>
            )}
          </div>
        </div>

        {/* Tab bar */}
        <div className="flex flex-wrap gap-1 mb-4 border-b border-slate-700">
          {visibleTabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors min-h-[44px] ${
                activeTab === tab.id
                  ? "border-cyan-500 text-cyan-300"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="bg-red-900/30 border border-red-600/40 rounded-lg p-3 mb-4 text-red-200 text-sm">
            {error}
          </div>
        )}

        {/* Tab content */}
        {activeDefinition?.render(tabContext)}
      </div>
    </div>
  );
}
