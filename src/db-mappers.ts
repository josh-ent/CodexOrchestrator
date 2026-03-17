import type {
  AutonomyStateRecord,
  BudgetPolicy,
  DecisionPointRecord,
  ExecutionPolicy,
  ExecutionTrancheRecord,
  IntakeRecord,
  InstructionBundleRecord,
  MergeBatchRecord,
  ObjectionRecord,
  PlanRecord,
  PlanRevisionRecord,
  ProposalRecord,
  RepoLockRecord,
  ReviewReportRecord,
  TaskEventRecord,
  TaskRecord
} from "./types.js";
import { parseJson } from "./util.js";

export function defaultBudgetPolicy(): BudgetPolicy {
  return {
    planBudgetTokens: null,
    taskBudgetTokens: null,
    softWarningRatio: 0.8
  };
}

export function defaultExecutionPolicy(): ExecutionPolicy {
  return {
    allowMergeApply: true,
    allowExternalTools: true,
    allowNetwork: true,
    repoScope: []
  };
}

export function mapTask(row: Record<string, unknown>): TaskRecord {
  return {
    id: String(row.id),
    type: row.type as TaskRecord["type"],
    state: row.state as TaskRecord["state"],
    goal: String(row.goal),
    instructions: String(row.instructions),
    repoPath: String(row.repo_path),
    baseCommit: String(row.base_commit),
    taskRef: row.task_ref ? String(row.task_ref) : null,
    headCommit: row.head_commit ? String(row.head_commit) : null,
    fileScope: parseJson(String(row.file_scope_json), []),
    priority: Number(row.priority),
    urgent: Number(row.urgent) === 1,
    parentTaskId: row.parent_task_id ? String(row.parent_task_id) : null,
    proposalId: row.proposal_id ? String(row.proposal_id) : null,
    planId: row.plan_id ? String(row.plan_id) : null,
    planRevisionId: row.plan_revision_id ? String(row.plan_revision_id) : null,
    trancheId: row.tranche_id ? String(row.tranche_id) : null,
    workerPid: row.worker_pid ? Number(row.worker_pid) : null,
    worktreePath: row.worktree_path ? String(row.worktree_path) : null,
    sessionId: row.session_id ? String(row.session_id) : null,
    sessionMode: row.session_mode as TaskRecord["sessionMode"],
    sessionState: row.session_state as TaskRecord["sessionState"],
    resumeParentSessionId: row.resume_parent_session_id ? String(row.resume_parent_session_id) : null,
    lastCheckpointAt: row.last_checkpoint_at ? String(row.last_checkpoint_at) : null,
    lastSeenPid: row.last_seen_pid ? Number(row.last_seen_pid) : null,
    recoveryStatus: row.recovery_status as TaskRecord["recoveryStatus"],
    inputTokens: Number(row.input_tokens),
    cachedInputTokens: Number(row.cached_input_tokens),
    outputTokens: Number(row.output_tokens),
    totalTokens: Number(row.total_tokens),
    refreshCount: Number(row.refresh_count),
    canonVersionsSeen: parseJson(String(row.canon_versions_seen_json), {}),
    objectionState: row.objection_state as TaskRecord["objectionState"],
    instructionBundleId: row.instruction_bundle_id ? String(row.instruction_bundle_id) : null,
    blockingDecisionIds: parseJson(String(row.blocking_decision_ids_json ?? "[]"), []),
    requiredVerification: parseJson(String(row.required_verification_json), []),
    contextData: parseJson(String(row.context_data_json), {}),
    output: row.output_json ? parseJson(String(row.output_json), null) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    terminalReason: row.terminal_reason ? String(row.terminal_reason) : null
  };
}

