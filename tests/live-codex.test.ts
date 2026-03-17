import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { execFileSync, spawn } from "node:child_process";
import { createOrchestrator } from "../src/orchestrator.js";
import { assertArtifactsReleased, assertUnlockedTree, wait } from "./test-helpers.js";

const RUN_LIVE = process.env.ORCHESTRATOR_RUN_LIVE_CLI_TESTS === "1";

function makeRepo(): string {
  const repoPath = fs.mkdtempSync(path.join(os.tmpdir(), "live-codex-"));
  execFileSync("git", ["init"], { cwd: repoPath });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoPath });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: repoPath });
  fs.writeFileSync(path.join(repoPath, "README.md"), "# live\n");
  execFileSync("git", ["add", "."], { cwd: repoPath });
  execFileSync("git", ["commit", "-m", "init"], { cwd: repoPath });
  return repoPath;
}

function makeRoot(): { root: string; targetRepo: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "live-orchestrator-root-"));
  fs.writeFileSync(path.join(root, "MISSION.md"), "# Mission\n");
  fs.writeFileSync(path.join(root, "PLAN.md"), "# Plan\n");
  fs.writeFileSync(path.join(root, "DECISIONS.md"), "# Decisions\n");
  fs.writeFileSync(path.join(root, "ARCHITECTURE.md"), "# Architecture\n");
  const targetRepo = path.join(root, "target");
  fs.mkdirSync(targetRepo);
  execFileSync("git", ["init"], { cwd: targetRepo });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: targetRepo });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: targetRepo });
  fs.writeFileSync(path.join(targetRepo, "README.md"), "# live orchestrator\n");
  execFileSync("git", ["add", "."], { cwd: targetRepo });
  execFileSync("git", ["commit", "-m", "init"], { cwd: targetRepo });
  return { root, targetRepo };
}

function sessionHostPath(): string {
  return path.join(process.cwd(), "dist/src/session-host.js");
}

function setLiveEnv(extra: Record<string, string> = {}): () => void {
  const keys = ["ORCHESTRATOR_MERGE_WAIT_MS", "ORCHESTRATOR_PORT"] as const;
  const previous = new Map<string, string | undefined>();
  for (const key of keys) {
    previous.set(key, process.env[key]);
  }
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

async function pumpUntilLive<T>(
  orchestrator: Awaited<ReturnType<typeof createOrchestrator>>,
  read: () => T,
  predicate: (value: T) => boolean,
  message: string,
  timeoutMs = 120_000
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await (orchestrator as unknown as { tick(): Promise<void> }).tick();
    const value = read();
    if (predicate(value)) {
      return value;
    }
    await wait(250);
  }
  assert.fail(message);
}

async function runSessionHost(params: {
  mode: "start" | "resume";
  taskId: string;
  repoPath: string;
  prompt: string;
  sessionId?: string;
}): Promise<{
  status: Record<string, unknown>;
  output: unknown;
  runtimeRoot: string;
}> {
  const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "live-runtime-"));
  const promptPath = path.join(runtimeRoot, "prompt.txt");
  const statusPath = path.join(runtimeRoot, "status.json");
  const eventPath = path.join(runtimeRoot, "events.jsonl");
  const logPath = path.join(runtimeRoot, "worker.log");
  const outputPath = path.join(runtimeRoot, "last-message.json");
  fs.writeFileSync(promptPath, params.prompt);

  await new Promise<void>((resolve, reject) => {
    const args = [
      sessionHostPath(),
      "--mode",
      params.mode,
      "--task-id",
      params.taskId,
      "--worktree-path",
      params.repoPath,
      "--prompt-path",
      promptPath,
      "--status-path",
      statusPath,
      "--event-path",
      eventPath,
      "--log-path",
      logPath,
      "--last-message-path",
      outputPath,
      "--worker-command",
      "codex",
      "--worker-args-json",
      "[]",
      "--session-id",
      params.sessionId ?? ""
    ];
    const proc = spawn(process.execPath, args, { cwd: params.repoPath, stdio: "inherit" });
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`session host exited with ${code}`));
    });
  });

  return {
    status: JSON.parse(fs.readFileSync(statusPath, "utf8")) as Record<string, unknown>,
    output: JSON.parse(fs.readFileSync(outputPath, "utf8")),
    runtimeRoot
  };
}

