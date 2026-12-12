import { readUiFlag } from "@/lib/flags/ui-flag";
import LegacyHeader from "./LegacyHeader";
import CosmicHeader from "./CosmicHeader";

export default async function Header() {
  const ui = await readUiFlag();
  return ui === "cosmic" ? <CosmicHeader /> : <LegacyHeader />;
}
