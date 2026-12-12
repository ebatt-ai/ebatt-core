"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import {
  APPLICATION_CATEGORIES,
  PROJECT_CODE_REGEX,
} from "@/lib/project-context/schemas";
import { useProjectContext } from "@/hooks/useProjectContext";
import { useToast } from "@/components/ui/ToastProvider";

type ApplicationCategory = (typeof APPLICATION_CATEGORIES)[number];

interface ProjectCreateModalProps {
  open: boolean;
  onClose: () => void;
  onCreated?: (projectId: string) => void;
  /** EBATT-604: the name the form opens with (trimmed). Absent ⇒ empty — the /projects/new behaviour. */
  initialName?: string;
}

const CATEGORY_LABELS: Record<ApplicationCategory, string> = {
  telecom: "Telecom / BTS",
  substation: "Substation",
  data_center: "Data centre",
  off_grid: "Off-grid / remote site",
  ups: "UPS / critical power",
  hybrid: "Hybrid energy",
  other: "Other",
};

// BUG-FIX-147: ISO 3166-1 alpha-2 codes for the operator-curated supported set
// (mirrors COMPLIANCE_BY_COUNTRY keys in src/lib/regional-compliance.ts). Empty
// selection (= AI uses generic guidance) is the default.
const COUNTRY_OPTIONS: ReadonlyArray<{ code: string; label: string }> = [
  { code: "AU", label: "Australia" },
  { code: "NZ", label: "New Zealand" },
  { code: "US", label: "United States" },
  { code: "GB", label: "United Kingdom" },
  { code: "DE", label: "Germany" },
];

