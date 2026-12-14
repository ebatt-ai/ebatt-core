"use client";

import { useState, useRef, useCallback, useContext, useEffect } from "react";
import { ProjectCtx, type ProviderStatus } from "@/contexts/ProjectContextProvider";
import {
  EXTRACTION_STALL_MS,
  failureSentence,
  isExtractionFailureCode,
  storedFailureCode,
} from "@/lib/project-documents/extraction-failure";

const ACCEPTED_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "image/png",
  "image/jpeg",
  "image/webp",
  "text/csv",
];

const ACCEPT_STRING = ".pdf,.docx,.png,.jpg,.jpeg,.webp,.csv";

const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20MB (server enforces per-type limits)

/** EBATT-927: slack after the stall limit so a status write in flight is not read as stalled. */
const STALL_CHECK_MARGIN_MS = 5_000;

interface UploadResult {
  uploadId: string;
  filename: string;
  fileType: string;
  status: string;
  projectType?: string;
  confidence?: number;
  extractedParams?: Record<string, unknown>;
  gaps?: string[];
  // EBATT-264: deterministic CSV load-list parse (status === "parsed").
  proposedLoadPatch?: {
    loadProfile: {
      presetId: null;
      steps: Array<{ durationMinutes: number; loadKw: number; label: string }>;
    };
  };
  loadSummary?: string;
  loadStatus?: "ok" | "needsVoltage" | "empty";
  ampsOnlyCount?: number;
  skippedCount?: number;
  // EBATT-539: the project the upload was filed to (null when not filed).
  projectId?: string | null;
  // EBATT-539: the doc_register row the filed upload created or reused.
  filedDocId?: string | null;
  // EBATT-539: the filed document's register number.
  docNumber?: string | null;
  // EBATT-777 (A1): why extraction failed, as eBatt's sentence for the stored code — never the stored text (#1125).
  failureNotice?: string;
  // EBATT-927: the 60 s poll ended while the row was still 'extracting'.
  timedOut?: boolean;
}

interface UseFileUploadReturn {
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  uploading: boolean;
  uploadError: string | null;
  acceptString: string;
  openFilePicker: () => void;
  handleFileChange: (e: React.ChangeEvent<HTMLInputElement>) => Promise<void>;
  clearError: () => void;
}

/**
 * EBATT-539 (D-9): the project an upload is filed to — the active project, or,
 * while the provider is still activating it on first load, the `?projectId` the
 * page was opened with (ProjectContextProvider activates in a mount effect, so an
 * upload can fire before that fetch resolves — #1141 J1). Never a project the
 * provider failed to load, and none without a provider.
 */
export function resolveUploadProjectId(
  project: { id: string } | null,
  status: ProviderStatus | null,
  search: string,
): string | null {
  if (project) return project.id;
  if (status === "idle" || status === "loading") {
    return new URLSearchParams(search).get("projectId");
  }
  return null;
}

