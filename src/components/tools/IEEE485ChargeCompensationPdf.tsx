import React from "react";
import { View, Text, StyleSheet } from "@react-pdf/renderer";
import type { IEEE485Result } from "@/lib/calculations/shared/types";
import {
  CHARGE_COMPENSATION_HEADING,
  describeChargeVoltageCompensation,
  readChargeVoltageCompensation,
} from "@/lib/calculations/shared/temperature-basis-copy";

const styles = StyleSheet.create({
  block: { marginTop: 8 },
  heading: { fontSize: 9, fontWeight: "bold", marginBottom: 2 },
  text: { fontSize: 9, lineHeight: 1.4 },
});

export interface IEEE485ChargeCompensationPdfProps {
  result: Pick<IEEE485Result, "chargeVoltageCompensation"> | null | undefined;
}

/** EBATT-787: ADR-019 (b.2) charge voltages in a PDF. Renders nothing without the field. */
export function IEEE485ChargeCompensationPdf({
  result,
}: IEEE485ChargeCompensationPdfProps): React.JSX.Element | null {
  const c = readChargeVoltageCompensation(result);
  if (c === null) return null;
  // Explicit Text nodes, never `.map(`: pdf-wrap guard RULE A
  // (scripts/pdf-wrap-guard.ts). The copy emits at most three sentences.
  const [first, second, third] = describeChargeVoltageCompensation(c);
  return (
    <View style={styles.block} wrap={false}>
      <Text style={styles.heading}>{CHARGE_COMPENSATION_HEADING}</Text>
      <Text style={styles.text}>{first}</Text>
      {second !== undefined && <Text style={styles.text}>{second}</Text>}
      {third !== undefined && <Text style={styles.text}>{third}</Text>}
    </View>
  );
}