export function mapProposal(row: Record<string, unknown>): ProposalRecord {
  return {
    id: String(row.id),
    sourceTaskId: String(row.source_task_id),
    planId: row.plan_id ? String(row.plan_id) : null,
    planRevisionId: row.plan_revision_id ? String(row.plan_revision_id) : null,
    trancheId: row.tranche_id ? String(row.tranche_id) : null,
    repoPath: String(row.repo_path),
    taskRef: String(row.task_ref),
    headCommit: String(row.head_commit),
    baseCommit: String(row.base_commit),
    changedFiles: parseJson(String(row.changed_files_json), []),
    summary: String(row.summary),
    state: row.state as ProposalRecord["state"],
    approvalStatus: row.approval_status as ProposalRecord["approvalStatus"],
    priorityOverride: Number(row.priority_override) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

export function mapReviewReport(row: Record<string, unknown>): ReviewReportRecord {
  return {
    id: String(row.id),
    proposalId: String(row.proposal_id),
    taskId: String(row.task_id),
    verdict: String(row.verdict),
    confidence: String(row.confidence),
    testsRun: parseJson(String(row.tests_run_json), []),
    assertionsChecked: parseJson(String(row.assertions_checked_json), []),
    blockingIssues: parseJson(String(row.blocking_issues_json), []),
    recommendedFollowup: parseJson(String(row.recommended_followup_json), []),
    createdAt: String(row.created_at)
  };
}

export function mapMergeBatch(row: Record<string, unknown>): MergeBatchRecord {
  return {
    id: String(row.id),
    repoPath: String(row.repo_path),
    proposalIds: parseJson(String(row.proposal_ids_json), []),
    proposalRefs: parseJson(String(row.proposal_refs_json), []),
    targetHead: String(row.target_head),
    overlapKey: String(row.overlap_key),
    state: row.state as MergeBatchRecord["state"],
    waitStartedAt: String(row.wait_started_at),
    waitUntil: String(row.wait_until),
    triggerReason: String(row.trigger_reason),
    verificationResult: parseJson(String(row.verification_result_json), {}),
    appliedCommit: row.applied_commit ? String(row.applied_commit) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

export function mapObjection(row: Record<string, unknown>): ObjectionRecord {
  return {
    id: String(row.id),
    taskId: String(row.task_id),
    agentRole: row.agent_role as ObjectionRecord["agentRole"],
    level: row.level as ObjectionRecord["level"],
    summary: String(row.summary),
    rationale: String(row.rationale),
    whyCurrentDirectionIsWrong: String(row.why_current_direction_is_wrong),
    proposedAlternative: String(row.proposed_alternative),
    affectedScope: parseJson(String(row.affected_scope_json), []),
    relatedRefs: parseJson(String(row.related_refs_json), []),
    timestamp: String(row.timestamp),
    status: row.status as ObjectionRecord["status"],
    managerDisposition: row.manager_disposition ? String(row.manager_disposition) : null,
    dispositionAt: row.disposition_at ? String(row.disposition_at) : null
  };
}

export function mapTaskEvent(row: Record<string, unknown>): TaskEventRecord {
  return {
    id: String(row.id),
    taskId: String(row.task_id),
    kind: String(row.kind),
    details: parseJson(String(row.details_json), {}),
    createdAt: String(row.created_at)
  };
}

export function mapRepoLock(row: Record<string, unknown>): RepoLockRecord {
  return {
    repoPath: String(row.repo_path),
    holderTaskId: String(row.holder_task_id),
    lockFilePath: String(row.lock_file_path),
    acquiredAt: String(row.acquired_at)
  };
}

export function mapIntake(row: Record<string, unknown>): IntakeRecord {
  return {
    id: String(row.id),
    repoPath: String(row.repo_path),
    brief: String(row.brief),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

export function mapPlan(row: Record<string, unknown>): PlanRecord {
  return {
    id: String(row.id),
    intakeId: String(row.intake_id),
    repoPath: String(row.repo_path),
    goal: String(row.goal),
    state: row.state as PlanRecord["state"],
    currentRevisionId: row.current_revision_id ? String(row.current_revision_id) : null,
    approvedRevisionId: row.approved_revision_id ? String(row.approved_revision_id) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

export function mapPlanRevision(row: Record<string, unknown>): PlanRevisionRecord {
  return {
    id: String(row.id),
    planId: String(row.plan_id),
    revisionNumber: Number(row.revision_number),
    summary: String(row.summary),
    goal: String(row.goal),
    successCriteria: parseJson(String(row.success_criteria_json), []),
    scopeBoundaries: parseJson(String(row.scope_boundaries_json), []),
    assumptions: parseJson(String(row.assumptions_json), []),
    architectureDirection: String(row.architecture_direction),
    risks: parseJson(String(row.risks_json), []),
    acceptanceChecks: parseJson(String(row.acceptance_checks_json), []),
    budgetPolicy: { ...defaultBudgetPolicy(), ...parseJson(String(row.budget_policy_json), {}) },
    executionPolicy: { ...defaultExecutionPolicy(), ...parseJson(String(row.execution_policy_json), {}) },
    createdAt: String(row.created_at),
    approvedAt: row.approved_at ? String(row.approved_at) : null
  };
}

export function mapDecisionPoint(row: Record<string, unknown>): DecisionPointRecord {
  return {
    id: String(row.id),
    planId: String(row.plan_id),
    planRevisionId: row.plan_revision_id ? String(row.plan_revision_id) : null,
    relatedTaskId: row.related_task_id ? String(row.related_task_id) : null,
    relatedTrancheId: row.related_tranche_id ? String(row.related_tranche_id) : null,
    question: String(row.question),
    rationale: String(row.rationale),
    recommendation: String(row.recommendation),
    alternatives: parseJson(String(row.alternatives_json), []),
    affectedScope: parseJson(String(row.affected_scope_json), []),
    blocking: Number(row.blocking) === 1,
    status: row.status as DecisionPointRecord["status"],
    disposition: row.disposition ? String(row.disposition) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

export function mapExecutionTranche(row: Record<string, unknown>): ExecutionTrancheRecord {
  return {
    id: String(row.id),
    planId: String(row.plan_id),
    planRevisionId: String(row.plan_revision_id),
    position: Number(row.position),
    repoPath: String(row.repo_path),
    title: String(row.title),
    goal: String(row.goal),
    instructions: String(row.instructions),
    fileScope: parseJson(String(row.file_scope_json), []),
    requiredVerification: parseJson(String(row.required_verification_json), []),
    priority: Number(row.priority),
    urgent: Number(row.urgent) === 1,
    state: row.state as ExecutionTrancheRecord["state"],
    taskId: row.task_id ? String(row.task_id) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

export function mapInstructionBundle(row: Record<string, unknown>): InstructionBundleRecord {
  return {
    id: String(row.id),
    role: row.role as InstructionBundleRecord["role"],
    repoPath: String(row.repo_path),
    taskId: row.task_id ? String(row.task_id) : null,
    planId: row.plan_id ? String(row.plan_id) : null,
    planRevisionId: row.plan_revision_id ? String(row.plan_revision_id) : null,
    sections: parseJson(String(row.sections_json), []),
    createdAt: String(row.created_at)
  };
}

export function mapAutonomyState(row: Record<string, unknown>): AutonomyStateRecord {
  return {
    mode: row.mode as AutonomyStateRecord["mode"],
    status: row.status as AutonomyStateRecord["status"],
    planId: row.plan_id ? String(row.plan_id) : null,
    planRevisionId: row.plan_revision_id ? String(row.plan_revision_id) : null,
    pausedReason: row.paused_reason ? String(row.paused_reason) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}