export function useFileUpload(
  onSuccess: (result: UploadResult, filename: string) => void,
): UseFileUploadReturn {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadingRef = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  // Null-safe like useActiveProject(): the Assistant also renders in tests with no provider.
  const projectCtx = useContext(ProjectCtx);
  const activeProject = projectCtx?.project ?? null;
  const providerStatus = projectCtx?.status ?? null;

  const openFilePicker = useCallback((): void => {
    fileInputRef.current?.click();
  }, []);

  const clearError = useCallback((): void => {
    setUploadError(null);
  }, []);

  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearStallTimer = useCallback((): void => {
    if (stallTimerRef.current !== null) {
      clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  }, []);

  // EBATT-927: clear the one delayed check when the Assistant unmounts; the
  // server pair (status flag + retry) remains the durable escape for any later
  // caller.
  useEffect(() => clearStallTimer, [clearStallTimer]);

  const scheduleStallCheck = useCallback(
    (uploadId: string, extractingObservedAt: number): void => {
      clearStallTimer();
      const delay = Math.max(
        0,
        EXTRACTION_STALL_MS -
          (Date.now() - extractingObservedAt) +
          STALL_CHECK_MARGIN_MS,
      );
      stallTimerRef.current = setTimeout(() => {
        stallTimerRef.current = null;
        void (async () => {
          const res = await fetch(
            `/api/v1/project-documents/${uploadId}/status`,
            { credentials: "include" },
          );
          if (!res.ok) return;
          const data = await res.json();
          if (data?.result?.stalled !== true) return;

          setUploadError("Extraction stalled — retrying…");
          const retry = await fetch(
            `/api/v1/project-documents/${uploadId}/retry`,
            { method: "POST", credentials: "include" },
          );
          const body = await retry.json().catch(() => null);
          if (retry.ok) {
            const code = body?.result?.failureCode;
            setUploadError(
              isExtractionFailureCode(code)
                ? `Extraction stalled — retried; extraction failed. ${failureSentence(code)}`
                : "Extraction stalled — retried.",
            );
            return;
          }
          const reason =
            typeof body?.error?.message === "string"
              ? body.error.message
              : `retry refused (${retry.status})`;
          setUploadError(`Extraction stalled — retry failed: ${reason}`);
        })().catch(() => {
          setUploadError("Extraction stalled — retry failed.");
        });
      }, delay);
    },
    [clearStallTimer],
  );

  const handleFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
      const file = e.target.files?.[0];
      // Reset input so re-selecting the same file triggers onChange
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (!file) return;
      // EBATT-981 (#3344): one pick uploads once. The ref, not `uploading`, is checked because
      // two change events in one render can both read the stale state value.
      if (uploadingRef.current) return;

      // Client-side MIME validation. Browsers report a blank or
      // "application/vnd.ms-excel" type for .csv, so accept on the name suffix
      // too (EBATT-264).
      const isCsvByName = file.name.toLowerCase().endsWith(".csv");
      if (!ACCEPTED_TYPES.includes(file.type) && !isCsvByName) {
        setUploadError(
          `Unsupported file type: ${file.type || file.name.split(".").pop()}. Accepted: PDF, DOCX, PNG, JPG, WEBP, CSV.`,
        );
        return;
      }

      // Client-side size validation
      if (file.size > MAX_FILE_SIZE_BYTES) {
        setUploadError(
          `File too large (${(file.size / 1024 / 1024).toFixed(1)}MB). Maximum: 20MB.`,
        );
        return;
      }

      setUploadError(null);
      uploadingRef.current = true;
      setUploading(true);

      try {
        const formData = new FormData();
        formData.append("file", file);
        const projectId = resolveUploadProjectId(activeProject, providerStatus, window.location.search);
        if (projectId) formData.append("projectId", projectId);

        const res = await fetch("/api/v1/project-documents/upload", {
          method: "POST",
          credentials: "include",
          body: formData,
        });

        const data = await res.json();

        if (!res.ok) {
          const msg =
            data?.detail ?? data?.error ?? `Upload failed (${res.status})`;
          setUploadError(msg);
          return;
        }

        const result = data.result as UploadResult;

        // If extraction is running in background, poll for completion
        if (result.status === "extracting") {
          // EBATT-927: the row was set 'extracting' immediately before this
          // response, so this is the age base for the one delayed stall check.
          const extractingObservedAt = Date.now();
          const finalResult = await pollExtractionStatus(result.uploadId);
          onSuccess({ ...result, ...finalResult }, file.name);
          if (finalResult.status === "extracting") {
            scheduleStallCheck(result.uploadId, extractingObservedAt);
          }
        } else {
          onSuccess(result, file.name);
        }
      } catch (err) {
        setUploadError(
          err instanceof Error ? err.message : "Upload failed. Please try again.",
        );
      } finally {
        uploadingRef.current = false;
        setUploading(false);
      }
    },
    [onSuccess, activeProject, providerStatus, scheduleStallCheck],
  );

  return {
    fileInputRef,
    uploading,
    uploadError,
    acceptString: ACCEPT_STRING,
    openFilePicker,
    handleFileChange,
    clearError,
  };
}

const POLL_INTERVAL_MS = 2000;
const POLL_MAX_ATTEMPTS = 30; // 60 seconds max

/** Poll extraction status until complete or timeout. */
async function pollExtractionStatus(
  uploadId: string,
): Promise<Partial<UploadResult>> {
  for (let i = 0; i < POLL_MAX_ATTEMPTS; i++) {
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));

    const res = await fetch(`/api/v1/project-documents/${uploadId}/status`, {
      credentials: "include",
    });

    if (!res.ok) continue;

    const data = await res.json();
    const result = data.result;

    if (result?.status === "review" || result?.status === "error") {
      // EBATT-544 (#1125): a failed upload's stored text never leaves this hook; EBATT-777 passes
      // only the sentence for its stored code (extraction-failure.ts).
      return {
        status: result.status,
        projectType: result.projectType,
        confidence: result.confidence,
        ...(result.status === "review" ? { extractedParams: result.extractedParams } : {}),
        ...(result.status === "error"
          ? { failureNotice: failureSentence(storedFailureCode(result.extractedParams) ?? "unknown") }
          : {}),
      };
    }
    // Still extracting — continue polling
  }

  // Timeout — the stored status was 'extracting' on every answer.
  return { status: "extracting", timedOut: true };
}
