import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { loadConfig } from "../src/config.js";
import { OrchestratorHttpServer } from "../src/http.js";
import { createOrchestrator } from "../src/orchestrator.js";
import type { DecisionPointRecord, ExecutionTrancheRecord, PlanRecord, PlanRevisionRecord } from "../src/types.js";

export type TestOrchestrator = Awaited<ReturnType<typeof createOrchestrator>>;
export type TestServerHarness = {
  orchestrator: TestOrchestrator;
  server: OrchestratorHttpServer;
  baseUrl: string;
};

export function writeCanon(root: string): void {
  fs.writeFileSync(path.join(root, "MISSION.md"), "# Mission\n");
  fs.writeFileSync(path.join(root, "PLAN.md"), "# Plan\n");
  fs.writeFileSync(path.join(root, "DECISIONS.md"), "# Decisions\n");
  fs.writeFileSync(path.join(root, "ARCHITECTURE.md"), "# Architecture\n");
  fs.writeFileSync(path.join(root, "GLOSSARY.md"), "# Glossary\n");
}

export function initGitRepo(repoPath: string): void {
  execFileSync("git", ["init"], { cwd: repoPath });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoPath });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: repoPath });
  fs.writeFileSync(path.join(repoPath, "README.md"), "# temp\n");
  execFileSync("git", ["add", "."], { cwd: repoPath });
  execFileSync("git", ["commit", "-m", "init"], { cwd: repoPath });
}

export function makeRoot(): { root: string; targetRepo: string; scenarioDir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orchestrator-root-"));
  writeCanon(root);
  const targetRepo = path.join(root, "target");
  fs.mkdirSync(targetRepo);
  initGitRepo(targetRepo);
  const scenarioDir = path.join(root, "scenarios");
  fs.mkdirSync(scenarioDir);
  return { root, targetRepo, scenarioDir };
}

export function setFakeWorkerEnv(scenarioDir: string, extra: Record<string, string> = {}): () => void {
  const keys = [
    "ORCHESTRATOR_WORKER_COMMAND",
    "ORCHESTRATOR_WORKER_ARGS_JSON",
    "ORCHESTRATOR_FAKE_SCENARIO_DIR",
    "ORCHESTRATOR_MERGE_WAIT_MS",
    "ORCHESTRATOR_NORMAL_CAPACITY",
    "ORCHESTRATOR_URGENT_CAPACITY",
    "ORCHESTRATOR_PORT"
  ] as const;
  const previous = new Map<string, string | undefined>();
  for (const key of keys) {
    previous.set(key, process.env[key]);
  }
  process.env.ORCHESTRATOR_WORKER_COMMAND = process.execPath;
  process.env.ORCHESTRATOR_WORKER_ARGS_JSON = JSON.stringify([path.join(process.cwd(), "dist/tests/helpers/fake-codex.js")]);
  process.env.ORCHESTRATOR_FAKE_SCENARIO_DIR = scenarioDir;
  for (const [key, value] of Object.entries(extra)) {
    process.env[key] = value;
  }
  return () => {
    for (const key of keys) {
      const value = previous.get(key);
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    for (const key of Object.keys(extra)) {
      if (!keys.includes(key as (typeof keys)[number])) {
        delete process.env[key];
      }
    }
  };
}

export function writeScenario(scenarioDir: string, taskId: string, value: Record<string, unknown>): void {
  fs.writeFileSync(path.join(scenarioDir, `${taskId}.json`), JSON.stringify(value, null, 2));
}

export async function wait(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function walkFiles(root: string, visit: (filePath: string) => void): void {
  if (!fs.existsSync(root)) {
    return;
  }
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const entryPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      walkFiles(entryPath, visit);
      continue;
    }
    visit(entryPath);
  }
}

export function assertUnlockedTree(root: string): void {
  const lockPaths: string[] = [];
  walkFiles(root, (filePath) => {
    const base = path.basename(filePath);
    if (base.endsWith(".lock") || base.endsWith(".lock.json")) {
      lockPaths.push(filePath);
    }
  });
  assert.deepEqual(lockPaths, [], `Expected no lingering lock files under ${root}`);

  const livePids: number[] = [];
  walkFiles(root, (filePath) => {
    if (path.basename(filePath) !== "status.json") {
      return;
    }
    const status = JSON.parse(fs.readFileSync(filePath, "utf8")) as { hostPid?: number };
    if (status.hostPid && isProcessAlive(status.hostPid)) {
      livePids.push(status.hostPid);
    }
  });
  assert.deepEqual(livePids, [], `Expected no live worker processes under ${root}`);

  const probePath = path.join(root, ".artifact-write-probe");
  fs.writeFileSync(probePath, "ok\n");
  fs.rmSync(probePath, { force: true });
}

