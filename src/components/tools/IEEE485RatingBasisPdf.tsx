import React from "react";
import { View, Text, StyleSheet } from "@react-pdf/renderer";
import type { IEEE485Result } from "@/lib/calculations/shared/types";
import {
  CAPACITY_RATING_BASIS_HEADING,
  describeCapacityRatingBasis,
  disclosesCellSpecificFactor,
  readCapacityRatingBasis,
} from "@/lib/calculations/shared/capacity-rating-basis";

const styles = StyleSheet.create({
  block: { marginTop: 8 },
  heading: { fontSize: 9, fontWeight: "bold", marginBottom: 2 },
  text: { fontSize: 9, lineHeight: 1.4 },
});

/** A3: the basis alone cannot tell the two false-case sentences apart, so the
 *  component also takes the two result fields the discriminator reads. */
export interface IEEE485RatingBasisPdfProps {
  result:
    | Pick<IEEE485Result, "capacityRatingBasis" | "complianceNotes" | "sizingProvenance">
    | null
    | undefined;
}

/** EBATT-724: the basis sentences in a PDF. Renders nothing without a field. */
export function IEEE485RatingBasisPdf({
  result,
}: IEEE485RatingBasisPdfProps): React.JSX.Element | null {
  const basis = readCapacityRatingBasis(result);
  if (basis === null) return null;
  const sentences = describeCapacityRatingBasis(basis, {
    anyPeriodTookCellSpecificFactor: disclosesCellSpecificFactor(result),
  });
  // Two explicit Text nodes, never `.map(`: pdf-wrap guard RULE A
  // (scripts/pdf-wrap-guard.ts). The copy emits at most two sentences.
  const [stated, caveat] = sentences;
  return (
    <View style={styles.block} wrap={false}>
      <Text style={styles.heading}>{CAPACITY_RATING_BASIS_HEADING}</Text>
      <Text style={styles.text}>{stated}</Text>
      {caveat !== undefined && <Text style={styles.text}>{caveat}</Text>}
    </View>
  );
}
