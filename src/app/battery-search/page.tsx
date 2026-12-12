/**
 * Battery Search page — server component wrapper.
 * force-dynamic ensures no CDN caching (critical for auth-gated content).
 */
import BatterySearchClient from "./BatterySearchClient";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Battery Search | eBatt.ai",
  description: "Find the right battery for your application with context-aware search and scoring.",
};

export default function BatterySearchPage(): React.ReactElement {
  return <BatterySearchClient />;
}
