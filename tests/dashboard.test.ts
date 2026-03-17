import test from "node:test";
import assert from "node:assert/strict";
import { renderDashboard } from "../src/html.js";
import type {
  AutonomyStateRecord,
  DecisionPointRecord,
  ExecutionTrancheRecord,
  IntakeRecord,
  MergeBatchRecord,
  ObjectionRecord,
  PlanRecord,
  ProposalRecord,
  RepoLockRecord,
  SchedulerStatus,
  TaskRecord
} from "../src/types.js";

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

test("dashboard renders token totals and per-task token counts", () => {
  const autonomy: AutonomyStateRecord = {
    mode: "manual",
    status: "idle",
    planId: null,
    planRevisionId: null,
    pausedReason: null,
    createdAt: "2026-03-16T00:00:00.000Z",
    updatedAt: "2026-03-16T00:00:00.000Z"
  };
  const scheduler: SchedulerStatus = {
    normalCapacity: 4,
    urgentCapacity: 1,
    runningNormal: 1,
    runningUrgent: 0,
    queuedByType: { implement: 0, review: 0, merge: 0 }
  };
  const html = renderDashboard({
    autonomy,
    scheduler,
    intakes: [] as IntakeRecord[],
    plans: [] as PlanRecord[],
    decisionPoints: [] as DecisionPointRecord[],
    tranches: [] as ExecutionTrancheRecord[],
    instructionBundles: [],
    tasks: [task({ id: "task_a", totalTokens: 120, inputTokens: 90, cachedInputTokens: 20, outputTokens: 30 })],
    proposals: [] as ProposalRecord[],
    objections: [] as ObjectionRecord[],
    mergeBatches: [] as MergeBatchRecord[],
    repoLocks: [] as RepoLockRecord[],
    canonDocs: {
      "MISSION.md": "# Mission",
      "PLAN.md": "# Plan",
      "DECISIONS.md": "# Decisions",
      "ARCHITECTURE.md": "# Architecture",
      "GLOSSARY.md": "# Glossary"
    }
  });
  assert.match(html, /Total Tokens/);
  assert.match(html, />120</);
  assert.match(html, /Input Tokens/);
  assert.match(html, /Cached Input/);
  assert.match(html, /Output Tokens/);
});
