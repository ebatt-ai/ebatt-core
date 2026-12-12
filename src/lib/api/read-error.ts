/**
 * Read a structured error message from a non-2xx /api/v1/ response.
 *
 * The server returns the apiError envelope (see ./response.ts):
 *   { success: false, error: { type, message, details?: { errors? } }, metadata }
 *
 * Resolution order:
 *   1. error.details.errors.<field>: ['<msg>'] -> '<field>: <msg>' (Zod field error)
 *   2. error.message -> as-is
 *   3. unparseable JSON or no envelope -> 'Server error (<status>)'
 */
export async function readApiError(res: Response): Promise<string> {
  try {
    const j = await res.json();
    const fieldErrors = j?.error?.details?.errors;
    if (fieldErrors && typeof fieldErrors === 'object') {
      const first = Object.entries(fieldErrors)[0];
      if (first) return `${first[0]}: ${(first[1] as unknown[])?.[0] ?? 'invalid'}`;
    }
    return j?.error?.message ?? `Server error (${res.status})`;
  } catch {
    return `Server error (${res.status})`;
  }
}
