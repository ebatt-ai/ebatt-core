"use client";

import React, { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { readApiError } from "@/lib/api/read-error";

const ERROR_MESSAGES: Record<string, string> = {
  missing_token: "Login link is missing or incomplete. Please request a new one.",
  invalid_token: "Login link has expired or is invalid. Please request a new one.",
  expired_session: "Your session has expired. Please log in again.",
};

function ManufacturerLoginContent(): React.ReactElement {
  const searchParams = useSearchParams();
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const errorParam = searchParams.get("error");
    if (errorParam && ERROR_MESSAGES[errorParam]) {
      setError(ERROR_MESSAGES[errorParam]);
    }
  }, [searchParams]);

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    const trimmed = email.trim().toLowerCase();
    if (!trimmed || !trimmed.includes("@")) {
      setError("Please enter a valid email address.");
      setSubmitting(false);
      return;
    }

    try {
      const res = await fetch("/api/v1/manufacturer/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmed }),
      });

      if (!res.ok) {
        throw new Error(await readApiError(res));
      }

      setSuccess(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send login link. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
      <div className="max-w-md w-full space-y-6">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-white mb-2">Manufacturer Portal</h1>
          <p className="text-slate-400 text-sm">
            Enter your email to receive a secure login link
          </p>
        </div>

        {error && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-red-300 text-sm">
            {error}
          </div>
        )}

        {success ? (
          <div className="rounded-lg border border-green-500/30 bg-green-500/10 p-4 space-y-2">
            <p className="text-green-300 font-medium">Check your email</p>
            <p className="text-green-300/80 text-sm">
              If an account exists for that email, we've sent a secure login link.
              Click the link in your email to access the manufacturer portal.
            </p>
            <p className="text-slate-400 text-xs mt-3">
              The link expires in 15 minutes. Check your spam folder if you don't see it.
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="mfr-email" className="block text-sm font-medium text-slate-300 mb-1">
                Email Address
              </label>
              <input
                id="mfr-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@manufacturer.com"
                required
                disabled={submitting}
                className="w-full px-3 py-2.5 rounded-lg bg-slate-800 border border-slate-700 text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500 disabled:opacity-50"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-blue-600/50 text-white font-medium transition-colors"
            >
              {submitting ? "Sending..." : "Send Magic Link"}
            </button>
          </form>
        )}

        <p className="text-center text-xs text-slate-500">
          Not a registered manufacturer?{" "}
          <a href="/manufacturer/register" className="text-blue-400 hover:text-blue-300">
            Register here
          </a>{" "}
          to get started.
        </p>
      </div>
    </div>
  );
}

export default function ManufacturerLoginClient(): React.ReactElement {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-950 flex items-center justify-center">
          <div className="text-slate-400">Loading...</div>
        </div>
      }
    >
      <ManufacturerLoginContent />
    </Suspense>
  );
}
