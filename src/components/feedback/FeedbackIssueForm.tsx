"use client";

/**
 * EBATT-970: the Bug Report / Suggestion form, moved out of FeedbackPanel with no copy or logic
 * change. The old in-form type toggle is now the panel's tab bar, so `type` arrives as a prop.
 */
import { useCallback, useEffect, useState } from "react";
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_PRIORITIES,
  type FeedbackCategory,
  type FeedbackPriority,
  type FeedbackType,
} from "@/lib/feedback/schemas";
import ScreenshotCapture from "./ScreenshotCapture";
import { FeedbackIssueSuccess } from "./FeedbackIssueSuccess";
import { PublicNoticeTick, SubmitHint } from "./PublicNoticeParts";
import { CATEGORY_LABELS, PRIORITY_LABELS, detectCategory } from "./feedback-issue-meta";

type SubmitState = "idle" | "submitting" | "success" | "error";

export interface FeedbackIssueFormProps {
  type: FeedbackType;
  defaultTitle: string;
  onSuccessChange: (success: boolean) => void;
}

export default function FeedbackIssueForm({
  type,
  defaultTitle,
  onSuccessChange,
}: FeedbackIssueFormProps): React.ReactElement {
  const [title, setTitle] = useState(defaultTitle);
  const [seededTitle, setSeededTitle] = useState(defaultTitle);
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<FeedbackPriority>("medium");
  const [category, setCategory] = useState<FeedbackCategory>("other");
  const [pageUrl, setPageUrl] = useState("");
  const [screenshot, setScreenshot] = useState<string | null>(null);
  const [submitState, setSubmitState] = useState<SubmitState>("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const [issueNumber, setIssueNumber] = useState<number | null>(null);
  const [noticeAccepted, setNoticeAccepted] = useState(false);
  const [publicRef, setPublicRef] = useState<string | null>(null);
  const [listed, setListed] = useState(false);

  // The form is mounted only while the panel is open, so mount-time autofill replaces the old
  // per-open effect for the URL and category.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = window.location.href;
    setPageUrl(url);
    setCategory(detectCategory(url));
  }, []);

  // Re-seed the title when the panel is opened again with a new default while it stays open.
  // Done during render, not in an effect: an effect also runs just after mount, where it can
  // overwrite the first thing the user typed.
  if (seededTitle !== defaultTitle) {
    setSeededTitle(defaultTitle);
    setTitle(defaultTitle);
  }

  const resetForm = useCallback((): void => {
    setTitle("");
    setDescription("");
    setPriority("medium");
    setScreenshot(null);
    setSubmitState("idle");
    setErrorMsg("");
    setIssueNumber(null);
    setNoticeAccepted(false);
    setPublicRef(null);
    setListed(false);
    onSuccessChange(false);
  }, [onSuccessChange]);

  const handleSubmit = useCallback(async (): Promise<void> => {
    if (submitState === "submitting") return;
    setSubmitState("submitting");
    setErrorMsg("");

    try {
      const res = await fetch("/api/v1/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          type,
          title,
          description,
          priority,
          category,
          pageUrl,
          screenshotBase64: screenshot ?? undefined,
          userAgent: navigator.userAgent,
          publicNoticeAccepted: noticeAccepted,
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        const serverMessage = data.error?.message ?? data.error ?? "Submission failed";
        setSubmitState("error");
        setErrorMsg(
          res.status === 400
            ? "Submission failed"
            : typeof serverMessage === "string"
              ? serverMessage
              : JSON.stringify(serverMessage),
        );
        return;
      }

      const returnedNumber = data.result?.githubIssue?.number;
      setIssueNumber(typeof returnedNumber === "number" ? returnedNumber : null);
      const returnedRef = data.result?.publicRef;
      const returnedListed = data.result?.listed;
      setPublicRef(typeof returnedRef === "string" ? returnedRef : null);
      setListed(returnedListed === true);
      setSubmitState("success");
      onSuccessChange(true);
    } catch (err) {
      setSubmitState("error");
      setErrorMsg(err instanceof Error ? err.message : "Network error");
    }
  }, [
    submitState,
    type,
    title,
    description,
    priority,
    category,
    pageUrl,
    screenshot,
    noticeAccepted,
    onSuccessChange,
  ]);

  if (submitState === "success") {
    return (
      <FeedbackIssueSuccess
        type={type}
        issueNumber={issueNumber}
        publicRef={publicRef}
        listed={listed}
        onReset={resetForm}
      />
    );
  }

  return (
    <>
      {/* Title */}
      <label className="mb-1 block text-xs font-medium text-slate-400">Title</label>
      <input
        type="text"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={type === "bug" ? "What went wrong?" : "What would you like to see?"}
        className="mb-3 w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
        maxLength={200}
      />

      {/* Category + Priority row */}
      <div className="mb-3 grid grid-cols-2 gap-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-400">Category</label>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as FeedbackCategory)}
            className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
          >
            {FEEDBACK_CATEGORIES.map((c) => (
              <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-400">Priority</label>
          <select
            value={priority}
            onChange={(e) => setPriority(e.target.value as FeedbackPriority)}
            className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
          >
            {FEEDBACK_PRIORITIES.map((p) => (
              <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Description */}
      <label className="mb-1 block text-xs font-medium text-slate-400">Description</label>
      <textarea
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder={type === "bug" ? "Steps to reproduce, expected vs actual behavior..." : "Describe your idea..."}
        rows={4}
        className="mb-3 w-full resize-y rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
        maxLength={5000}
      />

      {/* Page URL (read-only) */}
      <label className="mb-1 block text-xs font-medium text-slate-400">Page</label>
      <input
        type="text"
        value={pageUrl}
        readOnly
        className="mb-3 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-500"
      />

      {/* Screenshot */}
      <ScreenshotCapture
        screenshot={screenshot}
        onCapture={setScreenshot}
        onClear={() => setScreenshot(null)}
      />

      <PublicNoticeTick checked={noticeAccepted} onChange={setNoticeAccepted} />

      {/* Error message */}
      {submitState === "error" && errorMsg && (
        <div className="mb-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
          {errorMsg}
        </div>
      )}

      {/* Submit */}
      <button
        onClick={handleSubmit}
        disabled={
          submitState === "submitting" || !title.trim() || !description.trim() || !noticeAccepted
        }
        className="w-full rounded-lg bg-blue-600 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {submitState === "submitting" ? (
          <span className="flex items-center justify-center gap-2">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            Submitting...
          </span>
        ) : (
          `Submit ${type === "bug" ? "Bug Report" : "Suggestion"}`
        )}
      </button>
      <SubmitHint noticeAccepted={noticeAccepted} />
    </>
  );
}
