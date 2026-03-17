import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";
import { OrchestratorHttpServer } from "../src/http.js";
import { createOrchestrator } from "../src/orchestrator.js";
import { assertArtifactsReleased, implementOutput, makeRoot, pumpUntil, setFakeWorkerEnv, writeScenario } from "./test-helpers.js";

test("http server exposes session state, recovery state, and token totals in dashboard", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  try {
    const orchestrator = await createOrchestrator(root);
    const config = loadConfig(root);
    const server = new OrchestratorHttpServer(orchestrator, config.daemonHost, 0);
    await server.start();
    const address = server.address();
    assert.ok(address);
    const baseUrl = `http://${config.daemonHost}:${address!.port}`;

    const task = await orchestrator.createTask({
      type: "implement",
      repoPath: targetRepo,
      goal: "HTTP visible task"
    });
    writeScenario(scenarioDir, task.id, {
      start: {
        writeFile: { path: "http.txt", content: "visible\n" },
        usage: { input_tokens: 500, cached_input_tokens: 50, output_tokens: 25, total_tokens: 525 },
        finalOutput: implementOutput()
      }
    });

    const finished = await pumpUntil(orchestrator, () => orchestrator.getTask(task.id), (value) => value?.state === "succeeded", "implement task did not finish");
    const sessionResponse = await fetch(`${baseUrl}/api/tasks/${task.id}/session`);
    const session = (await sessionResponse.json()) as { totalTokens: number; sessionId: string | null };
    assert.equal(session.totalTokens, 525);
    assert.ok(session.sessionId);

    const recoveryResponse = await fetch(`${baseUrl}/api/recovery`);
    const recovery = (await recoveryResponse.json()) as { activeRecoveries: unknown[] };
    assert.ok(Array.isArray(recovery.activeRecoveries));

    const dashboardResponse = await fetch(`${baseUrl}/`);
    const dashboard = await dashboardResponse.text();
    assert.match(dashboard, /Total Tokens/);
    assert.match(dashboard, /525/);

    assert.ok(finished);
    await server.stop();
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});
