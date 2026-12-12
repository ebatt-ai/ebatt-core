/**
 * SignatureBlock — empty 2"×2" bordered square for manual PE seal / signature.
 *
 * Rendered on the last page of calculator reports (EBATT-214 Sprint 5 spec §11
 * item 6 Option i: no date/name lines). Owner-confirmed 2026-04-21.
 */
import React from 'react';
import { View, Text, StyleSheet } from '@react-pdf/renderer';

// 1pt = 1/72". 2" = 144pt.
const SIZE_PT = 144;

const styles = StyleSheet.create({
  block: {
    width: SIZE_PT,
    height: SIZE_PT,
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderStyle: 'solid',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 16,
    marginBottom: 8,
  },
  label: {
    fontSize: 6,
    fontStyle: 'italic',
    color: '#9ca3af',
  },
});

export function SignatureBlock(): React.ReactElement {
  return (
    <View style={styles.block}>
      <Text style={styles.label}>PE SEAL</Text>
    </View>
  );
}

export default SignatureBlock;
