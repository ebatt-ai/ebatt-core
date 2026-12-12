"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Mail,
  User,
  Building2,
  MessageSquare,
  CheckCircle2,
  Loader2,
  ArrowLeft,
  Send,
} from "lucide-react";
import { useToast } from "@/components/ui/ToastProvider";

const INTEREST_AREAS = [
  "Battery Sizing Calculations",
  "Hydrogen Venting Analysis",
  "Custom Engineering Report",
  "White-Label Partnership",
  "Enterprise / Multi-Tenancy",
  "API Access",
  "General Inquiry",
] as const;

type SubmitState = "idle" | "submitting" | "success" | "error";

export function ContactPageClient() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [interest, setInterest] = useState<string>("");
  const [message, setMessage] = useState("");
  const [submitState, setSubmitState] = useState<SubmitState>("idle");
  const toast = useToast();

  const canSubmit =
    name.trim().length > 0 &&
    email.trim().length > 0 &&
    interest.length > 0 &&
    message.trim().length >= 10 &&
    submitState !== "submitting";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;

    setSubmitState("submitting");

    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          company: company.trim() || undefined,
          interest,
          message: message.trim(),
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        const msg = data.error || "Something went wrong. Please try again.";
        setSubmitState("error");
        toast.fault("Form submission failed", msg);
        return;
      }

      setSubmitState("success");
    } catch {
      const msg = "Network error. Please check your connection and try again.";
      setSubmitState("error");
      toast.fault("Form submission failed", msg);
    }
  }

  if (submitState === "success") {
    return (
      <div className="min-h-screen bg-gradient-to-b from-slate-900 via-slate-900 to-slate-950 flex items-center justify-center p-4">
        <div className="max-w-md w-full text-center">
          <CheckCircle2 className="h-16 w-16 text-emerald-400 mx-auto mb-4" />
          <h1 className="text-2xl font-bold text-white mb-2">
            Message Sent
          </h1>
          <p className="text-slate-400 mb-6">
            Thank you for reaching out. We&apos;ll get back to you within 1
            business day.
          </p>
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-cyan-400 hover:text-cyan-300 transition-colors"
          >
            <ArrowLeft size={16} />
            Back to eBatt.ai
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-900 via-slate-900 to-slate-950">
      <div className="max-w-2xl mx-auto px-4 py-12">
        {/* Header */}
        <div className="mb-8">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-slate-400 hover:text-white transition-colors mb-6"
          >
            <ArrowLeft size={16} />
            Back to eBatt.ai
          </Link>
          <h1 className="text-3xl font-bold text-white mb-2">
            Contact Us
          </h1>
          <p className="text-slate-400">
            Interested in battery engineering tools, white-label solutions, or
            enterprise access? Tell us about your needs.
          </p>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Name */}
          <div>
            <label
              htmlFor="name"
              className="block text-sm font-medium text-slate-300 mb-1.5"
            >
              Name <span className="text-red-400">*</span>
            </label>
            <div className="relative">
              <User
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
              />
              <input
                id="name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                className="w-full pl-10 pr-4 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                required
              />
            </div>
          </div>

          {/* Email */}
          <div>
            <label
              htmlFor="email"
              className="block text-sm font-medium text-slate-300 mb-1.5"
            >
              Email <span className="text-red-400">*</span>
            </label>
            <div className="relative">
              <Mail
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
              />
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                className="w-full pl-10 pr-4 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                required
              />
            </div>
          </div>

          {/* Company */}
          <div>
            <label
              htmlFor="company"
              className="block text-sm font-medium text-slate-300 mb-1.5"
            >
              Company
            </label>
            <div className="relative">
              <Building2
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
              />
              <input
                id="company"
                type="text"
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                placeholder="Company name (optional)"
                className="w-full pl-10 pr-4 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
              />
            </div>
          </div>

          {/* Interest Area */}
          <div>
            <label
              htmlFor="interest"
              className="block text-sm font-medium text-slate-300 mb-1.5"
            >
              What are you interested in? <span className="text-red-400">*</span>
            </label>
            <select
              id="interest"
              value={interest}
              onChange={(e) => setInterest(e.target.value)}
              className="w-full px-4 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
              required
            >
              <option value="" disabled>
                Select an area...
              </option>
              {INTEREST_AREAS.map((area) => (
                <option key={area} value={area}>
                  {area}
                </option>
              ))}
            </select>
          </div>

          {/* Message */}
          <div>
            <label
              htmlFor="message"
              className="block text-sm font-medium text-slate-300 mb-1.5"
            >
              Message <span className="text-red-400">*</span>
            </label>
            <div className="relative">
              <MessageSquare
                size={16}
                className="absolute left-3 top-3 text-slate-500"
              />
              <textarea
                id="message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Tell us about your project or requirements (at least 10 characters)"
                rows={5}
                className="w-full pl-10 pr-4 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-cyan-500 focus:border-transparent resize-y"
                required
                minLength={10}
              />
            </div>
          </div>

          {/* Privacy link, then submit */}
          <Link
            href="/privacy"
            className="text-xs text-slate-400 underline hover:text-slate-200"
          >
            Privacy Policy
          </Link>
          <button
            type="submit"
            disabled={!canSubmit}
            className="w-full flex items-center justify-center gap-2 px-6 py-3 bg-gradient-to-r from-cyan-600 to-blue-600 text-white font-semibold rounded-lg hover:from-cyan-500 hover:to-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
          >
            {submitState === "submitting" ? (
              <>
                <Loader2 size={18} className="animate-spin" />
                Sending...
              </>
            ) : (
              <>
                <Send size={18} />
                Send Message
              </>
            )}
          </button>
        </form>

        {/* Footer note */}
        <p className="mt-6 text-xs text-slate-500 text-center">
          We typically respond within 1 business day. For urgent battery
          engineering questions, mention it in your message.
        </p>
      </div>
    </div>
  );
}
