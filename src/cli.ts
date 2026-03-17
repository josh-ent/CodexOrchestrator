import path from "node:path";
import process from "node:process";
import { loadConfig } from "./config.js";
import { OrchestratorHttpServer } from "./http.js";
import { createOrchestrator } from "./orchestrator.js";
import { ApiClient } from "./client.js";

async function main(): Promise<void> {
  const repoRoot = process.cwd();
  const config = loadConfig(repoRoot);
  const client = new ApiClient(`http://${config.daemonHost}:${config.daemonPort}`);
  const [command, subcommand, ...rest] = process.argv.slice(2);

  async function readJsonFile(filePath: string): Promise<unknown> {
    return JSON.parse(await (await import("node:fs/promises")).readFile(path.resolve(filePath), "utf8"));
  }

  if (command === "daemon" && subcommand === "start") {
    const orchestrator = await createOrchestrator(repoRoot);
    const server = new OrchestratorHttpServer(orchestrator, config.daemonHost, config.daemonPort);
    await server.start();
    orchestrator.startScheduler();
    process.on("SIGINT", () => {
      void server.stop().finally(() => {
        void orchestrator.shutdown().finally(() => process.exit(0));
      });
    });
    process.on("SIGTERM", () => {
      void server.stop().finally(() => {
        void orchestrator.shutdown().finally(() => process.exit(0));
      });
    });
    const address = server.address();
    console.log(`daemon listening on http://${address?.address ?? config.daemonHost}:${address?.port ?? config.daemonPort}`);
    return;
  }

  if (command === "daemon" && subcommand === "status") {
    console.log(JSON.stringify(await client.get("/api/health"), null, 2));
    return;
  }

  if (command === "autonomy" && subcommand === "show") {
    console.log(JSON.stringify(await client.get("/api/autonomy"), null, 2));
    return;
  }

  if (command === "autonomy" && subcommand === "pause") {
    console.log(JSON.stringify(await client.post("/api/autonomy/pause", { reason: rest.join(" ").trim() || undefined }), null, 2));
    return;
  }

  if (command === "autonomy" && subcommand === "resume") {
    console.log(JSON.stringify(await client.post("/api/autonomy/resume"), null, 2));
    return;
  }

  if (command === "intake" && subcommand === "create") {
    const [repoPath = repoRoot, ...briefParts] = rest;
    console.log(
      JSON.stringify(await client.post("/api/intakes", { repoPath: path.resolve(repoPath), brief: briefParts.join(" ").trim() }), null, 2)
    );
    return;
  }

  if (command === "intake" && subcommand === "list") {
    console.log(JSON.stringify(await client.get("/api/intakes"), null, 2));
    return;
  }

  if (command === "plan" && subcommand === "list") {
    console.log(JSON.stringify(await client.get("/api/plans"), null, 2));
    return;
  }

  if (command === "plan" && subcommand === "show") {
    console.log(JSON.stringify(await client.get(`/api/plans/${rest[0]}`), null, 2));
    return;
  }

  if (command === "plan" && subcommand === "create") {
    const [intakeId = "", payloadPath = ""] = rest;
    const payload = (await readJsonFile(payloadPath)) as Record<string, unknown>;
    console.log(JSON.stringify(await client.post("/api/plans", { intakeId, ...payload }), null, 2));
    return;
  }

  if (command === "plan" && subcommand === "revise") {
    const [planId = "", payloadPath = ""] = rest;
    const payload = await readJsonFile(payloadPath);
    console.log(JSON.stringify(await client.post(`/api/plans/${planId}/revisions`, payload), null, 2));
    return;
  }

  if (command === "plan" && subcommand === "make-it-so") {
    const [planId = "", revisionId = ""] = rest;
    console.log(JSON.stringify(await client.post(`/api/plans/${planId}/make-it-so`, { revisionId: revisionId || undefined }), null, 2));
    return;
  }

  if (command === "decision" && subcommand === "list") {
    console.log(JSON.stringify(await client.get("/api/decision-points"), null, 2));
    return;
  }

  if (command === "decision" && subcommand === "show") {
    console.log(JSON.stringify(await client.get(`/api/decision-points/${rest[0]}`), null, 2));
    return;
  }

  if (command === "decision" && subcommand === "resolve") {
    const [decisionId = "", ...dispositionParts] = rest;
    console.log(
      JSON.stringify(
        await client.post(`/api/decision-points/${decisionId}/resolve-decision`, {
          disposition: dispositionParts.join(" ").trim() || "Resolved from CLI",
          reopenAffectedWork: true
        }),
        null,
        2
      )
    );
    return;
  }

  if (command === "bundle" && subcommand === "show") {
    console.log(JSON.stringify(await client.get(`/api/instruction-bundles?id=${encodeURIComponent(rest[0] ?? "")}`), null, 2));
    return;
  }

  if (command === "bundle" && subcommand === "manager") {
    console.log(JSON.stringify(await client.get(`/api/manager-bundle?repoPath=${encodeURIComponent(path.resolve(rest[0] ?? repoRoot))}`), null, 2));
    return;
  }

  if (command === "task" && subcommand === "submit") {
    const [type = "implement", repoPath = repoRoot, ...goalParts] = rest;
    const goal = goalParts.join(" ").trim();
    const result = await client.post("/api/tasks", { type, repoPath: path.resolve(repoPath), goal });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === "task" && subcommand === "list") {
    console.log(JSON.stringify(await client.get("/api/tasks"), null, 2));
    return;
  }

  if (command === "task" && subcommand === "show") {
    console.log(JSON.stringify(await client.get(`/api/tasks/${rest[0]}`), null, 2));
    return;
  }

  if (command === "task" && subcommand === "cancel") {
    console.log(JSON.stringify(await client.post(`/api/tasks/${rest[0]}/cancel`), null, 2));
    return;
  }

  if (command === "task" && subcommand === "resume") {
    console.log(JSON.stringify(await client.post(`/api/tasks/${rest[0]}/resume`), null, 2));
    return;
  }

  if (command === "task" && subcommand === "fork") {
    console.log(JSON.stringify(await client.post(`/api/tasks/${rest[0]}/fork`), null, 2));
    return;
  }

  if (command === "task" && subcommand === "session") {
    console.log(JSON.stringify(await client.get(`/api/tasks/${rest[0]}/session`), null, 2));
    return;
  }

  if (command === "review" && subcommand === "request") {
    const [proposalId = "", ...goalParts] = rest;
    const goal = goalParts.join(" ").trim() || `Review proposal ${proposalId}`;
    const proposal = (await client.get(`/api/proposals/${proposalId}`)) as { sourceTaskId?: string; repoPath?: string };
    const result = await client.post("/api/tasks", {
      type: "review",
      repoPath: proposal.repoPath ?? repoRoot,
      goal,
      proposalId,
      parentTaskId: proposal.sourceTaskId
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === "proposal" && subcommand === "list") {
    console.log(JSON.stringify(await client.get("/api/proposals"), null, 2));
    return;
  }

  if (command === "proposal" && subcommand === "show") {
    console.log(JSON.stringify(await client.get(`/api/proposals/${rest[0]}`), null, 2));
    return;
  }

  if (command === "proposal" && subcommand === "approve") {
    console.log(JSON.stringify(await client.post(`/api/proposals/${rest[0]}/approve`), null, 2));
    return;
  }

  if (command === "merge" && subcommand === "list") {
    console.log(JSON.stringify(await client.get("/api/merge-batches"), null, 2));
    return;
  }

  if (command === "merge" && subcommand === "force") {
    console.log(JSON.stringify(await client.post(`/api/merge-batches/${rest[0]}/force`), null, 2));
    return;
  }

  if (command === "scheduler" && subcommand === "show") {
    console.log(JSON.stringify(await client.get("/api/scheduler"), null, 2));
    return;
  }

  if (command === "recovery" && subcommand === "show") {
    console.log(JSON.stringify(await client.get("/api/recovery"), null, 2));
    return;
  }

  if (command === "objection" && subcommand === "list") {
    console.log(JSON.stringify(await client.get("/api/objections"), null, 2));
    return;
  }

  if (command === "objection" && subcommand === "show") {
    console.log(JSON.stringify(await client.get(`/api/objections/${rest[0]}`), null, 2));
    return;
  }

  if (command === "objection" && subcommand === "resolve") {
    const [objectionId = "", ...dispositionParts] = rest;
    console.log(
      JSON.stringify(await client.post(`/api/objections/${objectionId}/resolve`, { managerDisposition: dispositionParts.join(" "), reopenTask: true }), null, 2)
    );
    return;
  }

  if (command === "canon" && subcommand === "versions") {
    console.log(JSON.stringify(await client.get("/api/canon"), null, 2));
    return;
  }

  if (command === "lock" && subcommand === "list") {
    console.log(JSON.stringify(await client.get("/api/repo-locks"), null, 2));
    return;
  }

  if (command === "cleanup" && subcommand === "run") {
    console.log(JSON.stringify(await client.post("/api/cleanup"), null, 2));
    return;
  }

  console.error(`Unknown command: ${[command, subcommand].filter(Boolean).join(" ")}`);
  process.exitCode = 1;
}

void main();
