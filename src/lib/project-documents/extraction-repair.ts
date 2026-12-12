/**
 * Repair helper for project-document extraction (EBATT-BUGFIX-3338).
 *
 * With `structuredOutputMode: 'jsonTool'` the provider does not constrain the
 * tool input, so the model occasionally emits its whole answer as a JSON
 * string inside a single wrapper property, e.g.
 *   {"acceptableChemistries":"{\"projectType\":\"substation\",...}"}
 * The SDK passes that raw text to `experimental_repairText`; this helper
 * removes exactly that one wrapper when it is present.
 */
import type { RepairTextFunction } from 'ai';

/** True for a non-null, non-array object. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Unwrap an answer whose entire value is a JSON string in one property.
 *
 * Returns the inner object's JSON text only when `text` parses to an object
 * with exactly one own property whose value is a string that itself parses to
 * a plain object. Returns null in every other case, leaving the SDK's original
 * error in place. No field is renamed, dropped or invented.
 */
export const repairWrappedObject: RepairTextFunction = async ({ text }): Promise<string | null> => {
  let outer: unknown;
  try {
    outer = JSON.parse(text);
  } catch (err) {
    // Non-JSON text is not this malformation. Only a parse error means "no
    // repair"; anything else is a real failure and must not be swallowed.
    if (err instanceof SyntaxError) return null;
    throw err;
  }

  if (!isPlainObject(outer)) return null;

  const keys = Object.keys(outer);
  if (keys.length !== 1) return null;

  const wrapped = outer[keys[0]];
  if (typeof wrapped !== 'string') return null;

  let inner: unknown;
  try {
    inner = JSON.parse(wrapped);
  } catch (err) {
    // The wrapper's value is not JSON, so there is nothing to unwrap.
    if (err instanceof SyntaxError) return null;
    throw err;
  }

  if (!isPlainObject(inner)) return null;

  return JSON.stringify(inner);
};
