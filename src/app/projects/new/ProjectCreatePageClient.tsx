"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import ProjectCreateModal from "@/components/projects/ProjectCreateModal";

export default function ProjectCreatePageClient(): React.ReactElement {
  const router = useRouter();

  const handleClose = useCallback((): void => {
    router.push("/");
  }, [router]);

  const handleCreated = useCallback(
    (projectId: string): void => {
      router.push(`/projects/${encodeURIComponent(projectId)}`);
    },
    [router],
  );

  return (
    <div className="min-h-screen bg-slate-950">
      <ProjectCreateModal
        open={true}
        onClose={handleClose}
        onCreated={handleCreated}
      />
    </div>
  );
}
