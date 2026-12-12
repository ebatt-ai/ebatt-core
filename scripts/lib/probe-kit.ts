/**
 * Leg recorder for the §8.A runtime probes (EBATT-712, decision PK-2).
 *
 * Probes used to hand-roll their tally and exit (the `failures` array and exit at
 * scripts/verify-unevidenced-writers-closed.ts:156-159 and :267-276). Two failure classes came
 * from that: a FAIL path that returned before the exit computation and exited 0 (EBATT-704), and
 * a probe that asserted nothing and still exited 0. This module owns the tally, the marker lines
 * and the exit status.
 *
 * Markers are exactly `PASS  RA-<id>` and `FAIL  RA-<id>` (two spaces), because
 * scripts/ra-floor-guard.sh counts them in the job log. `finish()` exits 1 when any leg failed
 * OR when no leg was recorded: "nothing was asserted" is the same false green as a swallowed FAIL.
 */

/** Where a probe writes and how it exits; injectable so tests can assert the exit code. */
export interface ProbeIo {
  out(line: string): void;
  err(line: string): void;
  exit(code: number): void;
}

/** A leg's verdict: `null` when its assertion held, otherwise the reason it failed. */
export type LegVerdict = string | null;

/** A probe's leg recorder. Every method that records prints exactly one marker line. */
export interface Probe {
  /** Records a passed leg. Call it only after the assertion it names was evaluated. */
  pass(id: string, detail?: string): void;
  /** Records a failed leg. */
  fail(id: string, detail: string): void;
  /** Records PASS when `condition` holds, else FAIL; returns whether the leg passed. */
  check(id: string, condition: boolean, detail: string): boolean;
  /** Runs `fn` as one leg. A thrown error becomes a FAIL of this leg, so later legs still run. */
  leg(id: string, fn: () => Promise<LegVerdict>): Promise<boolean>;
  /** Prints the summary and exits: 1 on any FAIL or on zero legs, else 0. Returns the code. */
  finish(): number;
}

export const PROBE_EXIT_OK = 0;
export const PROBE_EXIT_FAILED = 1;
/** Longest detail kept on a marker line. */
export const DETAIL_MAX_CHARS = 300;
/** What follows `RA-` in a marker. */
const LEG_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const DEFAULT_IO: ProbeIo = {
  out: (line) => console.log(line),
  err: (line) => console.error(line),
  exit: (code) => process.exit(code),
};

/** The message of any thrown value. */
export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** One line with no whitespace runs, so a detail can never carry a newline or a two-space marker. */
function cleanDetail(detail: string): string {
  const flat = detail.replace(/\s+/g, " ").trim();
  return flat.length > DETAIL_MAX_CHARS ? `${flat.slice(0, DETAIL_MAX_CHARS)}…` : flat;
}

class LegRecorder implements Probe {
  private readonly label: string;
  private readonly io: ProbeIo;
  private readonly seen = new Set<string>();
  private readonly failed: string[] = [];
  private recorded = 0;
  private finished = false;

  constructor(label: string, io: ProbeIo) {
    this.label = label;
    this.io = io;
  }

  pass(id: string, detail?: string): void {
    this.record(id, true, detail);
  }

  fail(id: string, detail: string): void {
    this.record(id, false, detail);
  }

  check(id: string, condition: boolean, detail: string): boolean {
    return this.record(id, condition, detail);
  }

  async leg(id: string, fn: () => Promise<LegVerdict>): Promise<boolean> {
    let verdict: LegVerdict;
    try {
      verdict = await fn();
    } catch (err) {
      verdict = `threw: ${errorText(err)}`;
    }
    return this.record(id, verdict === null, verdict ?? undefined);
  }

  finish(): number {
    if (this.finished) throw new Error(`${this.label}: finish() called twice`);
    this.finished = true;
    const code = this.summarise();
    this.io.exit(code);
    return code;
  }

  /** Prints one marker line; a repeated id is recorded as a FAIL so it cannot count twice. */
  private record(id: string, ok: boolean, detail: string | undefined): boolean {
    if (this.finished) throw new Error(`${this.label}: leg RA-${id} recorded after finish()`);
    if (!LEG_ID.test(id)) throw new Error(`${this.label}: invalid leg id ${JSON.stringify(id)}`);
    if (id.startsWith("RA-")) throw new Error("leg id must not start with RA-");
    const duplicate = this.seen.has(id);
    this.seen.add(id);
    this.recorded += 1;
    const passed = ok && !duplicate;
    if (!passed) this.failed.push(id);
    const note = duplicate ? "leg id recorded twice" : detail;
    const suffix = note ? ` — ${cleanDetail(note)}` : "";
    this.io.out(`${passed ? "PASS" : "FAIL"}  RA-${id}${suffix}`);
    return passed;
  }

  private summarise(): number {
    if (this.recorded === 0) {
      this.io.err(`${this.label}: no leg was recorded — a probe that asserts nothing cannot pass`);
      return PROBE_EXIT_FAILED;
    }
    if (this.failed.length > 0) {
      const ids = this.failed.map((id) => `RA-${id}`).join(", ");
      this.io.err(`${this.label}: ${this.failed.length} of ${this.recorded} leg(s) failed: ${ids}`);
      return PROBE_EXIT_FAILED;
    }
    this.io.out(`${this.label}: all ${this.recorded} leg(s) passed`);
    return PROBE_EXIT_OK;
  }
}

/** A probe that records legs under `label`; `io` overrides stdout, stderr and the exit (tests). */
export function createProbe(label: string, io: Partial<ProbeIo> = {}): Probe {
  return new LegRecorder(label, { ...DEFAULT_IO, ...io });
}