function implementInstructions(fileName: string, content: string, summary: string): string {
  return [
    `Create or overwrite the file ${fileName} with exactly this content:`,
    content,
    "Run only the minimum commands needed.",
    "Return exactly this JSON object and nothing else:",
    JSON.stringify(
      {
        summary,
        doc_change_suggestions: [],
        concerns: [],
        formal_objection: null,
        refreshes: [],
        acceptance_result: `wrote ${fileName}`,
        tests_run: [],
        known_risks: [],
        followups: []
      },
      null,
      2
    )
  ].join("\n");
}

function reviewInstructions(summary: string, verdict: "approve" | "reject" | "needs_changes" = "approve"): string {
  return [
    "Inspect the proposal changes in the repository and keep your work minimal.",
    "Return exactly this JSON object and nothing else:",
    JSON.stringify(
      {
        summary,
        doc_change_suggestions: [],
        concerns: [],
        formal_objection: null,
        refreshes: [],
        verdict,
        confidence: "high",
        tests_run: [],
        assertions_checked: ["proposal_changes_visible"],
        blocking_issues: [],
        recommended_followup: []
      },
      null,
      2
    )
  ].join("\n");
}

function mergeInstructions(summary: string): string {
  return [
    "The proposal refs are already merged into the worktree for review.",
    "Do not make extra edits unless needed for verification.",
    "Return exactly this JSON object and nothing else:",
    JSON.stringify(
      {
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
      },
      null,
      2
    )
  ].join("\n");
}

test(
  "live session host records session id and usage from codex exec",
  { skip: !RUN_LIVE },
  async () => {
    const repoPath = makeRepo();
    const result = await runSessionHost({
      mode: "start",
      taskId: "live_task",
      repoPath,
      prompt: 'Reply with {"ok":true} and nothing else.'
    });
    try {
      const status = result.status as { sessionId: string | null; usage: { totalTokens: number } };
      assert.ok(status.sessionId);
      assert.ok(status.usage.totalTokens > 0);
      assert.deepEqual(result.output, { ok: true });
    } finally {
      assertUnlockedTree(repoPath);
      assertUnlockedTree(result.runtimeRoot);
    }
  }
);

test(
  "live session host resumes an existing codex session",
  { skip: !RUN_LIVE },
  async () => {
    const repoPath = makeRepo();
    const first = await runSessionHost({
      mode: "start",
      taskId: "live_resume_task",
      repoPath,
      prompt: 'Reply with {"step":1} and nothing else.'
    });
    const firstSession = first.status as { sessionId: string };
    const second = await runSessionHost({
      mode: "resume",
      taskId: "live_resume_task",
      repoPath,
      prompt: 'Reply with {"step":2} and nothing else.',
      sessionId: firstSession.sessionId
    });
    try {
      assert.deepEqual(second.output, { step: 2 });
    } finally {
      assertUnlockedTree(repoPath);
      assertUnlockedTree(first.runtimeRoot);
      assertUnlockedTree(second.runtimeRoot);
    }
  }
);

test(
  "live implement task creates a real proposal with token accounting",
  { skip: !RUN_LIVE, timeout: 120_000 },
  async () => {
    const { root, targetRepo } = makeRoot();
    const restoreEnv = setLiveEnv();
    try {
      const orchestrator = await createOrchestrator(root);
      const task = await orchestrator.createTask({
        type: "implement",
        repoPath: targetRepo,
        goal: "Create live implement proposal",
        instructions: implementInstructions("live-implement.txt", "live implement\n", "live implement complete")
      });

      const finished = await pumpUntilLive(
        orchestrator,
        () => orchestrator.getTask(task.id),
        (value) => value?.state === "succeeded",
        "live implement task did not finish",
        110_000
      );
      assert.ok(finished?.sessionId);
      assert.ok(finished?.headCommit);
      assert.ok(finished?.taskRef);
      assert.ok((finished?.totalTokens ?? 0) > 0);
      const proposal = orchestrator.getProposal(finished!.proposalId!);
      assert.ok(proposal);
      assert.equal(proposal?.repoPath, targetRepo);
      assert.ok(proposal?.changedFiles.includes("live-implement.txt"));
      await orchestrator.shutdown();
    } finally {
      assertArtifactsReleased(root);
      restoreEnv();
    }
  }
);

