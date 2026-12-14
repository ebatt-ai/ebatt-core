"use client";

/**
 * Slide-out feedback panel (right edge, 420px).
 * The panel frame: the auth check, the tab bar (Bug Report, Suggestion and, when the
 * testimonials switch is on, Testimonial) and the shared chrome. The issue form and the
 * testimonial panel both stay mounted while the panel is open, with the inactive one hidden,
 * so a tab switch never discards a draft.
 */
import { useState, useEffect, useRef } from "react";
import { useFeedback } from "./FeedbackProvider";
import { FEEDBACK_TYPES, type FeedbackType } from "@/lib/feedback/schemas";
import FeedbackIssueForm from "./FeedbackIssueForm";
import FeedbackSignInPrompt from "./FeedbackSignInPrompt";
import { TestimonialPanel, type MineResult } from "./TestimonialPanel";

type PanelTab = FeedbackType | "testimonial";

const ISSUE_TABS: ReadonlyArray<{ id: FeedbackType; label: string }> = FEEDBACK_TYPES.map(
  (type) => ({ id: type, label: type === "bug" ? "Bug Report" : "Suggestion" }),
);

export default function FeedbackPanel(): React.ReactElement {
  const { isOpen, defaultType, defaultTitle, close } = useFeedback();
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [activeTab, setActiveTab] = useState<PanelTab>(defaultType);
  const [issueSuccess, setIssueSuccess] = useState(false);
  const [mine, setMine] = useState<MineResult | null>(null);
  const [testimonialOpened, setTestimonialOpened] = useState(false);

  const panelRef = useRef<HTMLDivElement>(null);

  // Auth check
  useEffect(() => {
    if (!isOpen) return;
    fetch("/api/auth/check", { cache: "no-store" })
      .then((res) => setIsAuthenticated(res.ok))
      .catch(() => setIsAuthenticated(false));
  }, [isOpen]);

  // Reset the tab and the success state on every open (and when the requested default changes).
  // On close, also drop the selected tab and the testimonial latch: otherwise the next open's
  // first commit still carries `activeTab === "testimonial"` and the old `mine`, and the latch
  // effect below would mount the testimonial panel before the author selected it.
  useEffect(() => {
    setActiveTab(defaultType);
    if (!isOpen) {
      setTestimonialOpened(false);
      return;
    }
    setIssueSuccess(false);
  }, [isOpen, defaultType]);

  // The third tab exists only when the route says so. setMine(null) lives here, not in the
  // reset effect: a second open("suggestion", …) while the panel is open must keep the fetched
  // record (A12). A 401/404/non-200/unparseable answer is "no tab", never an error message.
  useEffect(() => {
    if (!isOpen || isAuthenticated !== true) return;
    let cancelled = false;
    setMine(null);
    fetch("/api/v1/testimonials/mine", { cache: "no-store", credentials: "same-origin" })
      .then(async (res) => {
        if (!res.ok) return null;
        const data = (await res.json()) as { result?: { enabled?: boolean } };
        return data.result?.enabled === true ? (data.result as MineResult) : null;
      })
      .then((value) => {
        if (!cancelled) setMine(value);
      })
      .catch(() => {
        if (!cancelled) setMine(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, isAuthenticated]);

  // The testimonial panel mounts the first time its tab is selected and stays mounted until
  // the panel closes, so an author who never opens it causes no second `mine` request.
  useEffect(() => {
    if (activeTab === "testimonial" && mine !== null) setTestimonialOpened(true);
  }, [activeTab, mine]);

  if (!isOpen) return <></>;

  // Loading auth
  if (isAuthenticated === null) {
    return (
      <PanelShell onClose={close} panelRef={panelRef}>
        <div className="flex h-40 items-center justify-center">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-slate-600 border-t-cyan-400" />
        </div>
      </PanelShell>
    );
  }

  // Auth gate
  if (!isAuthenticated) {
    return (
      <PanelShell onClose={close} panelRef={panelRef}>
        <FeedbackSignInPrompt />
      </PanelShell>
    );
  }

  const active: PanelTab =
    activeTab === "testimonial" && mine === null ? defaultType : activeTab;
  const tabs: ReadonlyArray<{ id: PanelTab; label: string }> = [
    ...ISSUE_TABS,
    ...(mine !== null ? [{ id: "testimonial" as const, label: "Testimonial" }] : []),
  ];

  return (
    <PanelShell onClose={close} panelRef={panelRef}>
      {(!issueSuccess || active === "testimonial") && (
        <div className="mb-4 flex rounded-lg bg-slate-800 p-1">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 rounded-md py-1.5 text-sm font-medium transition-colors ${
                active === tab.id
                  ? "bg-blue-600 text-white"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}
      <div hidden={active === "testimonial"}>
        <FeedbackIssueForm
          type={active === "testimonial" ? defaultType : active}
          defaultTitle={defaultTitle}
          onSuccessChange={setIssueSuccess}
        />
      </div>
      {testimonialOpened && mine !== null && (
        <div hidden={active !== "testimonial"}>
          <TestimonialPanel initial={mine} />
        </div>
      )}
    </PanelShell>
  );
}

/** Shared panel chrome: backdrop, slide-out container, header, close button. Unchanged. */
function PanelShell({
  children,
  onClose,
  panelRef,
}: {
  children: React.ReactNode;
  onClose: () => void;
  panelRef: React.RefObject<HTMLDivElement | null>;
}): React.ReactElement {
  return (
    <>
      {/* Backdrop */}
      <div
        data-feedback-backdrop
        className="fixed inset-0 z-50 bg-black/50 transition-opacity"
      />
      {/* Panel */}
      <div
        ref={panelRef}
        data-feedback-panel
        className="fixed right-0 top-0 z-50 flex h-full w-full max-w-[420px] flex-col bg-slate-900 shadow-2xl animate-in slide-in-from-right duration-200"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <h2 className="text-base font-semibold text-white">Feedback</h2>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
            aria-label="Close feedback panel"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        {/* Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {children}
        </div>
      </div>
    </>
  );
}
