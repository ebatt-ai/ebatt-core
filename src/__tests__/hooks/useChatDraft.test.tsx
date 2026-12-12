// @vitest-environment jsdom
/**
 * Tests for EBATT-216 Sprint 5 — useChatDraft.
 *
 * sessionStorage-backed chat-draft persistence. Pre-signup anon users can
 * auto-save their conversation so that after they complete sign-up in the
 * same tab the draft is rehydrated.
 *
 * Required cases (plan §Sprint 5):
 *  (a) setDraft stores JSON-serialised payload under 'ebatt_chat_draft_v1'.
 *  (b) restoreDraft returns parsed messages when key present; null otherwise.
 *  (c) clearDraft removes the exact key from sessionStorage.
 *  (d) SSR-safe: when sessionStorage is undefined, all ops are no-ops.
 *  (e) Malformed JSON: restoreDraft returns null (does not throw).
 *  (f) Round-trip + remount fidelity.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import {
  STORAGE_KEY,
  setDraft,
  restoreDraft,
  clearDraft,
} from '@/hooks/useChatDraft';

type StubStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function mountSessionStorage(): StubStorage & {
  setItem: ReturnType<typeof vi.fn>;
  getItem: ReturnType<typeof vi.fn>;
  removeItem: ReturnType<typeof vi.fn>;
  _store: Map<string, string>;
} {
  const store = new Map<string, string>();
  const stub = {
    _store: store,
    getItem: vi.fn((k: string) => (store.has(k) ? (store.get(k) as string) : null)),
    setItem: vi.fn((k: string, v: string) => {
      store.set(k, v);
    }),
    removeItem: vi.fn((k: string) => {
      store.delete(k);
    }),
  };
  vi.stubGlobal('sessionStorage', stub);
  return stub;
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useChatDraft', () => {
  it('(a) setDraft writes JSON payload under ebatt_chat_draft_v1', () => {
    const ss = mountSessionStorage();
    // Minimal UIMessage-shaped payload — the hook is shape-agnostic.
    const messages = [
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] },
      { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: 'hello' }] },
    ];

    setDraft(messages as never);

    expect(STORAGE_KEY).toBe('ebatt_chat_draft_v1');
    expect(ss.setItem).toHaveBeenCalledTimes(1);
    expect(ss.setItem).toHaveBeenCalledWith(STORAGE_KEY, JSON.stringify(messages));
  });

  it('(b1) restoreDraft returns parsed messages when key present', () => {
    const ss = mountSessionStorage();
    const messages = [{ id: 'm1', role: 'user', parts: [] }];
    ss._store.set(STORAGE_KEY, JSON.stringify(messages));

    const out = restoreDraft();

    expect(ss.getItem).toHaveBeenCalledWith(STORAGE_KEY);
    expect(out).toEqual(messages);
  });

  it('(b2) restoreDraft returns null when key absent', () => {
    mountSessionStorage();
    expect(restoreDraft()).toBeNull();
  });

  it('(c) clearDraft removes the exact key', () => {
    const ss = mountSessionStorage();
    ss._store.set(STORAGE_KEY, '[]');

    clearDraft();

    expect(ss.removeItem).toHaveBeenCalledTimes(1);
    expect(ss.removeItem).toHaveBeenCalledWith(STORAGE_KEY);
    expect(ss._store.has(STORAGE_KEY)).toBe(false);
  });

  it('(d1) SSR-safe: setDraft is a no-op when sessionStorage is undefined', () => {
    vi.stubGlobal('sessionStorage', undefined);
    // Must not throw, must not write.
    expect(() => setDraft([] as never)).not.toThrow();
  });

  it('(d2) SSR-safe: restoreDraft returns null when sessionStorage is undefined', () => {
    vi.stubGlobal('sessionStorage', undefined);
    expect(restoreDraft()).toBeNull();
  });

  it('(d3) SSR-safe: clearDraft is a no-op when sessionStorage is undefined', () => {
    vi.stubGlobal('sessionStorage', undefined);
    expect(() => clearDraft()).not.toThrow();
  });

  it('(e) Malformed JSON in storage: restoreDraft returns null (no throw)', () => {
    const ss = mountSessionStorage();
    ss._store.set(STORAGE_KEY, 'not-valid-json{');
    expect(() => restoreDraft()).not.toThrow();
    expect(restoreDraft()).toBeNull();
  });

  it('(f) Round-trip fidelity: set -> restore -> clear -> restore', () => {
    mountSessionStorage();
    const messages = [
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'a' }] },
      {
        id: 'm2',
        role: 'assistant',
        parts: [{ type: 'tool-generateInstallationDocs', state: 'output-available', output: { k: 'v' } }],
      },
    ];

    setDraft(messages as never);
    expect(restoreDraft()).toEqual(messages);

    clearDraft();
    expect(restoreDraft()).toBeNull();
  });

  it('(g) setDraft overwrites existing draft (not append)', () => {
    mountSessionStorage();
    const first = [{ id: 'a', role: 'user', parts: [] }];
    const second = [{ id: 'b', role: 'user', parts: [] }];

    setDraft(first as never);
    setDraft(second as never);

    expect(restoreDraft()).toEqual(second);
  });
});
