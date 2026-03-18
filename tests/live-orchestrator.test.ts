import test from "node:test";
import assert from "node:assert/strict";
import process from "node:process";
import { createOrchestrator } from "../src/orchestrator.js";
import { assertArtifactsReleased, describeTask, pumpUntil, wait } from "./test-helpers.js";
import { implementInstructions, makeLiveRoot, reviewInstructions, RUN_LIVE, setLiveEnv } from "./live-helpers.js";

test(
  "live implement task creates a real proposal with token accounting",
  { skip: !RUN_LIVE, timeout: 120_000 },
  async () => {
    const { root, targetRepo } = makeLiveRoot();
    const restoreEnv = setLiveEnv();
    try {
      const orchestrator = await createOrchestrator(root);
      const task = await orchestrator.createTask({
        type: "implement",
        repoPath: targetRepo,
        goal: "Create live implement proposal",
        instructions: implementInstructions("live-implement.txt", "live implement\n", "live implement complete")
      });

      const finished = await pumpUntil(
        orchestrator,
        () => orchestrator.getTask(task.id),
        (value) => value?.state === "succeeded",
        "live implement task did not finish",
        { timeoutMs: 110_000, intervalMs: 250, label: task.id, describe: () => describeTask(orchestrator, task.id) }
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
    const { root, targetRepo } = makeLiveRoot();
    const restoreEnv = setLiveEnv();
    try {
      const orchestrator = await createOrchestrator(root);
      const implementTask = await orchestrator.createTask({
        type: "implement",
        repoPath: targetRepo,
        goal: "Create review target",
        instructions: implementInstructions("live-review.txt", "review target\n", "live review target complete")
      });
      const implemented = await pumpUntil(
        orchestrator,
        () => orchestrator.getTask(implementTask.id),
        (value) => value?.state === "succeeded",
        "implement task did not finish",
        { timeoutMs: 110_000, intervalMs: 250, label: implementTask.id, describe: () => describeTask(orchestrator, implementTask.id) }
      );

      const reviewTask = await orchestrator.createTask({
        type: "review",
        repoPath: targetRepo,
        goal: "Review live proposal",
        proposalId: implemented!.proposalId!,
        instructions: reviewInstructions("live review complete")
      });

      const reviewed = await pumpUntil(
        orchestrator,
        () => orchestrator.getTask(reviewTask.id),
        (value) => value?.state === "succeeded",
        "review task did not finish",
        { timeoutMs: 140_000, intervalMs: 250, label: reviewTask.id, describe: () => describeTask(orchestrator, reviewTask.id) }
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
    const { root, targetRepo } = makeLiveRoot();
    const restoreEnv = setLiveEnv();
    try {
      let orchestrator = await createOrchestrator(root);
      const task = await orchestrator.createTask({
        type: "implement",
        repoPath: targetRepo,
        goal: "Recover live task after restart",
        instructions: implementInstructions("live-resume.txt", "live resume\n", "live resume complete")
      });

      const running = await pumpUntil(
        orchestrator,
        () => orchestrator.getTask(task.id),
        (value) => Boolean(value?.sessionId && value?.workerPid && value.state === "running"),
        "live task never reached running state",
        { timeoutMs: 60_000, intervalMs: 250, label: task.id, describe: () => describeTask(orchestrator, task.id) }
      );
      process.kill(running!.workerPid!, "SIGTERM");
      await wait(300);
      await orchestrator.shutdown();

      orchestrator = await createOrchestrator(root);
      const recovered = orchestrator.getTask(task.id);
      assert.ok(recovered);
      assert.equal(recovered?.state, "queued");
      assert.equal(recovered?.sessionMode, "resume");

      const finished = await pumpUntil(
        orchestrator,
        () => orchestrator.getTask(task.id),
        (value) => value?.state === "succeeded",
        "resumed live task did not finish",
        { timeoutMs: 170_000, intervalMs: 250, label: task.id, describe: () => describeTask(orchestrator, task.id) }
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
  "live formal objection path records an objection and pauses the task",
  { skip: !RUN_LIVE, timeout: 90_000 },
  async () => {
    const { root, targetRepo } = makeLiveRoot();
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

      const paused = await pumpUntil(
        orchestrator,
        () => orchestrator.getTask(task.id),
        (value) => value?.state === "waiting" || value?.state === "failed" || value?.state === "succeeded",
        "live objection task did not terminate",
        { timeoutMs: 80_000, intervalMs: 250, label: task.id, describe: () => describeTask(orchestrator, task.id) }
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
  { skip: !RUN_LIVE, timeout: 150_000 },
  async () => {
    const { root, targetRepo } = makeLiveRoot();
    const restoreEnv = setLiveEnv({ ORCHESTRATOR_MERGE_WAIT_MS: "0" });
    try {
      const orchestrator = await createOrchestrator(root);
      const implementTask = await orchestrator.createTask({
        type: "implement",
        repoPath: targetRepo,
        goal: "Create proposal for live merge",
        instructions: implementInstructions("live-merge.txt", "proposal merge\n", "live merge proposal complete")
      });

      const finished = await pumpUntil(
        orchestrator,
        () => orchestrator.getTask(implementTask.id),
        (value) => value?.state === "succeeded",
        "merge proposal task did not finish",
        { timeoutMs: 110_000, intervalMs: 250, label: implementTask.id, describe: () => describeTask(orchestrator, implementTask.id) }
      );
      await orchestrator.approveProposal(finished!.proposalId!, true);

      const mergeTask = await pumpUntil(
        orchestrator,
        () => orchestrator.listTasks().find((item) => item.type === "merge"),
        (value) => Boolean(value),
        "merge task was not created",
        {
          timeoutMs: 60_000,
          intervalMs: 250,
          label: "merge-batch",
          describe: () => ({
            batches: orchestrator.listMergeBatches().map((batch) => ({
              id: batch.id,
              state: batch.state,
              triggerReason: batch.triggerReason,
              targetHead: batch.targetHead
            })),
            tasks: orchestrator.listTasks().map((task) => ({ id: task.id, type: task.type, state: task.state }))
          })
        }
      );

      const merged = await pumpUntil(
        orchestrator,
        () => orchestrator.getTask(mergeTask!.id),
        (value) => value?.state === "succeeded",
        "live merge task did not finish",
        { timeoutMs: 120_000, intervalMs: 250, label: mergeTask!.id, describe: () => describeTask(orchestrator, mergeTask!.id) }
      );
      assert.ok(merged?.headCommit);
      const batch = orchestrator.listMergeBatches()[0];
      assert.equal(batch?.state, "applied");
      const proposalStates = orchestrator.listProposals().map((proposal) => proposal.state);
      assert.deepEqual(proposalStates, ["applied"]);
      await orchestrator.shutdown();
    } finally {
      assertArtifactsReleased(root);
      restoreEnv();
    }
  }
);
