import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import type {
  AutonomyStateRecord,
  CanonVersionRecord,
  DecisionPointRecord,
  ExecutionTrancheRecord,
  IntakeRecord,
  InstructionBundleRecord,
  LeaseRecord,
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
import {
  mapAutonomyState,
  mapDecisionPoint,
  mapExecutionTranche,
  mapInstructionBundle,
  mapIntake,
  mapMergeBatch,
  mapObjection,
  mapPlan,
  mapPlanRevision,
  mapProposal,
  mapRepoLock,
  mapReviewReport,
  mapTask,
  mapTaskEvent
} from "./db-mappers.js";
import { SCHEMA_SQL } from "./db-schema.js";
import { json, nowIso } from "./util.js";

export class OrchestratorDb {
  readonly db: DatabaseSync;

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.migrate();
  }

  migrate(): void {
    this.db.exec(SCHEMA_SQL);

    this.ensureColumn("tasks", "plan_id", "TEXT");
    this.ensureColumn("tasks", "plan_revision_id", "TEXT");
    this.ensureColumn("tasks", "tranche_id", "TEXT");
    this.ensureColumn("tasks", "instruction_bundle_id", "TEXT");
    this.ensureColumn("tasks", "blocking_decision_ids_json", "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn("proposals", "plan_id", "TEXT");
    this.ensureColumn("proposals", "plan_revision_id", "TEXT");
    this.ensureColumn("proposals", "tranche_id", "TEXT");
    this.ensureColumn("tasks", "session_id", "TEXT");
    this.ensureColumn("tasks", "session_mode", "TEXT NOT NULL DEFAULT 'start'");
    this.ensureColumn("tasks", "session_state", "TEXT NOT NULL DEFAULT 'idle'");
    this.ensureColumn("tasks", "resume_parent_session_id", "TEXT");
    this.ensureColumn("tasks", "last_checkpoint_at", "TEXT");
    this.ensureColumn("tasks", "last_seen_pid", "INTEGER");
    this.ensureColumn("tasks", "recovery_status", "TEXT NOT NULL DEFAULT 'none'");
    this.ensureColumn("tasks", "input_tokens", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("tasks", "cached_input_tokens", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("tasks", "output_tokens", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("tasks", "total_tokens", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("proposals", "repo_path", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("execution_tranches", "position", "INTEGER NOT NULL DEFAULT 0");

    const count = this.db.prepare("SELECT COUNT(*) AS count FROM autonomy_state").get() as { count: number };
    if (count.count === 0) {
      const now = nowIso();
      this.db
        .prepare(
          "INSERT INTO autonomy_state (id, mode, status, plan_id, plan_revision_id, paused_reason, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .run("singleton", "manual", "idle", null, null, null, now, now);
    }
  }

  private ensureColumn(tableName: string, columnName: string, definition: string): void {
    const columns = this.db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<Record<string, unknown>>;
    if (columns.some((column) => String(column.name) === columnName)) {
      return;
    }
    this.db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  }

  close(): void {
    this.db.close();
  }

  upsertCanonVersions(records: CanonVersionRecord[]): void {
    const stmt = this.db.prepare(`
      INSERT INTO canon_versions (name, hash, version, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET
        hash = excluded.hash,
        version = excluded.version,
        updated_at = excluded.updated_at
    `);
    for (const record of records) {
      stmt.run(record.name, record.hash, record.version, record.updatedAt);
    }
  }

  listCanonVersions(): CanonVersionRecord[] {
    const rows = this.db.prepare("SELECT name, hash, version, updated_at FROM canon_versions ORDER BY name").all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      name: String(row.name),
      hash: String(row.hash),
      version: String(row.version),
      updatedAt: String(row.updated_at)
    }));
  }

  insertTask(task: TaskRecord): void {
    this.db
      .prepare(`
        INSERT INTO tasks (
          id, type, state, goal, instructions, repo_path, base_commit, task_ref, head_commit, file_scope_json, priority, urgent,
          parent_task_id, proposal_id, plan_id, plan_revision_id, tranche_id, worker_pid, worktree_path, session_id, session_mode,
          session_state, resume_parent_session_id, last_checkpoint_at, last_seen_pid, recovery_status, input_tokens, cached_input_tokens,
          output_tokens, total_tokens, refresh_count, canon_versions_seen_json, objection_state, instruction_bundle_id,
          blocking_decision_ids_json, required_verification_json, context_data_json, output_json, created_at, updated_at, terminal_reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        task.id,
        task.type,
        task.state,
        task.goal,
        task.instructions,
        task.repoPath,
        task.baseCommit,
        task.taskRef,
        task.headCommit,
        json(task.fileScope),
        task.priority,
        task.urgent ? 1 : 0,
        task.parentTaskId,
        task.proposalId,
        task.planId,
        task.planRevisionId,
        task.trancheId,
        task.workerPid,
        task.worktreePath,
        task.sessionId,
        task.sessionMode,
        task.sessionState,
        task.resumeParentSessionId,
        task.lastCheckpointAt,
        task.lastSeenPid,
        task.recoveryStatus,
        task.inputTokens,
        task.cachedInputTokens,
        task.outputTokens,
        task.totalTokens,
        task.refreshCount,
        json(task.canonVersionsSeen),
        task.objectionState,
        task.instructionBundleId,
        json(task.blockingDecisionIds),
        json(task.requiredVerification),
        json(task.contextData),
        task.output ? json(task.output) : null,
        task.createdAt,
        task.updatedAt,
        task.terminalReason
      );
  }

  updateTask(task: TaskRecord): void {
    this.db
      .prepare(`
        UPDATE tasks SET
          type = ?, state = ?, goal = ?, instructions = ?, repo_path = ?, base_commit = ?, task_ref = ?, head_commit = ?, file_scope_json = ?,
          priority = ?, urgent = ?, parent_task_id = ?, proposal_id = ?, plan_id = ?, plan_revision_id = ?, tranche_id = ?, worker_pid = ?,
          worktree_path = ?, session_id = ?, session_mode = ?, session_state = ?, resume_parent_session_id = ?, last_checkpoint_at = ?,
          last_seen_pid = ?, recovery_status = ?, input_tokens = ?, cached_input_tokens = ?, output_tokens = ?, total_tokens = ?,
          refresh_count = ?, canon_versions_seen_json = ?, objection_state = ?, instruction_bundle_id = ?, blocking_decision_ids_json = ?,
          required_verification_json = ?, context_data_json = ?, output_json = ?, updated_at = ?, terminal_reason = ?
        WHERE id = ?
      `)
      .run(
        task.type,
        task.state,
        task.goal,
        task.instructions,
        task.repoPath,
        task.baseCommit,
        task.taskRef,
        task.headCommit,
        json(task.fileScope),
        task.priority,
        task.urgent ? 1 : 0,
        task.parentTaskId,
        task.proposalId,
        task.planId,
        task.planRevisionId,
        task.trancheId,
        task.workerPid,
        task.worktreePath,
        task.sessionId,
        task.sessionMode,
        task.sessionState,
        task.resumeParentSessionId,
        task.lastCheckpointAt,
        task.lastSeenPid,
        task.recoveryStatus,
        task.inputTokens,
        task.cachedInputTokens,
        task.outputTokens,
        task.totalTokens,
        task.refreshCount,
        json(task.canonVersionsSeen),
        task.objectionState,
        task.instructionBundleId,
        json(task.blockingDecisionIds),
        json(task.requiredVerification),
        json(task.contextData),
        task.output ? json(task.output) : null,
        task.updatedAt,
        task.terminalReason,
        task.id
      );
  }

  getTask(taskId: string): TaskRecord | null {
    const row = this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(taskId) as Record<string, unknown> | undefined;
    return row ? mapTask(row) : null;
  }

  listTasks(): TaskRecord[] {
    const rows = this.db.prepare("SELECT * FROM tasks ORDER BY created_at DESC").all() as Array<Record<string, unknown>>;
    return rows.map(mapTask);
  }

  listTasksByStates(states: string[]): TaskRecord[] {
    if (states.length === 0) {
      return [];
    }
    const placeholders = states.map(() => "?").join(", ");
    const rows = this.db.prepare(`SELECT * FROM tasks WHERE state IN (${placeholders}) ORDER BY priority DESC, created_at ASC`).all(...states) as Array<
      Record<string, unknown>
    >;
    return rows.map(mapTask);
  }

  insertProposal(proposal: ProposalRecord): void {
    this.db
      .prepare(`
        INSERT INTO proposals (
          id, source_task_id, plan_id, plan_revision_id, tranche_id, repo_path, task_ref, head_commit, base_commit, changed_files_json,
          summary, state, approval_status, priority_override, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        proposal.id,
        proposal.sourceTaskId,
        proposal.planId,
        proposal.planRevisionId,
        proposal.trancheId,
        proposal.repoPath,
        proposal.taskRef,
        proposal.headCommit,
        proposal.baseCommit,
        json(proposal.changedFiles),
        proposal.summary,
        proposal.state,
        proposal.approvalStatus,
        proposal.priorityOverride ? 1 : 0,
        proposal.createdAt,
        proposal.updatedAt
      );
  }

  updateProposal(proposal: ProposalRecord): void {
    this.db
      .prepare(`
        UPDATE proposals SET
          source_task_id = ?, plan_id = ?, plan_revision_id = ?, tranche_id = ?, repo_path = ?, task_ref = ?, head_commit = ?, base_commit = ?,
          changed_files_json = ?, summary = ?, state = ?, approval_status = ?, priority_override = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(
        proposal.sourceTaskId,
        proposal.planId,
        proposal.planRevisionId,
        proposal.trancheId,
        proposal.repoPath,
        proposal.taskRef,
        proposal.headCommit,
        proposal.baseCommit,
        json(proposal.changedFiles),
        proposal.summary,
        proposal.state,
        proposal.approvalStatus,
        proposal.priorityOverride ? 1 : 0,
        proposal.updatedAt,
        proposal.id
      );
  }

  getProposal(proposalId: string): ProposalRecord | null {
    const row = this.db.prepare("SELECT * FROM proposals WHERE id = ?").get(proposalId) as Record<string, unknown> | undefined;
    return row ? mapProposal(row) : null;
  }

  listProposals(): ProposalRecord[] {
    const rows = this.db.prepare("SELECT * FROM proposals ORDER BY created_at DESC").all() as Array<Record<string, unknown>>;
    return rows.map(mapProposal);
  }

  listApprovedProposals(): ProposalRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM proposals WHERE approval_status = 'approved' AND state IN ('approved', 'merge_waiting') ORDER BY created_at ASC")
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapProposal);
  }

  insertReviewReport(report: ReviewReportRecord): void {
    this.db
      .prepare(`
        INSERT INTO review_reports (
          id, proposal_id, task_id, verdict, confidence, tests_run_json, assertions_checked_json, blocking_issues_json,
          recommended_followup_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        report.id,
        report.proposalId,
        report.taskId,
        report.verdict,
        report.confidence,
        json(report.testsRun),
        json(report.assertionsChecked),
        json(report.blockingIssues),
        json(report.recommendedFollowup),
        report.createdAt
      );
  }

  listReviewReports(proposalId?: string): ReviewReportRecord[] {
    const rows = proposalId
      ? (this.db.prepare("SELECT * FROM review_reports WHERE proposal_id = ? ORDER BY created_at DESC").all(proposalId) as Array<Record<string, unknown>>)
      : (this.db.prepare("SELECT * FROM review_reports ORDER BY created_at DESC").all() as Array<Record<string, unknown>>);
    return rows.map(mapReviewReport);
  }

  insertMergeBatch(batch: MergeBatchRecord): void {
    this.db
      .prepare(`
        INSERT INTO merge_batches (
          id, repo_path, proposal_ids_json, proposal_refs_json, target_head, overlap_key, state, wait_started_at, wait_until,
          trigger_reason, verification_result_json, applied_commit, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        batch.id,
        batch.repoPath,
        json(batch.proposalIds),
        json(batch.proposalRefs),
        batch.targetHead,
        batch.overlapKey,
        batch.state,
        batch.waitStartedAt,
        batch.waitUntil,
        batch.triggerReason,
        json(batch.verificationResult),
        batch.appliedCommit,
        batch.createdAt,
        batch.updatedAt
      );
  }

  updateMergeBatch(batch: MergeBatchRecord): void {
    this.db
      .prepare(`
        UPDATE merge_batches SET
          repo_path = ?, proposal_ids_json = ?, proposal_refs_json = ?, target_head = ?, overlap_key = ?, state = ?,
          wait_started_at = ?, wait_until = ?, trigger_reason = ?, verification_result_json = ?, applied_commit = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(
        batch.repoPath,
        json(batch.proposalIds),
        json(batch.proposalRefs),
        batch.targetHead,
        batch.overlapKey,
        batch.state,
        batch.waitStartedAt,
        batch.waitUntil,
        batch.triggerReason,
        json(batch.verificationResult),
        batch.appliedCommit,
        batch.updatedAt,
        batch.id
      );
  }

  listMergeBatches(): MergeBatchRecord[] {
    const rows = this.db.prepare("SELECT * FROM merge_batches ORDER BY created_at DESC").all() as Array<Record<string, unknown>>;
    return rows.map(mapMergeBatch);
  }

  getMergeBatch(batchId: string): MergeBatchRecord | null {
    const row = this.db.prepare("SELECT * FROM merge_batches WHERE id = ?").get(batchId) as Record<string, unknown> | undefined;
    return row ? mapMergeBatch(row) : null;
  }

  insertObjection(objection: ObjectionRecord): void {
    this.db
      .prepare(`
        INSERT INTO objections (
          id, task_id, agent_role, level, summary, rationale, why_current_direction_is_wrong, proposed_alternative, affected_scope_json,
          related_refs_json, timestamp, status, manager_disposition, disposition_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        objection.id,
        objection.taskId,
        objection.agentRole,
        objection.level,
        objection.summary,
        objection.rationale,
        objection.whyCurrentDirectionIsWrong,
        objection.proposedAlternative,
        json(objection.affectedScope),
        json(objection.relatedRefs),
        objection.timestamp,
        objection.status,
        objection.managerDisposition,
        objection.dispositionAt
      );
  }

  updateObjection(objection: ObjectionRecord): void {
    this.db
      .prepare(`
        UPDATE objections SET
          task_id = ?, agent_role = ?, level = ?, summary = ?, rationale = ?, why_current_direction_is_wrong = ?, proposed_alternative = ?,
          affected_scope_json = ?, related_refs_json = ?, timestamp = ?, status = ?, manager_disposition = ?, disposition_at = ?
        WHERE id = ?
      `)
      .run(
        objection.taskId,
        objection.agentRole,
        objection.level,
        objection.summary,
        objection.rationale,
        objection.whyCurrentDirectionIsWrong,
        objection.proposedAlternative,
        json(objection.affectedScope),
        json(objection.relatedRefs),
        objection.timestamp,
        objection.status,
        objection.managerDisposition,
        objection.dispositionAt,
        objection.id
      );
  }

  getObjection(objectionId: string): ObjectionRecord | null {
    const row = this.db.prepare("SELECT * FROM objections WHERE id = ?").get(objectionId) as Record<string, unknown> | undefined;
    return row ? mapObjection(row) : null;
  }

  listObjections(): ObjectionRecord[] {
    const rows = this.db.prepare("SELECT * FROM objections ORDER BY timestamp DESC").all() as Array<Record<string, unknown>>;
    return rows.map(mapObjection);
  }

  insertTaskEvent(event: TaskEventRecord): void {
    this.db.prepare("INSERT INTO task_events (id, task_id, kind, details_json, created_at) VALUES (?, ?, ?, ?, ?)").run(
      event.id,
      event.taskId,
      event.kind,
      json(event.details),
      event.createdAt
    );
  }

  listTaskEvents(taskId?: string): TaskEventRecord[] {
    const rows = taskId
      ? (this.db.prepare("SELECT * FROM task_events WHERE task_id = ? ORDER BY created_at ASC").all(taskId) as Array<Record<string, unknown>>)
      : (this.db.prepare("SELECT * FROM task_events ORDER BY created_at ASC").all() as Array<Record<string, unknown>>);
    return rows.map(mapTaskEvent);
  }

  upsertLease(lease: LeaseRecord): void {
    this.db
      .prepare(`
        INSERT INTO leases (scope_key, mode, holder_id, expires_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(scope_key) DO UPDATE SET
          mode = excluded.mode,
          holder_id = excluded.holder_id,
          expires_at = excluded.expires_at
      `)
      .run(lease.scopeKey, lease.mode, lease.holderId, lease.expiresAt);
  }

  releaseLease(scopeKey: string): void {
    this.db.prepare("DELETE FROM leases WHERE scope_key = ?").run(scopeKey);
  }

  listLeases(): LeaseRecord[] {
    const rows = this.db.prepare("SELECT * FROM leases ORDER BY scope_key ASC").all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      scopeKey: String(row.scope_key),
      mode: String(row.mode),
      holderId: String(row.holder_id),
      expiresAt: String(row.expires_at)
    }));
  }

  upsertRepoLock(lock: RepoLockRecord): void {
    this.db
      .prepare(`
        INSERT INTO repo_locks (repo_path, holder_task_id, lock_file_path, acquired_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(repo_path) DO UPDATE SET
          holder_task_id = excluded.holder_task_id,
          lock_file_path = excluded.lock_file_path,
          acquired_at = excluded.acquired_at
      `)
      .run(lock.repoPath, lock.holderTaskId, lock.lockFilePath, lock.acquiredAt);
  }

  getRepoLock(repoPath: string): RepoLockRecord | null {
    const row = this.db.prepare("SELECT * FROM repo_locks WHERE repo_path = ?").get(repoPath) as Record<string, unknown> | undefined;
    return row ? mapRepoLock(row) : null;
  }

  listRepoLocks(): RepoLockRecord[] {
    const rows = this.db.prepare("SELECT * FROM repo_locks ORDER BY repo_path ASC").all() as Array<Record<string, unknown>>;
    return rows.map(mapRepoLock);
  }

  releaseRepoLock(repoPath: string): void {
    this.db.prepare("DELETE FROM repo_locks WHERE repo_path = ?").run(repoPath);
  }

  insertIntake(intake: IntakeRecord): void {
    this.db.prepare("INSERT INTO intakes (id, repo_path, brief, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(
      intake.id,
      intake.repoPath,
      intake.brief,
      intake.createdAt,
      intake.updatedAt
    );
  }

  getIntake(intakeId: string): IntakeRecord | null {
    const row = this.db.prepare("SELECT * FROM intakes WHERE id = ?").get(intakeId) as Record<string, unknown> | undefined;
    return row ? mapIntake(row) : null;
  }

  listIntakes(): IntakeRecord[] {
    const rows = this.db.prepare("SELECT * FROM intakes ORDER BY created_at DESC").all() as Array<Record<string, unknown>>;
    return rows.map(mapIntake);
  }

  insertPlan(plan: PlanRecord): void {
    this.db
      .prepare(
        "INSERT INTO plans (id, intake_id, repo_path, goal, state, current_revision_id, approved_revision_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .run(plan.id, plan.intakeId, plan.repoPath, plan.goal, plan.state, plan.currentRevisionId, plan.approvedRevisionId, plan.createdAt, plan.updatedAt);
  }

  updatePlan(plan: PlanRecord): void {
    this.db
      .prepare(
        "UPDATE plans SET intake_id = ?, repo_path = ?, goal = ?, state = ?, current_revision_id = ?, approved_revision_id = ?, updated_at = ? WHERE id = ?"
      )
      .run(plan.intakeId, plan.repoPath, plan.goal, plan.state, plan.currentRevisionId, plan.approvedRevisionId, plan.updatedAt, plan.id);
  }

  getPlan(planId: string): PlanRecord | null {
    const row = this.db.prepare("SELECT * FROM plans WHERE id = ?").get(planId) as Record<string, unknown> | undefined;
    return row ? mapPlan(row) : null;
  }

  listPlans(): PlanRecord[] {
    const rows = this.db.prepare("SELECT * FROM plans ORDER BY created_at DESC").all() as Array<Record<string, unknown>>;
    return rows.map(mapPlan);
  }

  insertPlanRevision(revision: PlanRevisionRecord): void {
    this.db
      .prepare(`
        INSERT INTO plan_revisions (
          id, plan_id, revision_number, summary, goal, success_criteria_json, scope_boundaries_json, assumptions_json, architecture_direction,
          risks_json, acceptance_checks_json, budget_policy_json, execution_policy_json, created_at, approved_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        revision.id,
        revision.planId,
        revision.revisionNumber,
        revision.summary,
        revision.goal,
        json(revision.successCriteria),
        json(revision.scopeBoundaries),
        json(revision.assumptions),
        revision.architectureDirection,
        json(revision.risks),
        json(revision.acceptanceChecks),
        json(revision.budgetPolicy),
        json(revision.executionPolicy),
        revision.createdAt,
        revision.approvedAt
      );
  }

  updatePlanRevision(revision: PlanRevisionRecord): void {
    this.db
      .prepare(`
        UPDATE plan_revisions SET
          plan_id = ?, revision_number = ?, summary = ?, goal = ?, success_criteria_json = ?, scope_boundaries_json = ?, assumptions_json = ?,
          architecture_direction = ?, risks_json = ?, acceptance_checks_json = ?, budget_policy_json = ?, execution_policy_json = ?, created_at = ?, approved_at = ?
        WHERE id = ?
      `)
      .run(
        revision.planId,
        revision.revisionNumber,
        revision.summary,
        revision.goal,
        json(revision.successCriteria),
        json(revision.scopeBoundaries),
        json(revision.assumptions),
        revision.architectureDirection,
        json(revision.risks),
        json(revision.acceptanceChecks),
        json(revision.budgetPolicy),
        json(revision.executionPolicy),
        revision.createdAt,
        revision.approvedAt,
        revision.id
      );
  }

  getPlanRevision(planRevisionId: string): PlanRevisionRecord | null {
    const row = this.db.prepare("SELECT * FROM plan_revisions WHERE id = ?").get(planRevisionId) as Record<string, unknown> | undefined;
    return row ? mapPlanRevision(row) : null;
  }

  listPlanRevisions(planId: string): PlanRevisionRecord[] {
    const rows = this.db.prepare("SELECT * FROM plan_revisions WHERE plan_id = ? ORDER BY revision_number DESC").all(planId) as Array<Record<string, unknown>>;
    return rows.map(mapPlanRevision);
  }

  insertDecisionPoint(decision: DecisionPointRecord): void {
    this.db
      .prepare(`
        INSERT INTO decision_points (
          id, plan_id, plan_revision_id, related_task_id, related_tranche_id, question, rationale, recommendation, alternatives_json,
          affected_scope_json, blocking, status, disposition, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        decision.id,
        decision.planId,
        decision.planRevisionId,
        decision.relatedTaskId,
        decision.relatedTrancheId,
        decision.question,
        decision.rationale,
        decision.recommendation,
        json(decision.alternatives),
        json(decision.affectedScope),
        decision.blocking ? 1 : 0,
        decision.status,
        decision.disposition,
        decision.createdAt,
        decision.updatedAt
      );
  }

  updateDecisionPoint(decision: DecisionPointRecord): void {
    this.db
      .prepare(`
        UPDATE decision_points SET
          plan_id = ?, plan_revision_id = ?, related_task_id = ?, related_tranche_id = ?, question = ?, rationale = ?, recommendation = ?,
          alternatives_json = ?, affected_scope_json = ?, blocking = ?, status = ?, disposition = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(
        decision.planId,
        decision.planRevisionId,
        decision.relatedTaskId,
        decision.relatedTrancheId,
        decision.question,
        decision.rationale,
        decision.recommendation,
        json(decision.alternatives),
        json(decision.affectedScope),
        decision.blocking ? 1 : 0,
        decision.status,
        decision.disposition,
        decision.updatedAt,
        decision.id
      );
  }

  getDecisionPoint(decisionPointId: string): DecisionPointRecord | null {
    const row = this.db.prepare("SELECT * FROM decision_points WHERE id = ?").get(decisionPointId) as Record<string, unknown> | undefined;
    return row ? mapDecisionPoint(row) : null;
  }

  listDecisionPoints(planId?: string): DecisionPointRecord[] {
    const rows = planId
      ? (this.db.prepare("SELECT * FROM decision_points WHERE plan_id = ? ORDER BY created_at DESC").all(planId) as Array<Record<string, unknown>>)
      : (this.db.prepare("SELECT * FROM decision_points ORDER BY created_at DESC").all() as Array<Record<string, unknown>>);
    return rows.map(mapDecisionPoint);
  }

  insertExecutionTranche(tranche: ExecutionTrancheRecord): void {
    this.db
      .prepare(`
        INSERT INTO execution_tranches (
          id, plan_id, plan_revision_id, position, repo_path, title, goal, instructions, file_scope_json, required_verification_json,
          priority, urgent, state, task_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        tranche.id,
        tranche.planId,
        tranche.planRevisionId,
        tranche.position,
        tranche.repoPath,
        tranche.title,
        tranche.goal,
        tranche.instructions,
        json(tranche.fileScope),
        json(tranche.requiredVerification),
        tranche.priority,
        tranche.urgent ? 1 : 0,
        tranche.state,
        tranche.taskId,
        tranche.createdAt,
        tranche.updatedAt
      );
  }

  updateExecutionTranche(tranche: ExecutionTrancheRecord): void {
    this.db
      .prepare(`
        UPDATE execution_tranches SET
          plan_id = ?, plan_revision_id = ?, position = ?, repo_path = ?, title = ?, goal = ?, instructions = ?, file_scope_json = ?,
          required_verification_json = ?, priority = ?, urgent = ?, state = ?, task_id = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(
        tranche.planId,
        tranche.planRevisionId,
        tranche.position,
        tranche.repoPath,
        tranche.title,
        tranche.goal,
        tranche.instructions,
        json(tranche.fileScope),
        json(tranche.requiredVerification),
        tranche.priority,
        tranche.urgent ? 1 : 0,
        tranche.state,
        tranche.taskId,
        tranche.updatedAt,
        tranche.id
      );
  }

  getExecutionTranche(trancheId: string): ExecutionTrancheRecord | null {
    const row = this.db.prepare("SELECT * FROM execution_tranches WHERE id = ?").get(trancheId) as Record<string, unknown> | undefined;
    return row ? mapExecutionTranche(row) : null;
  }

  listExecutionTranches(planId?: string, planRevisionId?: string): ExecutionTrancheRecord[] {
    if (planRevisionId) {
      const rows = this.db.prepare("SELECT * FROM execution_tranches WHERE plan_revision_id = ? ORDER BY position ASC, created_at ASC").all(planRevisionId) as Array<
        Record<string, unknown>
      >;
      return rows.map(mapExecutionTranche);
    }
    if (planId) {
      const rows = this.db.prepare("SELECT * FROM execution_tranches WHERE plan_id = ? ORDER BY position ASC, created_at ASC").all(planId) as Array<Record<string, unknown>>;
      return rows.map(mapExecutionTranche);
    }
    const rows = this.db.prepare("SELECT * FROM execution_tranches ORDER BY position ASC, created_at ASC").all() as Array<Record<string, unknown>>;
    return rows.map(mapExecutionTranche);
  }

  insertInstructionBundle(bundle: InstructionBundleRecord): void {
    this.db
      .prepare("INSERT INTO instruction_bundles (id, role, repo_path, task_id, plan_id, plan_revision_id, sections_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(bundle.id, bundle.role, bundle.repoPath, bundle.taskId, bundle.planId, bundle.planRevisionId, json(bundle.sections), bundle.createdAt);
  }

  getInstructionBundle(bundleId: string): InstructionBundleRecord | null {
    const row = this.db.prepare("SELECT * FROM instruction_bundles WHERE id = ?").get(bundleId) as Record<string, unknown> | undefined;
    return row ? mapInstructionBundle(row) : null;
  }

  listInstructionBundles(taskId?: string, planId?: string): InstructionBundleRecord[] {
    if (taskId) {
      const rows = this.db.prepare("SELECT * FROM instruction_bundles WHERE task_id = ? ORDER BY created_at DESC").all(taskId) as Array<Record<string, unknown>>;
      return rows.map(mapInstructionBundle);
    }
    if (planId) {
      const rows = this.db.prepare("SELECT * FROM instruction_bundles WHERE plan_id = ? ORDER BY created_at DESC").all(planId) as Array<Record<string, unknown>>;
      return rows.map(mapInstructionBundle);
    }
    const rows = this.db.prepare("SELECT * FROM instruction_bundles ORDER BY created_at DESC").all() as Array<Record<string, unknown>>;
    return rows.map(mapInstructionBundle);
  }

  getAutonomyState(): AutonomyStateRecord {
    const row = this.db.prepare("SELECT * FROM autonomy_state WHERE id = 'singleton'").get() as Record<string, unknown>;
    return mapAutonomyState(row);
  }

  upsertAutonomyState(state: AutonomyStateRecord): void {
    this.db
      .prepare(`
        INSERT INTO autonomy_state (id, mode, status, plan_id, plan_revision_id, paused_reason, created_at, updated_at)
        VALUES ('singleton', ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          mode = excluded.mode,
          status = excluded.status,
          plan_id = excluded.plan_id,
          plan_revision_id = excluded.plan_revision_id,
          paused_reason = excluded.paused_reason,
          updated_at = excluded.updated_at
      `)
      .run(state.mode, state.status, state.planId, state.planRevisionId, state.pausedReason, state.createdAt, state.updatedAt);
  }
}
