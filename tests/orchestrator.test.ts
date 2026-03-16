import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { execFileSync } from "node:child_process";
import { createOrchestrator } from "../src/orchestrator.js";

function writeCanon(root: string): void {
  fs.writeFileSync(path.join(root, "MISSION.md"), "# Mission\n");
  fs.writeFileSync(path.join(root, "PLAN.md"), "# Plan\n");
  fs.writeFileSync(path.join(root, "DECISIONS.md"), "# Decisions\n");
  fs.writeFileSync(path.join(root, "ARCHITECTURE.md"), "# Architecture\n");
}

function initGitRepo(repoPath: string): void {
  execFileSync("git", ["init"], { cwd: repoPath });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoPath });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: repoPath });
  fs.writeFileSync(path.join(repoPath, "README.md"), "# temp\n");
  execFileSync("git", ["add", "."], { cwd: repoPath });
  execFileSync("git", ["commit", "-m", "init"], { cwd: repoPath });
}

function makeRoot(): { root: string; targetRepo: string; scenarioDir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orchestrator-root-"));
  writeCanon(root);
  const targetRepo = path.join(root, "target");
  fs.mkdirSync(targetRepo);
  initGitRepo(targetRepo);
  const scenarioDir = path.join(root, "scenarios");
  fs.mkdirSync(scenarioDir);
  return { root, targetRepo, scenarioDir };
}

function setFakeWorkerEnv(scenarioDir: string, extra: Record<string, string> = {}): () => void {
  const keys = [
    "ORCHESTRATOR_WORKER_COMMAND",
    "ORCHESTRATOR_WORKER_ARGS_JSON",
    "ORCHESTRATOR_FAKE_SCENARIO_DIR",
    "ORCHESTRATOR_MERGE_WAIT_MS"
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

function writeScenario(scenarioDir: string, taskId: string, value: Record<string, unknown>): void {
  fs.writeFileSync(path.join(scenarioDir, `${taskId}.json`), JSON.stringify(value, null, 2));
}

async function wait(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function pumpUntil<T>(
  orchestrator: Awaited<ReturnType<typeof createOrchestrator>>,
  read: () => T,
  predicate: (value: T) => boolean,
  message: string
): Promise<T> {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    await (orchestrator as unknown as { tick(): Promise<void> }).tick();
    const value = read();
    if (predicate(value)) {
      return value;
    }
    await wait(50);
  }
  assert.fail(message);
}

test("implement task runs in a session and creates a proposal ref handoff", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  try {
    const orchestrator = await createOrchestrator(root);
    const task = await orchestrator.createTask({
      type: "implement",
      repoPath: targetRepo,
      goal: "Add feature"
    });
    writeScenario(scenarioDir, task.id, {
      start: {
        writeFile: { path: "feature.txt", content: "new feature\n" },
        finalOutput: {
          summary: "implemented",
          doc_change_suggestions: [],
          concerns: [],
          formal_objection: null,
          refreshes: [],
          acceptance_result: "accepted",
          tests_run: [],
          known_risks: [],
          followups: []
        }
      }
    });

    const finished = await pumpUntil(orchestrator, () => orchestrator.getTask(task.id), (value) => value?.state === "succeeded", "implement task did not finish");
    assert.ok(finished);
    assert.ok(finished.sessionId);
    assert.ok(finished.taskRef);
    assert.ok(finished.headCommit);
    const proposal = orchestrator.getProposal(finished.proposalId!);
    assert.ok(proposal);
    assert.equal(proposal!.repoPath, targetRepo);
    assert.equal(proposal!.taskRef, finished.taskRef);
    await orchestrator.shutdown();
  } finally {
    restoreEnv();
  }
});

test("live formal objections pause the task immediately", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  try {
    const orchestrator = await createOrchestrator(root);
    const task = await orchestrator.createTask({
      type: "implement",
      repoPath: targetRepo,
      goal: "Do the wrong thing"
    });
    writeScenario(scenarioDir, task.id, {
      start: {
        events: [
          {
            type: "formal_objection",
            payload: {
              summary: "This is bloated",
              rationale: "The requested path adds needless complexity",
              why_current_direction_is_wrong: "It duplicates behavior",
              proposed_alternative: "Keep the existing single-path implementation",
              affected_scope: ["src"],
              related_refs: []
            }
          }
        ],
        holdOpenMs: 1000
      }
    });

    const paused = await pumpUntil(orchestrator, () => orchestrator.getTask(task.id), (value) => value?.state === "waiting", "formal objection did not pause task");
    assert.ok(paused);
    assert.equal(paused.objectionState, "formal_objection");
    const objections = orchestrator.listObjections();
    assert.equal(objections.length, 1);
    assert.equal(objections[0]!.status, "open");
    await orchestrator.shutdown();
  } finally {
    restoreEnv();
  }
});

