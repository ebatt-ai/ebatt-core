/**
 * R2 storage helpers for hybrid simulation hourly output (EBATT-101).
 * Stores full SimulationOutput as gzipped JSON in R2 bucket.
 * R2 binding: WORKFLOW_OUTPUTS (ebatt-workflow-outputs).
 */

import { gzipSync, gunzipSync } from 'fflate';
import type { R2Bucket } from '@/lib/cloudflare-types';
import type { SimulationOutput } from './engine/types';

const R2_PREFIX = 'simulations/';

/**
 * Store a SimulationOutput in R2 as gzipped JSON.
 * Returns the R2 object key.
 */
export async function storeSimulationOutput(
  r2: R2Bucket,
  id: string,
  output: SimulationOutput
): Promise<string> {
  const key = `${R2_PREFIX}${id}.json.gz`;
  const json = JSON.stringify(output);
  const encoder = new TextEncoder();
  const compressed = gzipSync(encoder.encode(json));

  await r2.put(key, compressed.buffer as ArrayBuffer, {
    httpMetadata: { contentType: 'application/gzip' },
    customMetadata: { simulationId: id },
  });

  return key;
}

/**
 * Retrieve and decompress a SimulationOutput from R2.
 * Returns null if the object does not exist.
 */
export async function retrieveSimulationOutput(
  r2: R2Bucket,
  r2Key: string
): Promise<SimulationOutput | null> {
  const obj = await r2.get(r2Key);
  if (!obj) return null;

  const compressed = new Uint8Array(await obj.arrayBuffer());
  const decompressed = gunzipSync(compressed);
  const decoder = new TextDecoder();
  const json = decoder.decode(decompressed);

  return JSON.parse(json) as SimulationOutput;
}

/**
 * Delete a simulation output from R2. Best-effort — errors are swallowed.
 */
export async function deleteSimulationOutput(
  r2: R2Bucket,
  r2Key: string
): Promise<void> {
  try {
    await r2.delete(r2Key);
  } catch {
    // Best-effort cleanup — R2 deletion failure is non-critical
  }
}