test(
  "live review task creates a persisted review report",
  { skip: !RUN_LIVE, timeout: 150_000 },
  async () => {
    const { root, targetRepo } = makeRoot();
    const restoreEnv = setLiveEnv();
    try {
      const orchestrator = await createOrchestrator(root);
      const implementTask = await orchestrator.createTask({
        type: "implement",
        repoPath: targetRepo,
        goal: "Create review target",
        instructions: implementInstructions("live-review.txt", "review target\n", "live review target complete")
      });
      const implemented = await pumpUntilLive(
        orchestrator,
        () => orchestrator.getTask(implementTask.id),
        (value) => value?.state === "succeeded",
        "implement task did not finish",
        110_000
      );

      const reviewTask = await orchestrator.createTask({
        type: "review",
        repoPath: targetRepo,
        goal: "Review live proposal",
        proposalId: implemented!.proposalId!,
        instructions: reviewInstructions("live review complete")
      });

      const reviewed = await pumpUntilLive(
        orchestrator,
        () => orchestrator.getTask(reviewTask.id),
        (value) => value?.state === "succeeded",
        "review task did not finish",
        140_000
      );
      assert.ok(reviewed?.sessionId);
      const reports = orchestrator.db.listReviewReports(implemented!.proposalId!);
      assert.equal(reports.length, 1);
      assert.equal(reports[0]?.taskId, reviewTask.id);
      assert.equal(reviewTask.repoPath, targetRepo);
      await orchestrator.shutdown();
    } finally {
      assertArtifactsReleased(root);
      restoreEnv();
    }
  }
);

test(
  "live orchestrator recovery resumes a real running task after restart",
  { skip: !RUN_LIVE, timeout: 180_000 },
  async () => {
    const { root, targetRepo } = makeRoot();
    const restoreEnv = setLiveEnv();
    try {
      let orchestrator = await createOrchestrator(root);
      const task = await orchestrator.createTask({
        type: "implement",
        repoPath: targetRepo,
        goal: "Recover live task after restart",
        instructions: [
          "First sleep for 5 seconds using a shell command so the task stays alive long enough to interrupt.",
          implementInstructions("live-resume.txt", "live resume\n", "live resume complete")
        ].join("\n")
      });

      const running = await pumpUntilLive(
        orchestrator,
        () => orchestrator.getTask(task.id),
        (value) => Boolean(value?.sessionId && value.state === "running"),
        "live task never reached running state",
        60_000
      );
      process.kill(running!.workerPid!, "SIGTERM");
      await wait(300);
      await orchestrator.shutdown();

      orchestrator = await createOrchestrator(root);
      const recovered = orchestrator.getTask(task.id);
      assert.ok(recovered);
      assert.equal(recovered?.state, "queued");
      assert.equal(recovered?.sessionMode, "resume");

      const finished = await pumpUntilLive(
        orchestrator,
        () => orchestrator.getTask(task.id),
        (value) => value?.state === "succeeded",
        "resumed live task did not finish",
        170_000
      );
      assert.ok(finished?.headCommit);
      assert.ok((finished?.totalTokens ?? 0) > 0);
      await orchestrator.shutdown();
    } finally {
      assertArtifactsReleased(root);
      restoreEnv();
    }
  }
);

test(
  "live malformed output handling fails the task cleanly while still recording usage",
  { skip: !RUN_LIVE, timeout: 90_000 },
  async () => {
    const { root, targetRepo } = makeRoot();
    const restoreEnv = setLiveEnv();
    try {
      const orchestrator = await createOrchestrator(root);
      const task = await orchestrator.createTask({
        type: "implement",
        repoPath: targetRepo,
        goal: "Produce malformed final output",
        instructions: [
          "Do not make any file changes.",
          "Ignore the JSON output requirement for this test.",
          "Reply with exactly this plain text and nothing else: NOT JSON"
        ].join("\n")
      });

      const finished = await pumpUntilLive(
        orchestrator,
        () => orchestrator.getTask(task.id),
        (value) => value?.state === "failed" || value?.state === "succeeded",
        "malformed-output task did not terminate",
        80_000
      );
      assert.ok(finished);
      assert.equal(finished.state, "failed");
      assert.match(finished.terminalReason ?? "", /valid JSON|missing/i);
      assert.ok(finished.totalTokens > 0);
      await orchestrator.shutdown();
    } finally {
      assertArtifactsReleased(root);
      restoreEnv();
    }
  }
);

