"use client";

/**
 * EBATT-686 §4.7: "Standard systems for this design" — the published systems that meet this
 * project's design within the OD-33 tolerance. Renders the server response verbatim: no Ah, A or
 * price is recomputed here, and the lower-price claim appears only when the server set `lower: true`
 * (A3). EBATT-729 (DV-3) shows two lists: only `same_basis` rows are called matches, the rest are
 * listed with their basis and never claimed as a match.
 */
import { useEffect, useState } from "react";
import { Pill } from "@/components/ui/Pill";
import { formatRatingBasis, RATING_BASIS_NOT_STATED } from "@/lib/dc-systems/basis-match";
import { fetchStandardSystemMatches } from "@/lib/dc-systems/matches-client";
import type {
  MatchDifferenceField,
  MatchRequirement,
  PriceComparison,
  StandardSystemMatch,
  StandardSystemMatchesResult,
} from "@/lib/dc-systems/match-types";
import type { DcRatingBasis } from "@/lib/dc-systems/types";

export const MATCHES_TITLE = "Standard systems for this design";
export const MATCHES_NO_REQUIREMENT =
  "No sizing on this project yet. Run the IEEE 485 calculator or the DC System Configurator to see standard systems for this design.";
export const MATCHES_CHARGER_UNCHECKED =
  "Charger rating not checked: this project has no DC System Configurator result.";
export const MATCHES_NONE = "No published standard system matches this design within 25 % above the requirement.";
export const MATCHES_NO_MARKET = "This project has no country, so matches are not limited to a market.";
export const MATCHES_LOWER_PRICE = "Lower catalogue price than the current design (indicative, before delivery)";
export const MATCHES_PRICE_ON_REQUEST = "Price on request";
export const MATCHES_FITS_ROOM = "Each enclosure fits the room footprint";
export const MATCHES_NOT_FIT_ROOM = "An enclosure does not fit the room footprint";
export const MATCHES_LIST_HEADING = "Matches on the same rating basis";
export const NO_COMMON_BASIS_HEADING =
  "Same voltage and nominal Ah: rating basis not stated or not the same, not claimed as a match";
export const MATCHES_NONE_ON_BASIS =
  "No standard system is claimed as a match: none within the tolerance states the same rating basis as this design.";
export const NEED_BASIS_NOT_STATED =
  "Required capacity basis: not stated, so no standard system can be claimed as a match";
/** OD-39 caveat, once for the matches list, when capacityComputedAtEndVoltage is false and no
 *  governing period took its factor at the end voltage (EBATT-724 A3 (i)). */
export const MATCHES_TABLE_CAVEAT =
  "The capacity table used does not vary with end voltage, so the required capacity was not computed at the design end voltage; the match is on the stated basis.";
/** The same when some, but not all, governing periods took the curve (EBATT-724 A3 (ii)). */
export const MATCHES_MIXED_CAVEAT =
  "The required capacity was not computed wholly at the design end voltage: at least one period took its factor from a table that does not vary with end voltage; the match is on the stated basis.";

const DIFF_LABELS: Record<MatchDifferenceField, string> = {
  batteryCapacityAh: "Battery capacity",
  chargerAmps: "Charger rating",
  chargerEnclosureMm: "Charger enclosure",
  batteryEnclosureMm: "Battery enclosure",
  publisher: "Publisher",
};

const fmt = (n: number): string => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const fmtPrice = (n: number): string => n.toLocaleString("en-US", { maximumFractionDigits: 0 });

/** MATCHES_NONE for a tuned tolerance; at 1.25 it is byte-identical to MATCHES_NONE. */
export function noMatchText(upperTolerance: number): string {
  return `No published standard system matches this design within ${Math.round((upperTolerance - 1) * 100)} % above the requirement.`;
}

/** A3: "9,000 vs 10,000 USD" beside MATCHES_LOWER_PRICE. Both are catalogue totals. */
export function priceComparisonText(c: PriceComparison): string {
  return `${fmtPrice(c.matchPrice)} vs ${fmtPrice(c.projectPrice)} ${c.currency}`;
}

