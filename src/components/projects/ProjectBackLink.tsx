/**
 * ProjectBackLink — referrer-aware back-link rendered on /projects/[id].
 * Defaults to '← Back to projects' (/projects) and swaps to '← Back to AI Assistant'
 * when document.referrer indicates the user navigated from /ai-assistant.
 */
"use client";

import React, { useEffect, useState } from "react";

interface Props {
  projectId: string;
}

interface BackLinkState {
  label: string;
  href: string;
}

const DEFAULT_STATE: BackLinkState = {
  label: "← Back to projects",
  href: "/projects",
};

export default function ProjectBackLink({
  projectId,
}: Props): React.ReactElement {
  const [state, setState] = useState<BackLinkState>(DEFAULT_STATE);

  useEffect(() => {
    if (typeof document !== "undefined" && document.referrer.includes("/ai-assistant")) {
      setState({
        label: "← Back to AI Assistant",
        href: `/ai-assistant?projectId=${encodeURIComponent(projectId)}`,
      });
    }
  }, [projectId]);

  return (
    <a
      href={state.href}
      className="text-xs text-cyan-400 hover:text-cyan-300"
    >
      {state.label}
    </a>
  );
}
