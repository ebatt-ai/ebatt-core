/** Static delivery destinations (FR-403: no geocoding — Decision/plan P03
 *  assumption). City centroids at 4 dp; the server's distance bands are
 *  >=250 km wide so centroid precision cannot meaningfully move a band
 *  (spec §2.2). Factors stay server-only; this ships names + coords only. */
export interface DcDeliveryLocation {
  id: string; // stable slug, e.g. "au-sydney" — stored in form state
  label: string;
  /** ISO 3166-1 alpha-2, upper case — the id's prefix upper-cased; sent as
   *  deliveryCountry so /recommend filters by market (EBATT-678 §4.7). */
  countryCode: string;
  latitudeDeg: number;
  longitudeDeg: number;
}

export const DC_DELIVERY_LOCATIONS: readonly DcDeliveryLocation[] = [
  { id: "sg-singapore", label: "Singapore", countryCode: "SG", latitudeDeg: 1.3521, longitudeDeg: 103.8198 },
  { id: "au-sydney", label: "Sydney, Australia", countryCode: "AU", latitudeDeg: -33.8688, longitudeDeg: 151.2093 },
  { id: "au-melbourne", label: "Melbourne, Australia", countryCode: "AU", latitudeDeg: -37.8136, longitudeDeg: 144.9631 },
  { id: "au-brisbane", label: "Brisbane, Australia", countryCode: "AU", latitudeDeg: -27.4698, longitudeDeg: 153.0251 },
  { id: "au-perth", label: "Perth, Australia", countryCode: "AU", latitudeDeg: -31.9523, longitudeDeg: 115.8613 },
  { id: "nz-auckland", label: "Auckland, New Zealand", countryCode: "NZ", latitudeDeg: -36.8485, longitudeDeg: 174.7633 },
  { id: "id-jakarta", label: "Jakarta, Indonesia", countryCode: "ID", latitudeDeg: -6.2088, longitudeDeg: 106.8456 },
  { id: "my-kuala-lumpur", label: "Kuala Lumpur, Malaysia", countryCode: "MY", latitudeDeg: 3.139, longitudeDeg: 101.6869 },
  { id: "ph-manila", label: "Manila, Philippines", countryCode: "PH", latitudeDeg: 14.5995, longitudeDeg: 120.9842 },
  { id: "ae-dubai", label: "Dubai, UAE", countryCode: "AE", latitudeDeg: 25.2048, longitudeDeg: 55.2708 },
  { id: "gb-london", label: "London, United Kingdom", countryCode: "GB", latitudeDeg: 51.5074, longitudeDeg: -0.1278 },
  { id: "us-houston", label: "Houston, United States", countryCode: "US", latitudeDeg: 29.7604, longitudeDeg: -95.3698 },
] as const;
