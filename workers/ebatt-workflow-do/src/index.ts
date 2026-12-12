export { WorkflowOrchestratorDO } from "./workflow-orchestrator-do";
export type { Env } from "./workflow-orchestrator-do";

export default {
  async fetch(request: Request, env: { WORKFLOW_ORCHESTRATOR: DurableObjectNamespace }): Promise<Response> {
    const url = new URL(request.url);

    // Worker-level health check
    if (url.pathname === "/health") {
      return Response.json({
        ok: true,
        service: "ebatt-workflow-do",
        timestamp: new Date().toISOString(),
      });
    }

    // Route to DO — workflowId from query param or header
    const workflowId =
      url.searchParams.get("workflowId") ||
      request.headers.get("X-Workflow-Id") ||
      "default";

    const doId = env.WORKFLOW_ORCHESTRATOR.idFromName(workflowId);
    const stub = env.WORKFLOW_ORCHESTRATOR.get(doId);

    return stub.fetch(request);
  },
};