export default function ProjectCreateModal({
  open,
  onClose,
  onCreated,
  initialName,
}: ProjectCreateModalProps): React.ReactElement | null {
  const { createProject } = useProjectContext();
  const toast = useToast();

  const [name, setName] = useState("");
  const [application, setApplication] = useState<ApplicationCategory | "">("");
  const [projectCode, setProjectCode] = useState("");
  const [projectCodeError, setProjectCodeError] = useState<string | null>(null);
  const [country, setCountry] = useState("");
  const [region, setRegion] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // EBATT-498: one-shot latch for a create that has already succeeded. Releasing
  // `submitting` re-enables the submit button (required: an in-flight create must
  // stay escapable, and the button must come back on the error path), but on
  // /projects/new `onCreated` is only a router.push — nothing unmounts this
  // modal and the form still holds the name, so without this guard a second
  // click during the navigation creates a SECOND project row. A ref, not state:
  // it must take effect within the same click, before any re-render.
  const createdRef = useRef(false);
  const nameInputRef = useRef<HTMLInputElement>(null);

  // Reset form when modal opens
  useEffect(() => {
    if (open) {
      setName(initialName?.trim() ?? "");
      setApplication("");
      setProjectCode("");
      setProjectCodeError(null);
      setCountry("");
      setRegion("");
      setError(null);
      setSubmitting(false);
      createdRef.current = false;
      // EBATT-604: focus here, after autoFocus. On the attach path the picker's Modal
      // unmounts in this same commit and its focus-restore cleanup (Modal.tsx:94-101)
      // runs before this mount effect, so the name field ends focused either way.
      nameInputRef.current?.focus();
    }
  }, [open, initialName]);

  // ESC key handler
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      // EBATT-604: keep this ESC from reaching window. Cancelling remounts the picker Modal,
      // whose window ESC listener can be attached before the event gets there.
      e.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  const handleBackdropClick = useCallback(
    (e: React.MouseEvent): void => {
      if (e.target === e.currentTarget) onClose();
    },
    [onClose],
  );

  const handleSubmit = useCallback(
    async (e: React.FormEvent): Promise<void> => {
      e.preventDefault();
      // EBATT-498: the create already landed and we are waiting on the caller's
      // navigation. Re-entry here would duplicate the project — project_contexts
      // has no name-uniqueness index to catch it.
      if (createdRef.current) return;
      const trimmed = name.trim();
      if (!trimmed) {
        setError("Project name is required.");
        return;
      }
      if (trimmed.length > 200) {
        setError("Project name must be 200 characters or fewer.");
        return;
      }

      // Project code is optional. If present, uppercase + validate against regex.
      const trimmedCode = projectCode.trim().toUpperCase();
      if (trimmedCode && !PROJECT_CODE_REGEX.test(trimmedCode)) {
        setProjectCodeError(
          "2–20 chars: uppercase letters, digits, hyphens only.",
        );
        return;
      }

      setSubmitting(true);
      setError(null);
      setProjectCodeError(null);

      try {
        const patch: {
          application?: ApplicationCategory;
          projectCode?: string;
          country?: string;
          region?: string;
        } = {};
        if (application) patch.application = application;
        if (trimmedCode) patch.projectCode = trimmedCode;
        if (country) patch.country = country;
        const trimmedRegion = region.trim();
        if (trimmedRegion) patch.region = trimmedRegion;
        const project = await createProject(trimmed, patch);
        // EBATT-498: the row exists from here on — close the re-entry window
        // before anything re-enables the submit button. Deliberately NOT set on
        // the catch path: a failed create must stay retryable.
        createdRef.current = true;
        // EBATT-498: the latch used to be cleared only in the catch below, so a
        // successful create left `submitting` true for as long as the modal
        // stayed mounted. Clear it BEFORE onCreated — on the AttachToProjectModal
        // path onCreated unmounts this component synchronously.
        setSubmitting(false);
        toast.ok("Project created", trimmed);
        if (onCreated) {
          // #39: do NOT also call onClose() here — the caller navigates, and a
          // trailing onClose() races a router.push("/") against /projects/{id}.
          onCreated(project.id);
        } else {
          onClose();
        }
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Failed to create project.",
        );
        setSubmitting(false);
      }
    },
    [name, application, projectCode, country, region, createProject, onCreated, onClose, toast],
  );

  const handleProjectCodeBlur = useCallback((): void => {
    const trimmed = projectCode.trim().toUpperCase();
    if (trimmed && !PROJECT_CODE_REGEX.test(trimmed)) {
      setProjectCodeError(
        "2–20 chars: uppercase letters, digits, hyphens only.",
      );
    } else {
      setProjectCodeError(null);
    }
  }, [projectCode]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      onClick={handleBackdropClick}
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-create-title"
    >
      <div className="relative w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-700">
          <h2
            id="project-create-title"
            className="text-lg font-semibold text-white"
          >
            New Project
          </h2>
          {/* EBATT-498: never disabled — an in-flight create must stay
              escapable. The aria-label is the button's only accessible name
              (its child is an icon). */}
          <button
            onClick={onClose}
            aria-label="Close"
            className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="px-6 py-5 space-y-4">
          {error && (
            <div className="px-3 py-2 text-sm text-red-300 bg-red-900/30 border border-red-800 rounded-lg">
              {error}
            </div>
          )}

          <div>
            <label
              htmlFor="project-name"
              className="block text-sm font-medium text-slate-300 mb-1"
            >
              Project name
            </label>
            <input
              id="project-name"
              ref={nameInputRef}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={submitting}
              autoFocus
              maxLength={200}
              placeholder="e.g. Substation Alpha — 48V backup"
              className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:opacity-50"
            />
          </div>

          <div>
            <label
              htmlFor="project-code"
              className="block text-sm font-medium text-slate-300 mb-1"
            >
              Project code <span className="text-slate-500">(optional)</span>
            </label>
            <input
              id="project-code"
              type="text"
              value={projectCode}
              onChange={(e) => setProjectCode(e.target.value)}
              onBlur={handleProjectCodeBlur}
              disabled={submitting}
              maxLength={20}
              pattern="[A-Z0-9-]{2,20}"
              placeholder="e.g. DC-ALPHA (leave blank for auto-generated)"
              className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:opacity-50 uppercase"
            />
            <p className="mt-1 text-xs text-slate-400">
              Uppercase letters, digits, and hyphens. 2–20 chars. Cannot be
              changed after creation.
            </p>
            {projectCodeError && (
              <p className="mt-1 text-xs text-red-400">{projectCodeError}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="project-application"
              className="block text-sm font-medium text-slate-300 mb-1"
            >
              Application
            </label>
            <select
              id="project-application"
              value={application}
              onChange={(e) =>
                setApplication(e.target.value as ApplicationCategory | "")
              }
              disabled={submitting}
              className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:opacity-50"
            >
              <option value="">Not specified</option>
              {APPLICATION_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>
          </div>

          {/* BUG-FIX-147: Country selector enables regional vendor + compliance
              hints in the AI Assistant via assembleProjectContext. */}
          <div>
            <label
              htmlFor="project-country"
              className="block text-sm font-medium text-slate-300 mb-1"
            >
              Country <span className="text-slate-500">(optional)</span>
            </label>
            <select
              id="project-country"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              disabled={submitting}
              className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:opacity-50"
            >
              <option value="">Not specified</option>
              {COUNTRY_OPTIONS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-slate-400">
              Drives AI Assistant regional vendor and compliance hints.
            </p>
          </div>

          {country && (
            <div>
              <label
                htmlFor="project-region"
                className="block text-sm font-medium text-slate-300 mb-1"
              >
                Region <span className="text-slate-500">(optional)</span>
              </label>
              <input
                id="project-region"
                type="text"
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                disabled={submitting}
                maxLength={120}
                placeholder="e.g. Victoria, NSW"
                className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:opacity-50"
              />
            </div>
          )}

          {/* Actions */}
          <div className="flex justify-end gap-3 pt-2">
            {/* EBATT-498: never disabled, same reason as the header X above.
                Cancelling mid-flight does not abort the server-side insert —
                the project is still created (spec §2). */}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors disabled:opacity-50"
            >
              {submitting ? "Creating..." : "Create Project"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
