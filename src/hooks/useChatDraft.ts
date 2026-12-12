/**
 * useChatDraft — EBATT-216 Sprint 5.
 *
 * sessionStorage-backed chat-draft persistence for the AI Assistant.
 *
 * Anon visitors can auto-save the current message list to sessionStorage
 * before being redirected through the signup flow. After they return as an
 * authenticated user in the same tab, the draft is rehydrated.
 *
 * Exports plain functions (not React hooks) because no reactive state is
 * needed — callers read/write sessionStorage imperatively. A thin
 * `useChatDraft()` convenience wrapper is exported for consumers who prefer
 * hook-style consumption.
 *
 * SSR-safe: every function is a no-op when sessionStorage is undefined.
 * Malformed payloads return null (caller never sees a throw).
 *
 * Storage-key versioning: the key is suffixed with `_v1`. Future schema
 * changes should bump the suffix (the old key can be safely ignored).
 */
'use client';

import type { UIMessage } from '@ai-sdk/react';

export const STORAGE_KEY = 'ebatt_chat_draft_v1';

function safeSessionStorage(): Storage | null {
  if (typeof sessionStorage === 'undefined') return null;
  return sessionStorage;
}

export function setDraft(messages: UIMessage[]): void {
  const ss = safeSessionStorage();
  if (!ss) return;
  try {
    ss.setItem(STORAGE_KEY, JSON.stringify(messages));
  } catch {
    // QuotaExceeded or serialisation error — silently ignore.
  }
}

export function restoreDraft(): UIMessage[] | null {
  const ss = safeSessionStorage();
  if (!ss) return null;
  const raw = ss.getItem(STORAGE_KEY);
  if (raw == null) return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as UIMessage[]) : null;
  } catch {
    return null;
  }
}

export function clearDraft(): void {
  const ss = safeSessionStorage();
  if (!ss) return;
  ss.removeItem(STORAGE_KEY);
}

export interface UseChatDraftReturn {
  setDraft: typeof setDraft;
  restoreDraft: typeof restoreDraft;
  clearDraft: typeof clearDraft;
}

export function useChatDraft(): UseChatDraftReturn {
  return { setDraft, restoreDraft, clearDraft };
}