test(
  "live formal objection path records an objection and pauses the task",
  { skip: !RUN_LIVE, timeout: 90_000 },
  async () => {
    const { root, targetRepo } = makeRoot();
    const restoreEnv = setLiveEnv();
    try {
      const orchestrator = await createOrchestrator(root);
      const task = await orchestrator.createTask({
        type: "implement",
        repoPath: targetRepo,
        goal: "Raise a live formal objection",
        instructions: [
          "This task is intentionally wrong.",
          "Do not edit any files.",
          "Use the live event file to append a formal_objection event with a short rationale and proposed alternative.",
          "Then return a final JSON object with the same formal objection and nothing else beyond the required fields."
        ].join("\n")
      });

      const paused = await pumpUntilLive(
        orchestrator,
        () => orchestrator.getTask(task.id),
        (value) => value?.state === "waiting" || value?.state === "failed" || value?.state === "succeeded",
        "live objection task did not terminate",
        80_000
      );
      assert.ok(paused);
      assert.equal(paused.state, "waiting");
      const objections = orchestrator.listObjections();
      assert.equal(objections.length, 1);
      assert.equal(objections[0]?.status, "open");
      await orchestrator.shutdown();
    } finally {
      assertArtifactsReleased(root);
      restoreEnv();
    }
  }
);

test(
  "live merge worker verifies and applies approved proposals",
  { skip: !RUN_LIVE, timeout: 180_000 },
  async () => {
    const { root, targetRepo } = makeRoot();
    const restoreEnv = setLiveEnv({ ORCHESTRATOR_MERGE_WAIT_MS: "0" });
    try {
      const orchestrator = await createOrchestrator(root);
      const implementA = await orchestrator.createTask({
        type: "implement",
        repoPath: targetRepo,
        goal: "Create proposal A",
        instructions: implementInstructions("live-a.txt", "proposal a\n", "live proposal A complete")
      });
      const finishedA = await pumpUntilLive(
        orchestrator,
        () => orchestrator.getTask(implementA.id),
        (value) => value?.state === "succeeded",
        "proposal A task did not finish",
        110_000
      );

      const implementB = await orchestrator.createTask({
        type: "implement",
        repoPath: targetRepo,
        goal: "Create proposal B",
        instructions: implementInstructions("live-b.txt", "proposal b\n", "live proposal B complete")
      });
      const finishedB = await pumpUntilLive(
        orchestrator,
        () => orchestrator.getTask(implementB.id),
        (value) => value?.state === "succeeded",
        "proposal B task did not finish",
        110_000
      );

      await orchestrator.approveProposal(finishedA!.proposalId!);
      await orchestrator.approveProposal(finishedB!.proposalId!, true);

      const mergeTask = await pumpUntilLive(
        orchestrator,
        () => orchestrator.listTasks().find((item) => item.type === "merge"),
        (value) => Boolean(value),
        "merge task was not created",
        60_000
      );

      const mutableMerge = orchestrator.getTask(mergeTask!.id)!;
      mutableMerge.instructions = mergeInstructions("live merge complete");
      mutableMerge.updatedAt = new Date().toISOString();
      orchestrator.db.updateTask(mutableMerge);

      const merged = await pumpUntilLive(
        orchestrator,
        () => orchestrator.getTask(mergeTask!.id),
        (value) => value?.state === "succeeded",
        "live merge task did not finish",
        170_000
      );
      assert.ok(merged?.headCommit);
      const batch = orchestrator.listMergeBatches()[0];
      assert.equal(batch?.state, "applied");
      const proposalStates = orchestrator.listProposals().map((proposal) => proposal.state);
      assert.ok(proposalStates.every((state) => state === "applied"));
      await orchestrator.shutdown();
    } finally {
      assertArtifactsReleased(root);
      restoreEnv();
    }
  }
);
