export interface EnsureChatProjectResponse {
  id: string;
  projectCode: string;
  created: boolean;
}

/**
 * POST /api/v1/project-context/ensure-default for the signed-in caller.
 * Returns null when the route answers 401 (not signed in); throws on any other failure.
 */
export async function ensureChatProject(): Promise<EnsureChatProjectResponse | null> {
  const res = await fetch("/api/v1/project-context/ensure-default", {
    method: "POST",
    credentials: "include",
    cache: "no-store",
  });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`ensure-default ${res.status}`);
  const body = (await res.json().catch(() => null)) as {
    result?: Partial<EnsureChatProjectResponse>;
  } | null;
  const id = body?.result?.id;
  if (typeof id !== "string" || id.length === 0) {
    throw new Error("ensure-default returned no project id");
  }
  return {
    id,
    projectCode: typeof body?.result?.projectCode === "string" ? body.result.projectCode : "",
    created: body?.result?.created === true,
  };
}
