/**
 * DocMetadataFooter — per-page fixed footer showing
 *   "Rev <letter> · <doc-number> · <date>"
 *
 * Consumed by calculator PDF templates (EBATT-214 Sprint 5 for IEEE 485,
 * Sprint 6 for H2 venting). Positioned by the host template inside a
 * `fixed` footer container.
 */
import React from 'react';
import { View, Text, StyleSheet } from '@react-pdf/renderer';

const styles = StyleSheet.create({
  footer: {
    flexDirection: 'row',
    justifyContent: 'center',
    paddingTop: 4,
  },
  text: {
    fontSize: 8,
    color: '#6b7280',
  },
});

export interface DocMetadataFooterProps {
  revisionLetter: string;
  docNumber: string;
  date: string;
}

export function DocMetadataFooter({
  revisionLetter,
  docNumber,
  date,
}: DocMetadataFooterProps): React.ReactElement {
  return (
    <View style={styles.footer}>
      <Text style={styles.text}>
        {`Rev ${revisionLetter} · ${docNumber} · ${date}`}
      </Text>
    </View>
  );
}

export default DocMetadataFooter;
