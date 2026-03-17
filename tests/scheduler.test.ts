import test from "node:test";
import assert from "node:assert/strict";
import { chooseNextTask } from "../src/scheduler.js";
import type { TaskRecord } from "../src/types.js";

function task(partial: Partial<TaskRecord>): TaskRecord {
  return {
    id: partial.id ?? "task",
    type: partial.type ?? "implement",
    state: partial.state ?? "queued",
    goal: partial.goal ?? "goal",
    instructions: partial.instructions ?? "",
    repoPath: partial.repoPath ?? "/tmp/repo",
    baseCommit: partial.baseCommit ?? "abc",
    taskRef: partial.taskRef ?? null,
    headCommit: partial.headCommit ?? null,
    fileScope: partial.fileScope ?? [],
    priority: partial.priority ?? 0,
    urgent: partial.urgent ?? false,
    parentTaskId: partial.parentTaskId ?? null,
    proposalId: partial.proposalId ?? null,
    planId: partial.planId ?? null,
    planRevisionId: partial.planRevisionId ?? null,
    trancheId: partial.trancheId ?? null,
    workerPid: partial.workerPid ?? null,
    worktreePath: partial.worktreePath ?? null,
    sessionId: partial.sessionId ?? null,
    sessionMode: partial.sessionMode ?? "start",
    sessionState: partial.sessionState ?? "idle",
    resumeParentSessionId: partial.resumeParentSessionId ?? null,
    lastCheckpointAt: partial.lastCheckpointAt ?? null,
    lastSeenPid: partial.lastSeenPid ?? null,
    recoveryStatus: partial.recoveryStatus ?? "none",
    inputTokens: partial.inputTokens ?? 0,
    cachedInputTokens: partial.cachedInputTokens ?? 0,
    outputTokens: partial.outputTokens ?? 0,
    totalTokens: partial.totalTokens ?? 0,
    refreshCount: partial.refreshCount ?? 0,
    canonVersionsSeen: partial.canonVersionsSeen ?? {},
    objectionState: partial.objectionState ?? "none",
    instructionBundleId: partial.instructionBundleId ?? null,
    blockingDecisionIds: partial.blockingDecisionIds ?? [],
    requiredVerification: partial.requiredVerification ?? [],
    contextData: partial.contextData ?? {},
    output: partial.output ?? null,
    createdAt: partial.createdAt ?? "2026-03-16T00:00:00.000Z",
    updatedAt: partial.updatedAt ?? "2026-03-16T00:00:00.000Z",
    terminalReason: partial.terminalReason ?? null
  };
}

test("scheduler prefers urgent review in burst slot", () => {
  const tasks = [
    task({ id: "run1", state: "running" }),
    task({ id: "run2", state: "running" }),
    task({ id: "run3", state: "running" }),
    task({ id: "run4", state: "running" }),
    task({ id: "review1", type: "review", urgent: true, priority: 1, createdAt: "2026-03-16T00:00:01.000Z" })
  ];
  const decision = chooseNextTask(tasks, 4, 1);
  assert.equal(decision.task?.id, "review1");
  assert.equal(decision.useUrgentSlot, true);
});

test("scheduler uses class priority in normal slots", () => {
  const tasks = [
    task({ id: "impl", type: "implement", priority: 5 }),
    task({ id: "merge", type: "merge", priority: 0 }),
    task({ id: "review", type: "review", priority: 0 })
  ];
  const decision = chooseNextTask(tasks, 4, 1);
  assert.equal(decision.task?.id, "review");
  assert.equal(decision.useUrgentSlot, false);
});