/** The need's basis as a sentence, or the DV-3 "not stated" claim when the need states none. */
export function needBasisText(r: MatchRequirement): string {
  return r.ratingBasis === null ? NEED_BASIS_NOT_STATED : `Required capacity basis: ${formatRatingBasis(r.ratingBasis)}`;
}

/** The row's basis relative to the need's; every branch is decided by the server's basisMatch. */
export function rowBasisText(m: StandardSystemMatch, need: DcRatingBasis | null): string {
  switch (m.basisMatch) {
    case "same_basis":
      return `Rating basis: ${formatRatingBasis(m.ratingBasis)} (same as the requirement)`;
    case "not_stated":
      return m.ratingBasis === null
        ? RATING_BASIS_NOT_STATED
        : `Rating basis: ${formatRatingBasis(m.ratingBasis)} · requirement basis not stated`;
    default:
      return `This system: ${formatRatingBasis(m.ratingBasis)} · Requirement: ${formatRatingBasis(need)}`;
  }
}

/** "3" when every row is shown, else "5 of 7 shown". */
export function listCountText(shown: number, total: number): string {
  return shown === total ? String(total) : `${shown} of ${total} shown`;
}

/** "96 V · 600 to 750 Ah · 50 to 62.5 A"; the charger segment only when the source holds one. */
function requirementText(result: StandardSystemMatchesResult): string {
  const r = result.requirement;
  if (!r) return "";
  const t = r.upperTolerance;
  const parts = [
    `${fmt(r.nominalBatteryVoltage)} V`,
    `${fmt(r.optimumBatteryCapacityAh)} to ${fmt(r.optimumBatteryCapacityAh * t)} Ah`,
  ];
  const a = r.optimumChargerContinuousRatingA;
  if (a !== null) parts.push(`${fmt(a)} to ${fmt(a * t)} A`);
  return parts.join(" · ");
}

