import process from "node:process";
import { loadConfig } from "./config.js";
import { ApiClient } from "./client.js";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number;
  method: string;
  params?: Record<string, unknown>;
}

const repoRoot = process.cwd();
const config = loadConfig(repoRoot);
const client = new ApiClient(`http://${config.daemonHost}:${config.daemonPort}`);

const tools = [
  {
    name: "create_intake",
    description: "Create a vague brief intake",
    inputSchema: {
      type: "object",
      properties: {
        repoPath: { type: "string" },
        brief: { type: "string" }
      },
      required: ["repoPath", "brief"]
    }
  },
  { name: "list_intakes", description: "List intakes", inputSchema: { type: "object", properties: {} } },
  {
    name: "create_plan",
    description: "Create a plan and its initial revision",
    inputSchema: {
      type: "object",
      properties: {
        intakeId: { type: "string" },
        goal: { type: "string" }
      },
      required: ["intakeId", "goal"]
    }
  },
  { name: "list_plans", description: "List plans", inputSchema: { type: "object", properties: {} } },
  {
    name: "get_plan",
    description: "Get plan details by id",
    inputSchema: { type: "object", properties: { planId: { type: "string" } }, required: ["planId"] }
  },
  {
    name: "create_plan_revision",
    description: "Create a new plan revision",
    inputSchema: { type: "object", properties: { planId: { type: "string" } }, required: ["planId"] }
  },
  {
    name: "make_it_so",
    description: "Approve a plan revision and enter autonomous mode",
    inputSchema: { type: "object", properties: { planId: { type: "string" }, revisionId: { type: "string" } }, required: ["planId"] }
  },
  { name: "list_decision_points", description: "List decision points", inputSchema: { type: "object", properties: { planId: { type: "string" } } } },
  {
    name: "get_decision_point",
    description: "Get decision point by id",
    inputSchema: { type: "object", properties: { decisionPointId: { type: "string" } }, required: ["decisionPointId"] }
  },
  {
    name: "resolve_decision_point",
    description: "Resolve a decision point",
    inputSchema: { type: "object", properties: { decisionPointId: { type: "string" }, disposition: { type: "string" } }, required: ["decisionPointId", "disposition"] }
  },
  { name: "get_autonomy_state", description: "Get autonomous mode state", inputSchema: { type: "object", properties: {} } },
  {
    name: "pause_autonomy",
    description: "Pause autonomous mode",
    inputSchema: { type: "object", properties: { reason: { type: "string" } } }
  },
  { name: "resume_autonomy", description: "Resume autonomous mode", inputSchema: { type: "object", properties: {} } },
  {
    name: "get_instruction_bundle",
    description: "Get instruction bundle by id",
    inputSchema: { type: "object", properties: { bundleId: { type: "string" } }, required: ["bundleId"] }
  },
  {
    name: "build_manager_bundle",
    description: "Build a manager instruction bundle for a repository",
    inputSchema: { type: "object", properties: { repoPath: { type: "string" } }, required: ["repoPath"] }
  },
  {
    name: "create_task",
    description: "Create an implement or review task",
    inputSchema: {
      type: "object",
      properties: {
        type: { type: "string" },
        repoPath: { type: "string" },
        goal: { type: "string" },
        instructions: { type: "string" }
      },
      required: ["type", "repoPath", "goal"]
    }
  },
  { name: "list_tasks", description: "List orchestrator tasks", inputSchema: { type: "object", properties: {} } },
  { name: "get_task", description: "Get task by id", inputSchema: { type: "object", properties: { taskId: { type: "string" } }, required: ["taskId"] } },
  {
    name: "get_session_state",
    description: "Get session state by task id",
    inputSchema: { type: "object", properties: { taskId: { type: "string" } }, required: ["taskId"] }
  },
  {
    name: "resume_task",
    description: "Resume a task session",
    inputSchema: { type: "object", properties: { taskId: { type: "string" } }, required: ["taskId"] }
  },
  {
    name: "fork_task",
    description: "Bootstrap a replacement task session",
    inputSchema: { type: "object", properties: { taskId: { type: "string" } }, required: ["taskId"] }
  },
  { name: "list_proposals", description: "List proposals", inputSchema: { type: "object", properties: {} } },
  {
    name: "approve_proposal",
    description: "Approve a proposal",
    inputSchema: { type: "object", properties: { proposalId: { type: "string" } }, required: ["proposalId"] }
  },
  { name: "list_objections", description: "List objections", inputSchema: { type: "object", properties: {} } },
  {
    name: "get_objection",
    description: "Get objection by id",
    inputSchema: { type: "object", properties: { objectionId: { type: "string" } }, required: ["objectionId"] }
  },
  {
    name: "resolve_objection",
    description: "Resolve objection",
    inputSchema: {
      type: "object",
      properties: { objectionId: { type: "string" }, managerDisposition: { type: "string" } },
      required: ["objectionId", "managerDisposition"]
    }
  },
  { name: "get_canon_versions", description: "Get canon index", inputSchema: { type: "object", properties: {} } },
  { name: "get_scheduler_status", description: "Get scheduler status", inputSchema: { type: "object", properties: {} } },
  { name: "list_repo_locks", description: "List repository locks", inputSchema: { type: "object", properties: {} } },
  { name: "get_recovery_status", description: "Get recovery status", inputSchema: { type: "object", properties: {} } }
];

