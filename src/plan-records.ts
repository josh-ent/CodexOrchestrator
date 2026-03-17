import type {
  BudgetPolicy,
  CreateDecisionPointInput,
  CreateExecutionTrancheInput,
  CreatePlanInput,
  CreatePlanRevisionInput,
  DecisionPointRecord,
  ExecutionPolicy,
  ExecutionTrancheRecord,
  PlanRecord,
  PlanRevisionRecord
} from "./types.js";
import { createId, nowIso } from "./util.js";

export function normalizeBudgetPolicy(policy: Partial<BudgetPolicy> | undefined): BudgetPolicy {
  return {
    planBudgetTokens: policy?.planBudgetTokens ?? null,
    taskBudgetTokens: policy?.taskBudgetTokens ?? null,
    softWarningRatio: policy?.softWarningRatio ?? 0.8
  };
}

export function normalizeExecutionPolicy(repoPath: string, policy: Partial<ExecutionPolicy> | undefined): ExecutionPolicy {
  return {
    allowMergeApply: policy?.allowMergeApply ?? true,
    allowExternalTools: policy?.allowExternalTools ?? true,
    allowNetwork: policy?.allowNetwork ?? true,
    repoScope: policy?.repoScope?.length ? policy.repoScope : [repoPath]
  };
}

export function createPlanRevisionRecord(
  plan: PlanRecord,
  revisionNumber: number,
  input: CreatePlanInput | CreatePlanRevisionInput
): PlanRevisionRecord {
  return {
    id: createId("plan_revision"),
    planId: plan.id,
    revisionNumber,
    summary: input.summary ?? plan.goal,
    goal: input.goal ?? plan.goal,
    successCriteria: input.successCriteria ?? [],
    scopeBoundaries: input.scopeBoundaries ?? [],
    assumptions: input.assumptions ?? [],
    architectureDirection: input.architectureDirection ?? "",
    risks: input.risks ?? [],
    acceptanceChecks: input.acceptanceChecks ?? [],
    budgetPolicy: normalizeBudgetPolicy(input.budgetPolicy),
    executionPolicy: normalizeExecutionPolicy(plan.repoPath, input.executionPolicy),
    createdAt: nowIso(),
    approvedAt: null
  };
}

export function createExecutionTranches(
  plan: PlanRecord,
  revision: PlanRevisionRecord,
  trancheInputs: CreateExecutionTrancheInput[] = [],
  normalizeRepoPath: (repoPath: string) => string
): ExecutionTrancheRecord[] {
  return trancheInputs.map((trancheInput, position) => {
    const createdAt = nowIso();
    return {
      id: createId("tranche"),
      planId: plan.id,
      planRevisionId: revision.id,
      position,
      repoPath: normalizeRepoPath(trancheInput.repoPath ?? plan.repoPath),
      title: trancheInput.title,
      goal: trancheInput.goal,
      instructions: trancheInput.instructions ?? "",
      fileScope: trancheInput.fileScope ?? [],
      requiredVerification: trancheInput.requiredVerification ?? [],
      priority: trancheInput.priority ?? 0,
      urgent: trancheInput.urgent ?? false,
      state: "planned",
      taskId: null,
      createdAt,
      updatedAt: createdAt
    };
  });
}

export function createDecisionPointRecords(
  plan: PlanRecord,
  revision: PlanRevisionRecord,
  inputs: CreateDecisionPointInput[]
): DecisionPointRecord[] {
  return inputs.map((input) => {
    const createdAt = nowIso();
    return {
      id: createId("decision"),
      planId: plan.id,
      planRevisionId: input.planRevisionId ?? revision.id,
      relatedTaskId: input.relatedTaskId ?? null,
      relatedTrancheId: input.relatedTrancheId ?? null,
      question: input.question,
      rationale: input.rationale,
      recommendation: input.recommendation ?? "",
      alternatives: input.alternatives ?? [],
      affectedScope: input.affectedScope ?? [],
      blocking: input.blocking ?? false,
      status: "open",
      disposition: null,
      createdAt,
      updatedAt: createdAt
    };
  });
}