test("review tasks inherit the proposal repository", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  try {
    const orchestrator = await createOrchestrator(root);
    const implementTask = await orchestrator.createTask({
      type: "implement",
      repoPath: targetRepo,
      goal: "Create reviewable change"
    });
    writeScenario(scenarioDir, implementTask.id, {
      start: {
        writeFile: { path: "review.txt", content: "review me\n" },
        finalOutput: {
          summary: "implemented",
          doc_change_suggestions: [],
          concerns: [],
          formal_objection: null,
          refreshes: [],
          acceptance_result: "accepted",
          tests_run: [],
          known_risks: [],
          followups: []
        }
      }
    });

    const finished = await pumpUntil(
      orchestrator,
      () => orchestrator.getTask(implementTask.id),
      (value) => value?.state === "succeeded",
      "implement task did not finish"
    );
    const reviewTask = await orchestrator.createTask({
      type: "review",
      repoPath: root,
      goal: "Review proposal",
      proposalId: finished!.proposalId!
    });
    assert.equal(reviewTask.repoPath, targetRepo);
    await orchestrator.shutdown();
  } finally {
    restoreEnv();
  }
});

test("restart recovery schedules session resume and completes the task", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  try {
    let orchestrator = await createOrchestrator(root);
    const task = await orchestrator.createTask({
      type: "implement",
      repoPath: targetRepo,
      goal: "Survive restart"
    });
    writeScenario(scenarioDir, task.id, {
      start: {
        holdOpenMs: 5000
      },
      resume: {
        writeFile: { path: "resumed.txt", content: "resumed\n" },
        finalOutput: {
          summary: "implemented after resume",
          doc_change_suggestions: [],
          concerns: [],
          formal_objection: null,
          refreshes: [],
          acceptance_result: "accepted",
          tests_run: [],
          known_risks: [],
          followups: []
        }
      }
    });

    const running = await pumpUntil(
      orchestrator,
      () => orchestrator.getTask(task.id),
      (value) => Boolean(value?.sessionId && value.state === "running"),
      "session did not start"
    );
    process.kill(running!.workerPid!, "SIGTERM");
    await wait(100);
    await orchestrator.shutdown();

    orchestrator = await createOrchestrator(root);
    const recovered = orchestrator.getTask(task.id);
    assert.ok(recovered);
    assert.equal(recovered!.state, "queued");
    assert.equal(recovered!.sessionMode, "resume");
    assert.equal(recovered!.recoveryStatus, "resumed");

    const finished = await pumpUntil(orchestrator, () => orchestrator.getTask(task.id), (value) => value?.state === "succeeded", "resumed task did not finish");
    assert.ok(finished?.headCommit);
    await orchestrator.shutdown();
  } finally {
    restoreEnv();
  }
});

test("dirty main worktree blocks merge apply and marks the batch conflicted", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir, { ORCHESTRATOR_MERGE_WAIT_MS: "0" });
  try {
    const orchestrator = await createOrchestrator(root);
    const task = await orchestrator.createTask({
      type: "implement",
      repoPath: targetRepo,
      goal: "Create merge candidate"
    });
    writeScenario(scenarioDir, task.id, {
      start: {
        writeFile: { path: "merge.txt", content: "candidate\n" },
        finalOutput: {
          summary: "implemented",
          doc_change_suggestions: [],
          concerns: [],
          formal_objection: null,
          refreshes: [],
          acceptance_result: "accepted",
          tests_run: [],
          known_risks: [],
          followups: []
        }
      }
    });

    const finished = await pumpUntil(orchestrator, () => orchestrator.getTask(task.id), (value) => value?.state === "succeeded", "implement task did not finish");
    await orchestrator.approveProposal(finished!.proposalId!, true);
    fs.writeFileSync(path.join(targetRepo, "DIRTY.txt"), "dirty\n");

    const mergeTask = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((item) => item.type === "merge"),
      (value) => Boolean(value),
      "merge task was not queued"
    );
    const failedMerge = await pumpUntil(
      orchestrator,
      () => orchestrator.getTask(mergeTask!.id),
      (value) => value?.state === "failed",
      "merge task did not fail on dirty main worktree"
    );
    assert.ok(failedMerge);
    const batch = orchestrator.listMergeBatches()[0];
    assert.equal(batch?.state, "conflicted");
    assert.equal(orchestrator.listRepoLocks().length, 0);
    await orchestrator.shutdown();
  } finally {
    restoreEnv();
  }
});
