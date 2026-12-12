"use client";

import type { ReactElement } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** A1: the active tab follows the path, so the layout can stay a server component. */
const NAV = "mb-8 flex border-b border-[color:var(--border)]";
const TAB = "px-4 py-2 font-semibold text-foreground border-b-2 border-[color:var(--accent)]";
const TAB_OFF = "px-4 py-2 text-[color:var(--foreground-muted)]";

export function FeaturesTabs({ issueLog }: { issueLog: boolean }): ReactElement {
  const pathname = usePathname();
  const onIssues = pathname === "/features/issues";
  return (
    <nav aria-label="Features tabs" className={NAV}>
      <Link
        href="/features"
        aria-current={pathname === "/features" ? "page" : undefined}
        className={pathname === "/features" ? TAB : TAB_OFF}
      >
        Features
      </Link>
      {issueLog ? (
        <Link
          href="/features/issues"
          aria-current={onIssues ? "page" : undefined}
          className={onIssues ? TAB : TAB_OFF}
        >
          Issue log
        </Link>
      ) : null}
    </nav>
  );
}