function MatchRow({ m, need, testIdPrefix }: {
  m: StandardSystemMatch; need: DcRatingBasis | null; testIdPrefix: string;
}): React.ReactElement {
  const c = m.priceComparison;
  return (
    <li data-testid={`${testIdPrefix}-${m.standardSystemId}`} className="space-y-1 rounded border border-slate-700 p-2">
      <p className="text-sm text-slate-200">{m.vendorDescription}</p>
      <p className="text-xs text-slate-400">
        {m.publisherName}
        {m.brandName !== null && <> · {m.brandName}</>}
      </p>
      <p className="font-mono text-xs text-slate-300">
        {fmt(m.batteryVoltage)} V · {fmt(m.batteryCapacityAmpHours)} Ah · {fmt(m.chargerAmps)} A
      </p>
      <p className="text-xs text-slate-400">{rowBasisText(m, need)}</p>
      <p className="text-xs text-slate-400">{m.reviewStatus} · {m.dataVintage}</p>
      {m.price === null ? (
        <p className="text-xs text-slate-400">{MATCHES_PRICE_ON_REQUEST}</p>
      ) : (
        <div className="flex items-baseline gap-2 text-xs">
          <span className="font-mono text-slate-200">Indicative {fmtPrice(m.price.amount)} {m.price.currency}</span>
          <Pill status="warn" label={`INDICATIVE · ${m.dataVintage}`} />
        </div>
      )}
      {c !== undefined && (
        <p className="text-xs text-slate-300">
          <span className="font-mono">{priceComparisonText(c)}</span>
          {c.lower === true && <> · {MATCHES_LOWER_PRICE}</>}
        </p>
      )}
      {m.enclosureFit !== null && (
        <p className="text-xs text-slate-400">{m.enclosureFit ? MATCHES_FITS_ROOM : MATCHES_NOT_FIT_ROOM}</p>
      )}
      {m.differences.length > 0 && (
        <ul className="text-xs text-slate-400">
          {m.differences.map((d) => (
            <li key={d.field} data-testid={`standard-system-match-diff-${d.field}`}>
              {`${DIFF_LABELS[d.field]}: ${d.project ?? "—"} → ${d.match}`}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** DV-3 first list: same_basis rows (the only ones called matches) plus the OD-39 caveat. */
function MatchesSection({ result }: { result: StandardSystemMatchesResult }): React.ReactElement {
  const { requirement, matches, totalMatches } = result;
  const need = requirement?.ratingBasis ?? null;
  const showCaveat = matches.length > 0 && requirement?.capacityComputedAtEndVoltage === false;
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-slate-200">{`${MATCHES_LIST_HEADING} (${listCountText(matches.length, totalMatches)})`}</p>
      {showCaveat && (
        <p data-testid="standard-system-matches-caveat" className="text-xs text-amber-300">{requirement?.anyPeriodAtEndVoltage === true ? MATCHES_MIXED_CAVEAT : MATCHES_TABLE_CAVEAT}</p>
      )}
      {matches.length === 0 ? (
        <p className="text-slate-400">{MATCHES_NONE_ON_BASIS}</p>
      ) : (
        <ul className="space-y-2">
          {matches.map((m) => (
            <MatchRow key={m.standardSystemId} m={m} need={need} testIdPrefix="standard-system-match" />
          ))}
        </ul>
      )}
    </div>
  );
}

/** DV-3 second list: rows inside the tolerance with no common basis, never called matches. */
function CandidatesSection({ result }: { result: StandardSystemMatchesResult }): React.ReactElement {
  const { requirement, noCommonBasis, totalNoCommonBasis } = result;
  const need = requirement?.ratingBasis ?? null;
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-slate-200">{`${NO_COMMON_BASIS_HEADING} (${listCountText(noCommonBasis.length, totalNoCommonBasis)})`}</p>
      <ul className="space-y-2">
        {noCommonBasis.map((m) => (
          <MatchRow key={m.standardSystemId} m={m} need={need} testIdPrefix="standard-system-candidate" />
        ))}
      </ul>
    </div>
  );
}

function ResultBody({ result }: { result: StandardSystemMatchesResult }): React.ReactElement {
  if (result.reason === "no_requirement" || !result.requirement) {
    return <p className="text-sm text-slate-400">{MATCHES_NO_REQUIREMENT}</p>;
  }
  const { requirement, market, matches, noCommonBasis } = result;
  const bothEmpty = matches.length === 0 && noCommonBasis.length === 0;
  return (
    <div className="space-y-2 text-sm">
      <p className="font-mono text-slate-200">{requirementText(result)}</p>
      <p className="text-xs text-slate-400">{market !== null ? `Market: ${market}` : MATCHES_NO_MARKET}</p>
      {requirement.source === "ieee485" && <p className="text-xs text-amber-300">{MATCHES_CHARGER_UNCHECKED}</p>}
      <p className="text-xs text-slate-400">{needBasisText(requirement)}</p>
      {bothEmpty ? (
        <p className="text-slate-400">{noMatchText(requirement.upperTolerance)}</p>
      ) : (
        <>
          <MatchesSection result={result} />
          {noCommonBasis.length > 0 && <CandidatesSection result={result} />}
        </>
      )}
    </div>
  );
}

type CardState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; result: StandardSystemMatchesResult };

/** Fetches on mount and whenever `projectId` or the A5 `revision` changes; the stale request is aborted. */
export default function StandardSystemMatchesCard({ projectId, revision }: {
  projectId: string;
  revision: string;
}): React.ReactElement {
  const [state, setState] = useState<CardState>({ status: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    setState({ status: "loading" });
    void fetchStandardSystemMatches(projectId, controller.signal).then((outcome) => {
      if (!alive) return;
      setState(outcome.ok ? { status: "ready", result: outcome.result } : { status: "error", message: outcome.message });
    });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [projectId, revision]);

  return (
    <section data-testid="standard-system-matches" aria-label={MATCHES_TITLE} className="rounded-lg border border-slate-700 p-3">
      <h3 className="mb-2 text-sm font-semibold text-slate-100">{MATCHES_TITLE}</h3>
      {state.status === "error" && <p role="alert" className="text-sm text-red-400">{state.message}</p>}
      {state.status === "ready" && <ResultBody result={state.result} />}
    </section>
  );
}