export function assertArtifactsReleased(root: string): void {
  assertUnlockedTree(root);
}

export async function startServerHarness(root: string): Promise<TestServerHarness> {
  const orchestrator = await createOrchestrator(root);
  const config = loadConfig(root);
  const server = new OrchestratorHttpServer(orchestrator, config.daemonHost, 0);
  await server.start();
  const address = server.address();
  assert.ok(address);
  return {
    orchestrator,
    server,
    baseUrl: `http://${config.daemonHost}:${address!.port}`
  };
}

export async function pump(orchestrator: TestOrchestrator): Promise<void> {
  await (orchestrator as unknown as { tick(): Promise<void> }).tick();
}

export function planView(orchestrator: TestOrchestrator, planId: string): {
  plan: PlanRecord;
  currentRevision: PlanRevisionRecord | null;
  tranches: ExecutionTrancheRecord[];
  decisionPoints: DecisionPointRecord[];
} {
  return orchestrator.getPlan(planId) as {
    plan: PlanRecord;
    currentRevision: PlanRevisionRecord | null;
    tranches: ExecutionTrancheRecord[];
    decisionPoints: DecisionPointRecord[];
  };
}

export async function pumpUntil<T>(
  orchestrator: TestOrchestrator,
  read: () => T,
  predicate: (value: T) => boolean,
  message: string,
  options: {
    timeoutMs?: number;
    intervalMs?: number;
    label?: string;
    describe?: (value: T) => unknown;
  } = {}
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 6_000;
  const intervalMs = options.intervalMs ?? 50;
  const deadline = Date.now() + timeoutMs;
  let nextProgressAt = Date.now();
  while (Date.now() < deadline) {
    await pump(orchestrator);
    const value = read();
    if (predicate(value)) {
      return value;
    }
    if (options.label && Date.now() >= nextProgressAt) {
      const details = options.describe ? options.describe(value) : value;
      process.stderr.write(`[test-progress:${options.label}] ${formatDebug(details)}\n`);
      nextProgressAt = Date.now() + 5_000;
    }
    await wait(intervalMs);
  }
  const value = read();
  const suffix = options.describe ? `\n${formatDebug(options.describe(value))}` : "";
  assert.fail(`${message}${suffix}`);
}

export function describeTask(orchestrator: TestOrchestrator, taskId: string): Record<string, unknown> {
  const task = orchestrator.getTask(taskId);
  if (!task) {
    return { taskId, missing: true };
  }
  const session = orchestrator.getSessionState(taskId) as { runtimeStatus?: { logPath?: string } };
  const events = orchestrator.getTaskEvents(taskId).slice(-5).map((event) => ({
    kind: event.kind,
    createdAt: event.createdAt
  }));
  return {
    taskId,
    type: task.type,
    state: task.state,
    sessionId: task.sessionId,
    sessionMode: task.sessionMode,
    sessionState: task.sessionState,
    recoveryStatus: task.recoveryStatus,
    workerPid: task.workerPid,
    totalTokens: task.totalTokens,
    terminalReason: task.terminalReason,
    runtimeState: session.runtimeStatus ?? null,
    recentEvents: events,
    logTail: tailLog(session.runtimeStatus?.logPath)
  };
}

function tailLog(logPath: string | undefined, maxLines = 12): string[] {
  if (!logPath || !fs.existsSync(logPath)) {
    return [];
  }
  const lines = fs
    .readFileSync(logPath, "utf8")
    .split("\n")
    .map((line) => line.trimEnd())
    .filter(Boolean);
  return lines.slice(-maxLines);
}

function formatDebug(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function implementOutput(summary = "implemented"): Record<string, unknown> {
  return {
    summary,
    doc_change_suggestions: [],
    concerns: [],
    formal_objection: null,
    refreshes: [],
    acceptance_result: "accepted",
    tests_run: [],
    known_risks: [],
    followups: []
  };
}

export function reviewOutput(verdict: "approve" | "reject" | "needs_changes" = "approve"): Record<string, unknown> {
  return {
    summary: "reviewed",
    doc_change_suggestions: [],
    concerns: [],
    formal_objection: null,
    refreshes: [],
    verdict,
    confidence: "high",
    tests_run: [],
    assertions_checked: [],
    blocking_issues: [],
    recommended_followup: []
  };
}

export function mergeOutput(summary = "merge verified"): Record<string, unknown> {
  return {
    summary,
    doc_change_suggestions: [],
    concerns: [],
    formal_objection: null,
    refreshes: [],
    batch_summary: summary,
    proposals_included: [],
    wait_reason: "ready",
    verification_commands: [],
    verification_result: "passed",
    apply_result: "ready",
    conflict_reason: "",
    recommended_followup: []
  };
}
