/**
 * EBATT-729 Sprint 5. The DC configuration report's recommendation card, its
 * fields and its line budget, moved verbatim from `DcSystemConfigReportPDF.tsx`
 * (which re-exports the public names). It adds one field, 'Capacity Rating
 * Basis': the pick's stated basis, or 'Rating basis not stated' (OD-39 / DV-3).
 */
import React from 'react';
import { View, Text } from '@react-pdf/renderer';
import { reportStyles, REPORT_COLORS } from '@/lib/reports/styles';
import type { DcRecommendOptionPayload } from '@/lib/dc-systems/types';
import { pickCostField } from '@/lib/dc-systems/pick-price';
import { formatRatingBasis } from '@/lib/dc-systems/basis-match';

/** Trim numeric output for display without lying about precision. */
export function fmt(n: number): string {
  if (!Number.isFinite(n)) return '—';
  return Number.isInteger(n) ? String(n) : Number(n.toFixed(2)).toString();
}

/*
 * EBATT-429 Sprint 3 — line budget for the "Recommended Systems" section.
 *
 * That section is not a `<ReportTable>`, so its size cannot be read off a
 * `rows.length`. These constants model it in the SAME unit
 * `MAX_ATOMIC_SECTION_ROWS` is derived in (one-line rows) by counting the
 * elements `RecommendationCard` emits, deliberately OVER-counting: a `Field`
 * occupies a 33%-wide flex cell, so three of them share one visual row, and
 * counting each as a full line can only make the section look taller than it
 * is. Over-counting is the safe direction here — it can only push the total
 * toward `wrap: true` (splitting, recoverable) and never toward clamping a
 * section that needs two pages.
 *
 * Read from the component source below, not measured in a rendered PDF (the
 * plan records this as risk R5/R6). The worst case is 2 x 8 + 2 = 18 against a
 * threshold of 25, so ~7 lines of headroom absorb the modelling error. If the
 * card or the disclaimer grows substantially, re-derive these.
 *
 * EBATT-429 Sprint 10 (R-6) — WHICH TERMS ARE DERIVED AND WHICH ARE NOT.
 * The populated-card term is now derived from `buildRecommendationFields`, the
 * same function `RecommendationCard` renders from, so a field added or removed
 * moves the budget with it; the former `RECOMMENDATION_CARD_LINES = 7` literal
 * is deleted because `7 = 1 + 6` was structurally true but unpinned.
 * `RECOMMENDATION_CARD_EMPTY_LINES` and `PRICING_DISCLAIMER_LINES` remain
 * hand-estimates with NO producer to bind them to — the empty branch renders a
 * literal `<Text>` and the disclaimer a fixed warning box, so there is no array
 * whose length could carry them. They are stated as unbound, not manufactured
 * into a false derivation. Neither is measured against a rendered PDF (R-7's
 * unit problem: these are estimated *lines*, and the threshold is calibrated in
 * table *rows*).
 */
/** A `RecommendationCard`'s heading line, above whatever fields it renders. */
export const RECOMMENDATION_CARD_TITLE_LINES = 1;
/** A null `RecommendationCard`: 1 title + the NO_CANDIDATE_TEXT line. */
export const RECOMMENDATION_CARD_EMPTY_LINES = 2;
/** The `PRICING_DISCLAIMER` warning box. */
export const PRICING_DISCLAIMER_LINES = 2;
/** One label/value pair as `Field` renders it. */
export interface DcReportField {
  label: string;
  value: string;
}
/** The seven fields a populated `RecommendationCard` renders. */
export function buildRecommendationFields(rec: DcRecommendOptionPayload, asOf: Date): DcReportField[] {
  return [
    { label: 'Vendor', value: rec.system.vendorDescription || '—' },
    { label: 'Battery Voltage', value: `${fmt(rec.system.batteryVoltage)} VDC` },
    { label: 'Charger Rating', value: `${fmt(rec.system.chargerAmps)} A` },
    { label: 'Battery Capacity', value: `${fmt(rec.system.batteryCapacityAmpHours)} Ah` },
    { label: 'Capacity Rating Basis', value: formatRatingBasis(rec.ratingBasis) },
    pickCostField(rec, asOf, fmt),
    { label: 'Country of Origin', value: rec.system.countryOfOrigin || '—' },
  ];
}

/**
 * EBATT-429 Sprint 10 (R-6) — the "Recommended Systems" line budget, DERIVED.
 *
 * The populated-card term is `RECOMMENDATION_CARD_TITLE_LINES +
 * buildRecommendationFields(rec, asOf).length`, read from the same function the card
 * renders from, so a field added or removed moves the budget with it. Exported
 * so a test can reference the ONE live source rather than a copy of it — and
 * called by the component below, so the source the test reads is the source
 * that renders.
 */
export function buildRecommendedSystemsLineBudget(
  cards: { rec: DcRecommendOptionPayload | null }[],
  asOf: Date,
): number {
  return (
    cards.reduce(
      (n, c) =>
        n +
        (c.rec
          ? RECOMMENDATION_CARD_TITLE_LINES + buildRecommendationFields(c.rec, asOf).length
          : RECOMMENDATION_CARD_EMPTY_LINES),
      0,
    ) + PRICING_DISCLAIMER_LINES
  );
}

/** What a `RecommendationCard` renders when its band has no candidate. True under the
 *  conditional OD-15 rule and the unconditional OD-37 rule alike: a null pick means no
 *  priced row was chosen, never that no system fits (OD-37, EBATT-703 §4.7). */
export const NO_CANDIDATE_TEXT = 'No system with a current catalogue price was chosen for this pick.';

export const Field: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <View style={{ width: '33%', marginBottom: 4 }}>
    <Text style={reportStyles.label}>{label}</Text>
    <Text style={reportStyles.value}>{value}</Text>
  </View>
);

export const RecommendationCard: React.FC<{
  title: string;
  rec: DcRecommendOptionPayload | null;
  asOf: Date;
}> = ({ title, rec, asOf }) => (
  <View style={reportStyles.infoBox}>
    <Text
      style={{
        fontSize: 11,
        fontWeight: 'bold',
        color: REPORT_COLORS.heading,
        marginBottom: 4,
      }}
    >
      {title}
    </Text>
    {rec ? (
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {buildRecommendationFields(rec, asOf).map((f) => (
          <Field key={f.label} label={f.label} value={f.value} />
        ))}
      </View>
    ) : (
      <Text style={reportStyles.text}>{NO_CANDIDATE_TEXT}</Text>
    )}
  </View>
);
