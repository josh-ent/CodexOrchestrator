import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { loadConfig } from "../src/config.js";
import { OrchestratorHttpServer } from "../src/http.js";
import { createOrchestrator } from "../src/orchestrator.js";
import { assertArtifactsReleased, makeRoot, setFakeWorkerEnv } from "./test-helpers.js";

function mcpServerPath(): string {
  return path.join(process.cwd(), "dist/src/mcp-server.js");
}

async function exchange(lines: string[], expectedResponses: number, cwd: string): Promise<unknown[]> {
  const child = spawn(process.execPath, [mcpServerPath()], {
    cwd,
    stdio: ["pipe", "pipe", "inherit"]
  });
  const results: unknown[] = [];
  let buffer = "";
  let resolved = false;

  const completion = new Promise<unknown[]>((resolve, reject) => {
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      const parts = buffer.split("\n");
      buffer = parts.pop() ?? "";
      for (const part of parts) {
        if (part.trim()) {
          results.push(JSON.parse(part));
          if (!resolved && results.length >= expectedResponses) {
            resolved = true;
            child.kill("SIGTERM");
            resolve(results);
          }
        }
      }
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (resolved || code === 0 || code === null) {
        if (!resolved) {
          resolve(results);
        }
        return;
      }
      reject(new Error(`mcp server exited with ${code}`));
    });
  });

  for (const line of lines) {
    child.stdin.write(`${line}\n`);
  }
  child.stdin.end();
  return await completion;
}

test("mcp server exposes scheduler and session tools", async () => {
  const { root, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir, { ORCHESTRATOR_PORT: String(45000 + Math.floor(Math.random() * 1000)) });
  try {
    const orchestrator = await createOrchestrator(root);
    const config = loadConfig(root);
    const server = new OrchestratorHttpServer(orchestrator, config.daemonHost, config.daemonPort);
    await server.start();

    const responses = await exchange([
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
      JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_scheduler_status", arguments: {} } })
    ], 3, root);

    const listResponse = responses.find((response) => (response as { id?: number }).id === 2) as { result?: { tools?: Array<{ name: string }> } };
    assert.ok(listResponse.result?.tools?.some((tool) => tool.name === "get_session_state"));
    assert.ok(listResponse.result?.tools?.some((tool) => tool.name === "get_recovery_status"));
    assert.ok(listResponse.result?.tools?.some((tool) => tool.name === "create_intake"));
    assert.ok(listResponse.result?.tools?.some((tool) => tool.name === "make_it_so"));

    const schedulerResponse = responses.find((response) => (response as { id?: number }).id === 3) as {
      result?: { content?: Array<{ text: string }> };
    };
    assert.ok(schedulerResponse.result?.content?.[0]?.text.includes("normalCapacity"));

    await server.stop();
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});
