"use client";

import dynamic from "next/dynamic";

const DevUiPageContent = dynamic(() => import("./_DevUiPageContent"), {
  ssr: false,
});

/** EBATT-566: the former /dev/ui page body. Rendered only outside production builds (page.tsx). */
export default function DevUiClient(): React.ReactElement {
  return <DevUiPageContent />;
}