function respond(payload: unknown): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

async function handleToolCall(name: string, args: Record<string, unknown> | undefined): Promise<unknown> {
  switch (name) {
    case "create_intake":
      return await client.post("/api/intakes", args);
    case "list_intakes":
      return await client.get("/api/intakes");
    case "create_plan":
      return await client.post("/api/plans", args);
    case "list_plans":
      return await client.get("/api/plans");
    case "get_plan":
      return await client.get(`/api/plans/${String(args?.planId ?? "")}`);
    case "create_plan_revision": {
      const { planId, ...rest } = args ?? {};
      return await client.post(`/api/plans/${String(planId ?? "")}/revisions`, rest);
    }
    case "make_it_so":
      return await client.post(`/api/plans/${String(args?.planId ?? "")}/make-it-so`, { revisionId: args?.revisionId });
    case "list_decision_points":
      return await client.get(
        `/api/decision-points${args?.planId ? `?planId=${encodeURIComponent(String(args.planId))}` : ""}`
      );
    case "get_decision_point":
      return await client.get(`/api/decision-points/${String(args?.decisionPointId ?? "")}`);
    case "resolve_decision_point":
      return await client.post(`/api/decision-points/${String(args?.decisionPointId ?? "")}/resolve-decision`, {
        disposition: String(args?.disposition ?? ""),
        reopenAffectedWork: true
      });
    case "get_autonomy_state":
      return await client.get("/api/autonomy");
    case "pause_autonomy":
      return await client.post("/api/autonomy/pause", { reason: args?.reason });
    case "resume_autonomy":
      return await client.post("/api/autonomy/resume");
    case "get_instruction_bundle":
      return await client.get(`/api/instruction-bundles?id=${encodeURIComponent(String(args?.bundleId ?? ""))}`);
    case "build_manager_bundle":
      return await client.get(`/api/manager-bundle?repoPath=${encodeURIComponent(String(args?.repoPath ?? ""))}`);
    case "create_task":
      return await client.post("/api/tasks", args);
    case "list_tasks":
      return await client.get("/api/tasks");
    case "get_task":
      return await client.get(`/api/tasks/${String(args?.taskId ?? "")}`);
    case "get_session_state":
      return await client.get(`/api/tasks/${String(args?.taskId ?? "")}/session`);
    case "resume_task":
      return await client.post(`/api/tasks/${String(args?.taskId ?? "")}/resume`);
    case "fork_task":
      return await client.post(`/api/tasks/${String(args?.taskId ?? "")}/fork`);
    case "list_proposals":
      return await client.get("/api/proposals");
    case "approve_proposal":
      return await client.post(`/api/proposals/${String(args?.proposalId ?? "")}/approve`);
    case "list_objections":
      return await client.get("/api/objections");
    case "get_objection":
      return await client.get(`/api/objections/${String(args?.objectionId ?? "")}`);
    case "resolve_objection":
      return await client.post(`/api/objections/${String(args?.objectionId ?? "")}/resolve`, {
        managerDisposition: String(args?.managerDisposition ?? ""),
        reopenTask: true
      });
    case "get_canon_versions":
      return await client.get("/api/canon");
    case "get_scheduler_status":
      return await client.get("/api/scheduler");
    case "list_repo_locks":
      return await client.get("/api/repo-locks");
    case "get_recovery_status":
      return await client.get("/api/recovery");
    default:
      throw new Error(`Unknown tool ${name}`);
  }
}

process.stdin.setEncoding("utf8");
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newlineIndex = buffer.indexOf("\n");
  while (newlineIndex >= 0) {
    const line = buffer.slice(0, newlineIndex).trim();
    buffer = buffer.slice(newlineIndex + 1);
    if (line) {
      void handleLine(line);
    }
    newlineIndex = buffer.indexOf("\n");
  }
});

async function handleLine(line: string): Promise<void> {
  const request = JSON.parse(line) as JsonRpcRequest;
  if (request.method === "initialize") {
    respond({
      jsonrpc: "2.0",
      id: request.id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "codex-orchestrator", version: "0.1.0" }
      }
    });
    return;
  }
  if (request.method === "tools/list") {
    respond({ jsonrpc: "2.0", id: request.id, result: { tools } });
    return;
  }
  if (request.method === "tools/call") {
    try {
      const params = request.params ?? {};
      const result = await handleToolCall(String(params.name ?? ""), (params.arguments ?? {}) as Record<string, unknown>);
      respond({
        jsonrpc: "2.0",
        id: request.id,
        result: {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }]
        }
      });
    } catch (error) {
      respond({
        jsonrpc: "2.0",
        id: request.id,
        error: { code: -32000, message: String(error) }
      });
    }
    return;
  }
  respond({
    jsonrpc: "2.0",
    id: request.id,
    error: { code: -32601, message: `Unknown method ${request.method}` }
  });
}
