/**
 * Shipping Declaration PDF — Dangerous Goods Declaration + Commercial Invoice.
 * EBATT-226 Sprint 2. Consumes EBATT-054 content from
 * `@/lib/deliverables/shipping-content` verbatim — no new domain logic.
 */
import React from 'react';
import { Document, Page, View, Text } from '@react-pdf/renderer';
import { Watermark } from '@/lib/pdf/watermark';
import { reportStyles, REPORT_COLORS } from '@/lib/reports/styles';
import {
  getDGDeclarationContent,
  getCommercialInvoiceContent,
  type ShippingDocumentContext,
} from '@/lib/deliverables/shipping-content';

export interface ShippingDeclarationPDFProps {
  data: ShippingDocumentContext;
  project: { name: string; code: string; id: string };
  pro?: boolean;
}

const KeyValueRow: React.FC<{ label: string; value: string | number | null }> = ({
  label,
  value,
}) => (
  <View style={{ flexDirection: 'row', paddingVertical: 2 }}>
    <Text style={{ width: 140, fontSize: 9, color: REPORT_COLORS.muted }}>
      {label}
    </Text>
    <Text style={{ flex: 1, fontSize: 9, color: REPORT_COLORS.body }}>
      {value === null || value === undefined ? '—' : String(value)}
    </Text>
  </View>
);

const ShippingDeclarationPDF: React.FC<ShippingDeclarationPDFProps> = ({
  data,
  project,
  pro = false,
}) => {
  const dg = getDGDeclarationContent(data);
  const invoice = getCommercialInvoiceContent(data);

  return (
    <Document>
      {/* Page 1 — Dangerous Goods Declaration */}
      <Page size="A4" style={reportStyles.page} wrap>
        {!pro && <Watermark status="S0" />}
        <Text style={[reportStyles.sectionTitle, { fontSize: 16 }]}>
          Dangerous Goods Declaration
        </Text>
        <Text style={{ fontSize: 9, color: REPORT_COLORS.muted, marginBottom: 10 }}>
          Project: {project.name} ({project.code}) · Transport doc: {dg.transportDocNumber}
        </Text>

        <View style={reportStyles.section}>
          <Text style={reportStyles.subsectionTitle}>Shipper</Text>
          <KeyValueRow label="Name" value={dg.shipper.name} />
          <KeyValueRow label="Address" value={dg.shipper.address} />
          <KeyValueRow label="Contact" value={dg.shipper.contact} />
        </View>

        <View style={reportStyles.section}>
          <Text style={reportStyles.subsectionTitle}>Consignee</Text>
          <KeyValueRow label="Name" value={dg.consignee.name} />
          <KeyValueRow label="Address" value={dg.consignee.address} />
          <KeyValueRow label="Contact" value={dg.consignee.contact} />
        </View>

        <View style={reportStyles.section}>
          <Text style={reportStyles.subsectionTitle}>Goods</Text>
          <KeyValueRow label="UN Number" value={`UN${dg.goods.unNumber}`} />
          <KeyValueRow label="Proper Shipping Name" value={dg.goods.properShippingName} />
          <KeyValueRow label="Class / Division" value={dg.goods.classOrDivision} />
          <KeyValueRow label="Packing Group" value={dg.goods.packingGroup} />
          <KeyValueRow label="Packages" value={dg.goods.numberOfPackages} />
          <KeyValueRow label="Net per package" value={dg.goods.netQuantityPerPackage} />
          <KeyValueRow label="Total gross weight" value={dg.goods.totalGrossWeight} />
        </View>

        {dg.additionalInfo.length > 0 && (
          <View style={reportStyles.section}>
            <Text style={reportStyles.subsectionTitle}>Additional Information</Text>
            {dg.additionalInfo.map((line, idx) => (
              <Text key={idx} style={[reportStyles.text, { fontSize: 9 }]}>
                {line}
              </Text>
            ))}
          </View>
        )}

        {dg.lithiumBatteryNote && (
          <View style={reportStyles.warningBox} wrap={false}>
            <Text style={[reportStyles.text, { fontSize: 9 }]}>{dg.lithiumBatteryNote}</Text>
          </View>
        )}

        <View style={reportStyles.infoBox} wrap={false}>
          <Text style={[reportStyles.text, { fontSize: 8 }]}>{dg.declarationText}</Text>
        </View>
      </Page>

      {/* Page 2 — Commercial Invoice */}
      <Page size="A4" style={reportStyles.page} wrap>
        {!pro && <Watermark status="S0" />}
        <Text style={[reportStyles.sectionTitle, { fontSize: 16 }]}>
          Commercial Invoice
        </Text>
        <Text style={{ fontSize: 9, color: REPORT_COLORS.muted, marginBottom: 10 }}>
          Invoice {invoice.invoiceNumber} · Date {invoice.date} · PO ref {invoice.poReference}
        </Text>

        <View style={reportStyles.section}>
          <Text style={reportStyles.subsectionTitle}>Seller</Text>
          <KeyValueRow label="Name" value={invoice.seller.name} />
          <KeyValueRow label="Address" value={invoice.seller.address} />
          <KeyValueRow label="Tax ID" value={invoice.seller.taxId} />
        </View>

        <View style={reportStyles.section}>
          <Text style={reportStyles.subsectionTitle}>Buyer</Text>
          <KeyValueRow label="Name" value={invoice.buyer.name} />
          <KeyValueRow label="Address" value={invoice.buyer.address} />
        </View>

        <View style={reportStyles.section}>
          <Text style={reportStyles.subsectionTitle}>Items</Text>
          {invoice.items.map((item, idx) => (
            <View key={idx} style={{ marginBottom: 6 }}>
              <KeyValueRow label="Description" value={item.description} />
              <KeyValueRow label="HS Code" value={item.hsCode} />
              <KeyValueRow label="Quantity" value={item.quantity} />
              <KeyValueRow label="Unit Price" value={item.unitPrice} />
              <KeyValueRow label="Total" value={item.totalValue} />
              <KeyValueRow label="Country of Origin" value={item.countryOfOrigin} />
            </View>
          ))}
        </View>

        <View style={reportStyles.section}>
          <KeyValueRow label="Shipping Terms" value={invoice.shippingTerms} />
          <KeyValueRow label="Subtotal" value={invoice.subtotal} />
          <KeyValueRow label="Total Invoice Value" value={invoice.totalInvoiceValue} />
        </View>

        <View style={reportStyles.infoBox} wrap={false}>
          <Text style={[reportStyles.text, { fontSize: 8 }]}>{invoice.declarationText}</Text>
        </View>

        <Text
          fixed
          style={[
            reportStyles.footerText,
            { position: 'absolute', bottom: 20, left: 40, right: 40 },
          ]}
          render={({ pageNumber, totalPages }) =>
            `eBatt.ai — ${project.code} — page ${pageNumber} / ${totalPages}`
          }
        />
      </Page>
    </Document>
  );
};

export { ShippingDeclarationPDF };
export default ShippingDeclarationPDF;
