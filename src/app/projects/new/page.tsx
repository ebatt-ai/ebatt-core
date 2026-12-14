export const dynamic = "force-dynamic";

import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo/metadata";
import ProjectCreatePageClient from "./ProjectCreatePageClient";

export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({ index: false });
}

export default function ProjectCreatePage(): React.ReactElement {
  return <ProjectCreatePageClient />;
}
