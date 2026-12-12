/**
 * BUG-FIX-126: per-turn tool dedup cache.
 *
 * Wraps a tools record so that allowlisted tools dedupe identical (toolName, input)
 * invocations within the lifetime of a single wrapper instance. The Map is created
 * fresh per call to wrapToolsWithPerTurnCache, so each chat-route POST gets its own
 * cache scope when the helper is invoked inside the handler.
 *
 * Note: streamText may invoke tool.execute concurrently in some flow shapes. The
 * cache is sequential and will catch broaden-then-narrow patterns; a same-tick
 * concurrent double-dispatch may miss the cache. That's acceptable for this bug.
 */

type ExecuteFn = (input: any, ctx: any) => any;
type ToolWithExecute = { execute?: ExecuteFn };
type ToolsRecord = Record<string, ToolWithExecute>;

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return JSON.stringify(value);
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const parts = keys.map((k) => `${JSON.stringify(k)}:${JSON.stringify(obj[k])}`);
  return `{${parts.join(",")}}`;
}

export function wrapToolsWithPerTurnCache<T extends ToolsRecord>(
  tools: T,
  allowlist: ReadonlyArray<keyof T & string>,
): T {
  const cache = new Map<string, unknown>();
  const allow = new Set<string>(allowlist);
  const wrapped: ToolsRecord = {};
  for (const name of Object.keys(tools)) {
    const t = tools[name];
    if (!allow.has(name) || typeof t.execute !== "function") {
      wrapped[name] = t;
      continue;
    }
    const inner = t.execute;
    wrapped[name] = {
      ...t,
      execute: async (input: any, ctx: any) => {
        const key = `${name}|${stableStringify(input)}`;
        if (cache.has(key)) {
          return cache.get(key);
        }
        const result = await inner(input, ctx);
        cache.set(key, result);
        return result;
      },
    };
  }
  return wrapped as T;
}
