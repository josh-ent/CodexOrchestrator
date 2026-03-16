import http from "node:http";
import { URL } from "node:url";
import type { AddressInfo } from "node:net";
import { renderDashboard } from "./html.js";
import type { CreateTaskInput, ResolveObjectionInput } from "./types.js";
import type { Orchestrator } from "./orchestrator.js";

async function readJson(request: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

function writeJson(response: http.ServerResponse, status: number, payload: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(payload, null, 2));
}

export class OrchestratorHttpServer {
  private server: http.Server | null = null;

  constructor(private readonly orchestrator: Orchestrator, private readonly host: string, private readonly port: number) {}

  async start(): Promise<void> {
    if (this.server) {
      return;
    }
    this.server = http.createServer((request, response) => {
      void this.handle(request, response).catch((error) => {
        writeJson(response, 500, { error: String(error) });
      });
    });
    await new Promise<void>((resolve) => {
      this.server!.listen(this.port, this.host, resolve);
    });
  }

  async stop(): Promise<void> {
    if (!this.server) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      this.server!.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
    this.server = null;
  }

  address(): AddressInfo | null {
    if (!this.server) {
      return null;
    }
    const address = this.server.address();
    return typeof address === "object" && address ? address : null;
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", `http://${this.host}:${this.port}`);
    const method = request.method ?? "GET";

    if (method === "GET" && url.pathname === "/") {
      const html = renderDashboard({
        scheduler: this.orchestrator.getSchedulerStatus(),
        tasks: this.orchestrator.listTasks(),
        proposals: this.orchestrator.listProposals(),
        objections: this.orchestrator.listObjections(),
        mergeBatches: this.orchestrator.listMergeBatches(),
        repoLocks: this.orchestrator.listRepoLocks()
      });
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(html);
      return;
    }

    if (method === "GET" && url.pathname === "/api/health") {
      writeJson(response, 200, { ok: true });
      return;
    }

    if (method === "GET" && url.pathname === "/api/canon") {
      writeJson(response, 200, this.orchestrator.getCanonIndex());
      return;
    }

    if (method === "GET" && url.pathname === "/api/scheduler") {
      writeJson(response, 200, this.orchestrator.getSchedulerStatus());
      return;
    }

    if (method === "GET" && url.pathname === "/api/tasks") {
      writeJson(response, 200, this.orchestrator.listTasks());
      return;
    }

    if (method === "POST" && url.pathname === "/api/tasks") {
      const body = (await readJson(request)) as CreateTaskInput;
      const task = await this.orchestrator.createTask(body);
      writeJson(response, 201, task);
      return;
    }

    if (method === "GET" && url.pathname.startsWith("/api/tasks/")) {
      const taskId = url.pathname.split("/")[3] ?? "";
      if (url.pathname.endsWith("/session")) {
        writeJson(response, 200, this.orchestrator.getSessionState(taskId));
        return;
      }
      if (url.pathname.endsWith("/resume")) {
        writeJson(response, 200, await this.orchestrator.resumeTask(taskId));
        return;
      }
      if (url.pathname.endsWith("/fork")) {
        writeJson(response, 200, await this.orchestrator.forkTask(taskId));
        return;
      }
      writeJson(response, 200, this.orchestrator.getTask(taskId));
      return;
    }

    if (method === "POST" && url.pathname.endsWith("/cancel")) {
      const taskId = url.pathname.split("/")[3] ?? "";
      writeJson(response, 200, await this.orchestrator.cancelTask(taskId));
      return;
    }

    if (method === "POST" && url.pathname.endsWith("/resume")) {
      const taskId = url.pathname.split("/")[3] ?? "";
      writeJson(response, 200, await this.orchestrator.resumeTask(taskId));
      return;
    }

    if (method === "POST" && url.pathname.endsWith("/fork")) {
      const taskId = url.pathname.split("/")[3] ?? "";
      writeJson(response, 200, await this.orchestrator.forkTask(taskId));
      return;
    }

    if (method === "GET" && url.pathname === "/api/events") {
      const taskId = url.searchParams.get("taskId") ?? undefined;
      writeJson(response, 200, this.orchestrator.getTaskEvents(taskId));
      return;
    }

    if (method === "GET" && url.pathname === "/api/proposals") {
      writeJson(response, 200, this.orchestrator.listProposals());
      return;
    }

    if (method === "GET" && url.pathname.startsWith("/api/proposals/")) {
      const proposalId = url.pathname.split("/")[3] ?? "";
      writeJson(response, 200, this.orchestrator.getProposal(proposalId));
      return;
    }

    if (method === "POST" && url.pathname.endsWith("/approve")) {
      const proposalId = url.pathname.split("/")[3] ?? "";
      const body = (await readJson(request)) as { priorityOverride?: boolean };
      writeJson(response, 200, await this.orchestrator.approveProposal(proposalId, body.priorityOverride ?? false));
      return;
    }

    if (method === "GET" && url.pathname === "/api/merge-batches") {
      writeJson(response, 200, this.orchestrator.listMergeBatches());
      return;
    }

    if (method === "POST" && url.pathname.endsWith("/force")) {
      const batchId = url.pathname.split("/")[3] ?? "";
      writeJson(response, 200, await this.orchestrator.forceMergeNow(batchId));
      return;
    }

    if (method === "GET" && url.pathname === "/api/objections") {
      writeJson(response, 200, this.orchestrator.listObjections());
      return;
    }

    if (method === "GET" && url.pathname.startsWith("/api/objections/")) {
      const objectionId = url.pathname.split("/")[3] ?? "";
      writeJson(response, 200, this.orchestrator.getObjection(objectionId));
      return;
    }

    if (method === "POST" && url.pathname.endsWith("/resolve")) {
      const objectionId = url.pathname.split("/")[3] ?? "";
      const body = (await readJson(request)) as ResolveObjectionInput;
      writeJson(response, 200, await this.orchestrator.resolveObjection(objectionId, body));
      return;
    }

    if (method === "GET" && url.pathname === "/api/leases") {
      writeJson(response, 200, this.orchestrator.listLeases());
      return;
    }

    if (method === "GET" && url.pathname === "/api/repo-locks") {
      writeJson(response, 200, this.orchestrator.listRepoLocks());
      return;
    }

    if (method === "GET" && url.pathname === "/api/recovery") {
      writeJson(response, 200, this.orchestrator.getRecoveryStatus());
      return;
    }

    if (method === "POST" && url.pathname === "/api/cleanup") {
      await this.orchestrator.cleanupWorktrees();
      writeJson(response, 200, { ok: true });
      return;
    }

    writeJson(response, 404, { error: "Not found" });
  }
}
