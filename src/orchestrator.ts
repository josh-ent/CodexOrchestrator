import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CanonService } from "./canon.js";
import { loadConfig, type OrchestratorConfig } from "./config.js";
import { OrchestratorDb } from "./db.js";
import {
  changedFilesBetween,
  commitAll,
  createWorktree,
  ensureCleanWorktree,
  ensureGitRepo,
  fastForwardCurrentBranch,
  getCurrentBranch,
  getHeadCommit,
  isAncestor,
  mergeRefs,
  removeWorktree,
  runCommand
} from "./git.js";
import { chooseNextTask, getSchedulerStatus } from "./scheduler.js";
import type {
  CanonIndex,
  CreateTaskInput,
  MergeBatchRecord,
  ObjectionRecord,
  ProposalRecord,
  RepoLockRecord,
  ResolveObjectionInput,
  ReviewReportRecord,
  ReviewWorkerResult,
  SchedulerStatus,
  SessionHostStatus,
  SessionMode,
  SessionWorkerEvent,
  TaskEventRecord,
  TaskRecord,
  WorkerResult
} from "./types.js";
import { createId, hashText, nowIso, overlapScore, unique } from "./util.js";

interface RunningProcess {
  child: ChildProcess;
}

interface RuntimePaths {
  promptPath: string;
  statusPath: string;
  eventPath: string;
  logPath: string;
  lastMessagePath: string;
}

const ACTIVE_TASK_STATES = ["queued", "waiting", "running"] as const;

export class Orchestrator {
  readonly config: OrchestratorConfig;
  readonly db: OrchestratorDb;
  readonly canon: CanonService;
  readonly repoRoot: string;
  private readonly running = new Map<string, RunningProcess>();
  private ticker: NodeJS.Timeout | null = null;

  constructor(repoRoot: string) {
    this.repoRoot = repoRoot;
    this.config = loadConfig(repoRoot);
    fs.mkdirSync(this.config.dataDir, { recursive: true });
    fs.mkdirSync(this.config.worktreeRoot, { recursive: true });
    fs.mkdirSync(this.config.logsRoot, { recursive: true });
    fs.mkdirSync(this.config.runtimeRoot, { recursive: true });
    fs.mkdirSync(this.config.lockRoot, { recursive: true });
    this.db = new OrchestratorDb(this.config.dbPath);
    this.canon = new CanonService(repoRoot, this.config.canonIndexPath);
  }

  async initialize(): Promise<void> {
    const index = this.syncCanon();
    this.db.upsertCanonVersions(Object.values(index.docs));
    await this.recover();
  }

  startScheduler(): void {
    if (this.ticker) {
      return;
    }
    this.ticker = setInterval(() => {
      void this.tick().catch((error) => {
        console.error("scheduler tick failed", error);
      });
    }, 2000);
    void this.tick();
  }

  stopScheduler(): void {
    if (this.ticker) {
      clearInterval(this.ticker);
      this.ticker = null;
    }
  }

  async shutdown(): Promise<void> {
    this.stopScheduler();
    for (const running of this.running.values()) {
      running.child.kill("SIGTERM");
    }
    this.running.clear();
    this.db.close();
  }

  async recover(): Promise<void> {
    this.recoverRepoLocks();
    for (const task of this.db.listTasksByStates([...ACTIVE_TASK_STATES])) {
      if (task.state !== "running") {
        continue;
      }
      const status = this.readSessionStatus(task.id);
      if (status && this.isProcessAlive(status.hostPid)) {
        task.workerPid = status.hostPid;
        task.lastSeenPid = status.hostPid;
        task.sessionId = status.sessionId ?? task.sessionId;
        task.sessionState = status.state;
        task.recoveryStatus = "reattached";
        task.updatedAt = nowIso();
        this.db.updateTask(task);
        this.recordTaskEvent(task.id, "session_reconnected", { hostPid: status.hostPid, sessionId: status.sessionId });
        continue;
      }

      if (task.type === "implement" || task.type === "review") {
        if (task.sessionId) {
          task.state = "queued";
          task.sessionMode = "resume";
          task.sessionState = "idle";
          task.recoveryStatus = "resumed";
          task.updatedAt = nowIso();
          this.db.updateTask(task);
          this.recordTaskEvent(task.id, "session_resumed", { scheduled: true, sessionId: task.sessionId });
          continue;
        }
        if (task.worktreePath && fs.existsSync(task.worktreePath)) {
          task.state = "queued";
          task.sessionMode = "bootstrap";
          task.sessionState = "idle";
          task.recoveryStatus = "bootstrapped";
          task.resumeParentSessionId = task.sessionId;
          task.updatedAt = nowIso();
          this.db.updateTask(task);
          this.recordTaskEvent(task.id, "session_forked", { scheduled: true, fromSessionId: task.resumeParentSessionId });
          continue;
        }
      }

      task.state = "stale";
      task.sessionState = "failed";
      task.recoveryStatus = "stale";
      task.terminalReason = "Task could not be recovered after daemon restart";
      task.updatedAt = nowIso();
      this.db.updateTask(task);
      this.recordTaskEvent(task.id, "recovered_stale", { reason: task.terminalReason });
    }
  }

  async createTask(input: CreateTaskInput): Promise<TaskRecord> {
    const normalizedRepoPath = this.normalizeRepoPath(input.repoPath);
    const canonIndex = this.syncCanon();
    const proposal = input.proposalId ? this.requireProposal(input.proposalId) : null;
    const repoPath = input.type === "review" && proposal ? proposal.repoPath : normalizedRepoPath;
    this.ensureRepoAllowed(repoPath);
    await ensureGitRepo(repoPath);
    const id = createId("task");
    const baseCommit = await getHeadCommit(repoPath);
    const task: TaskRecord = {
      id,
      type: input.type,
      state: "queued",
      goal: input.goal,
      instructions: input.instructions ?? "",
      repoPath,
      baseCommit,
      taskRef: null,
      headCommit: null,
      fileScope: input.fileScope ?? [],
      priority: input.priority ?? 0,
      urgent: input.urgent ?? false,
      parentTaskId: input.parentTaskId ?? null,
      proposalId: input.proposalId ?? null,
      workerPid: null,
      worktreePath: null,
      sessionId: null,
      sessionMode: "start",
      sessionState: "idle",
      resumeParentSessionId: null,
      lastCheckpointAt: null,
      lastSeenPid: null,
      recoveryStatus: "none",
      refreshCount: 0,
      canonVersionsSeen: this.versionMap(canonIndex),
      objectionState: "none",
      requiredVerification: input.requiredVerification ?? [],
      contextData: input.contextData ?? {},
      output: null,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      terminalReason: null
    };
    this.db.insertTask(task);
    this.recordTaskEvent(task.id, "queued", { type: task.type, priority: task.priority, urgent: task.urgent });
    return task;
  }

  listTasks(): TaskRecord[] {
    return this.db.listTasks();
  }

  getTask(taskId: string): TaskRecord | null {
    return this.db.getTask(taskId);
  }

  listProposals(): ProposalRecord[] {
    return this.db.listProposals();
  }

  getProposal(proposalId: string): ProposalRecord | null {
    return this.db.getProposal(proposalId);
  }

  listObjections(): ObjectionRecord[] {
    return this.db.listObjections();
  }

  getObjection(objectionId: string): ObjectionRecord | null {
    return this.db.getObjection(objectionId);
  }

  listMergeBatches(): MergeBatchRecord[] {
    return this.db.listMergeBatches();
  }

  getMergeBatch(batchId: string): MergeBatchRecord | null {
    return this.db.getMergeBatch(batchId);
  }

  getCanonIndex(): CanonIndex {
    return this.canon.readIndex();
  }

  getTaskEvents(taskId?: string): TaskEventRecord[] {
    return this.db.listTaskEvents(taskId);
  }

  getSchedulerStatus(): SchedulerStatus {
    return getSchedulerStatus(this.db.listTasks(), this.config.normalCapacity, this.config.urgentCapacity);
  }

  listLeases() {
    return this.db.listLeases();
  }

  listRepoLocks(): RepoLockRecord[] {
    return this.db.listRepoLocks();
  }

  getSessionState(taskId: string): Record<string, unknown> {
    const task = this.requireTask(taskId);
    return {
      taskId,
      sessionId: task.sessionId,
      sessionMode: task.sessionMode,
      sessionState: task.sessionState,
      resumeParentSessionId: task.resumeParentSessionId,
      lastCheckpointAt: task.lastCheckpointAt,
      lastSeenPid: task.lastSeenPid,
      recoveryStatus: task.recoveryStatus,
      runtimeStatus: this.readSessionStatus(taskId)
    };
  }

  getRecoveryStatus(): Record<string, unknown> {
    const tasks = this.db.listTasks().filter((task) => task.recoveryStatus !== "none");
    return {
      activeRecoveries: tasks.map((task) => ({
        id: task.id,
        state: task.state,
        recoveryStatus: task.recoveryStatus,
        sessionMode: task.sessionMode,
        sessionId: task.sessionId
      }))
    };
  }

  async cancelTask(taskId: string): Promise<TaskRecord> {
    const task = this.requireTask(taskId);
    if (["succeeded", "failed", "cancelled", "stale"].includes(task.state)) {
      return task;
    }
    task.state = "cancelled";
    task.sessionState = "failed";
    task.updatedAt = nowIso();
    task.terminalReason = "Cancelled by manager";
    this.db.updateTask(task);
    this.recordTaskEvent(task.id, "cancelled", {});
    this.stopRunningProcess(task.id);
    this.releaseTaskLeases(task);
    return task;
  }

  async approveProposal(proposalId: string, priorityOverride = false): Promise<ProposalRecord> {
    const proposal = this.requireProposal(proposalId);
    if (proposal.approvalStatus !== "pending") {
      throw new Error(`Proposal ${proposalId} is not pending approval`);
    }
    proposal.approvalStatus = "approved";
    proposal.priorityOverride = priorityOverride;
    proposal.state = "approved";
    proposal.updatedAt = nowIso();
    this.db.updateProposal(proposal);
    this.refreshMergeBatchesForProposal(proposal);
    return proposal;
  }

  async resolveObjection(objectionId: string, input: ResolveObjectionInput): Promise<ObjectionRecord> {
    const objection = this.requireObjection(objectionId);
    if (objection.status !== "open") {
      throw new Error(`Objection ${objectionId} is already closed`);
    }
    objection.status = "resolved";
    objection.managerDisposition = input.managerDisposition;
    objection.dispositionAt = nowIso();
    this.db.updateObjection(objection);
    this.recordTaskEvent(objection.taskId, "objection_resolved", { objectionId, managerDisposition: input.managerDisposition });

    if (input.reopenTask) {
      const task = this.requireTask(objection.taskId);
      task.state = "queued";
      task.sessionMode = task.sessionId ? "resume" : "bootstrap";
      task.sessionState = "idle";
      task.objectionState = "none";
      task.updatedAt = nowIso();
      this.db.updateTask(task);
      this.recordTaskEvent(task.id, "requeued_after_objection", { objectionId, sessionMode: task.sessionMode });
    }

    return objection;
  }

  async forceMergeNow(batchId: string): Promise<MergeBatchRecord> {
    const batch = this.requireMergeBatch(batchId);
    if (!["waiting", "ready"].includes(batch.state)) {
      throw new Error(`Merge batch ${batchId} cannot be forced from state ${batch.state}`);
    }
    batch.waitUntil = nowIso();
    batch.updatedAt = nowIso();
    batch.triggerReason = "manager_force";
    this.db.updateMergeBatch(batch);
    return batch;
  }

  async resumeTask(taskId: string): Promise<TaskRecord> {
    const task = this.requireTask(taskId);
    if (!task.sessionId) {
      throw new Error(`Task ${taskId} has no session to resume`);
    }
    if (!["waiting", "stale", "failed"].includes(task.state)) {
      throw new Error(`Task ${taskId} cannot be resumed from state ${task.state}`);
    }
    task.state = "queued";
    task.sessionMode = "resume";
    task.sessionState = "idle";
    task.recoveryStatus = "resumed";
    task.updatedAt = nowIso();
    this.db.updateTask(task);
    return task;
  }

  async forkTask(taskId: string): Promise<TaskRecord> {
    const task = this.requireTask(taskId);
    if (!["waiting", "stale", "failed"].includes(task.state)) {
      throw new Error(`Task ${taskId} cannot be bootstrapped from state ${task.state}`);
    }
    task.state = "queued";
    task.sessionMode = "bootstrap";
    task.sessionState = "idle";
    task.resumeParentSessionId = task.sessionId;
    task.recoveryStatus = "bootstrapped";
    task.updatedAt = nowIso();
    this.db.updateTask(task);
    return task;
  }

  async cleanupWorktrees(): Promise<void> {
    const terminal = this.db.listTasks().filter((task) => ["succeeded", "failed", "cancelled", "stale"].includes(task.state) && task.worktreePath);
    for (const task of terminal) {
      if (!task.worktreePath) {
        continue;
      }
      try {
        await removeWorktree(task.repoPath, task.worktreePath);
        this.recordTaskEvent(task.id, "worktree_removed", { path: task.worktreePath });
      } catch (error) {
        this.recordTaskEvent(task.id, "worktree_remove_failed", { error: String(error) });
      }
    }
  }

  async tick(): Promise<void> {
    const canonIndex = this.syncCanon();
    this.db.upsertCanonVersions(Object.values(canonIndex.docs));
    await this.pollActiveTasks();
    this.flagOverdueObjections();
    await this.maybeQueueReadyMergeTasks();
    const decision = chooseNextTask(this.db.listTasks(), this.config.normalCapacity, this.config.urgentCapacity);
    if (decision.task) {
      await this.dispatchTask(decision.task);
    }
  }

  private async pollActiveTasks(): Promise<void> {
    for (const task of this.db.listTasksByStates(["running", "waiting"])) {
      this.processRuntimeEvents(task);
      const latest = this.requireTask(task.id);
      if (latest.state !== "running") {
        continue;
      }
      const status = this.readSessionStatus(task.id);
      if (!status) {
        continue;
      }
      latest.sessionId = status.sessionId ?? latest.sessionId;
      latest.sessionState = status.state;
      latest.lastSeenPid = status.hostPid;
      latest.workerPid = status.hostPid;
      latest.updatedAt = nowIso();
      this.db.updateTask(latest);

      if (status.state === "completed" || status.state === "failed") {
        await this.finishTask(latest, status);
      }
    }
  }

  private async dispatchTask(task: TaskRecord): Promise<void> {
    if (this.running.has(task.id) || task.state !== "queued") {
      return;
    }
    if (task.type === "review" && task.proposalId) {
      const proposal = this.requireProposal(task.proposalId);
      task.repoPath = proposal.repoPath;
    }

    task.state = "running";
    task.sessionState = "starting";
    task.updatedAt = nowIso();
    this.db.updateTask(task);
    this.recordTaskEvent(task.id, "started", { urgent: task.urgent, sessionMode: task.sessionMode });

    await this.acquireTaskLeases(task);
    const worktreePath = await this.prepareWorktree(task);
    task.worktreePath = worktreePath;
    this.db.updateTask(task);

    const runtime = this.runtimePaths(task.id);
    const prompt = this.buildPrompt(task, runtime.eventPath);
    fs.mkdirSync(path.dirname(runtime.promptPath), { recursive: true });
    fs.writeFileSync(runtime.promptPath, prompt);
    if (task.sessionMode !== "resume") {
      fs.writeFileSync(runtime.eventPath, "");
      task.contextData = { ...task.contextData, sessionEventCursor: 0 };
    }

    const child = spawn(
      process.execPath,
      [
        ...this.sessionHostLaunchArgs(),
        "--mode",
        task.sessionMode,
        "--task-id",
        task.id,
        "--worktree-path",
        worktreePath,
        "--prompt-path",
        runtime.promptPath,
        "--status-path",
        runtime.statusPath,
        "--event-path",
        runtime.eventPath,
        "--log-path",
        runtime.logPath,
        "--last-message-path",
        runtime.lastMessagePath,
        "--worker-command",
        this.config.workerCommand,
        "--worker-args-json",
        JSON.stringify(this.config.workerArgs),
        "--session-id",
        task.sessionId ?? ""
      ],
      { cwd: worktreePath, stdio: ["ignore", "ignore", "pipe"] }
    );

    child.stderr.on("data", (chunk) => {
      fs.appendFileSync(runtime.logPath, String(chunk));
    });
    child.on("close", () => {
      this.running.delete(task.id);
    });

    task.workerPid = child.pid ?? null;
    task.lastSeenPid = child.pid ?? null;
    task.updatedAt = nowIso();
    this.db.updateTask(task);
    this.running.set(task.id, { child });
  }

  private async finishTask(task: TaskRecord, status: SessionHostStatus): Promise<void> {
    const current = this.requireTask(task.id);
    if (current.state !== "running") {
      return;
    }
    current.output = this.readWorkerResult(current, status.lastMessagePath);
    current.sessionId = status.sessionId ?? current.sessionId;
    current.sessionState = status.state;

    if (current.output?.refreshes?.length) {
      current.refreshCount += current.output.refreshes.length;
      for (const refresh of current.output.refreshes) {
        this.recordTaskEvent(current.id, "self_refresh", refresh as unknown as Record<string, unknown>);
      }
    }

    if (current.output?.concerns?.length) {
      this.recordTaskEvent(current.id, "concerns", { concerns: current.output.concerns });
    }
    if (current.output?.doc_change_suggestions?.length) {
      this.recordTaskEvent(current.id, "doc_change_suggestions", { suggestions: current.output.doc_change_suggestions });
    }

    if (current.output?.formal_objection && current.objectionState !== "formal_objection") {
      this.raiseFormalObjection(current, current.output.formal_objection, "worker_final_output");
      return;
    }

    try {
      if (status.exitCode !== 0) {
        throw new Error(status.error ?? `worker exited with ${status.exitCode}`);
      }
      await this.finalizeTaskArtifacts(current);
      current.state = "succeeded";
      current.sessionState = "completed";
      current.updatedAt = nowIso();
      current.terminalReason = null;
      this.db.updateTask(current);
      this.recordTaskEvent(current.id, "completed", { logPath: status.logPath, sessionId: current.sessionId });
    } catch (error) {
      current.state = "failed";
      current.sessionState = "failed";
      current.updatedAt = nowIso();
      current.terminalReason = String(error);
      this.db.updateTask(current);
      this.recordTaskEvent(current.id, "failed", { error: String(error), logPath: status.logPath });
    } finally {
      this.releaseTaskLeases(current);
    }
  }

  private async finalizeTaskArtifacts(task: TaskRecord): Promise<void> {
    if (!task.worktreePath) {
      throw new Error("Task missing worktree");
    }

    if (task.type === "implement") {
      await commitAll(task.worktreePath, `task(${task.id}): ${task.goal}`);
      task.taskRef = await getCurrentBranch(task.worktreePath);
      task.headCommit = await getHeadCommit(task.worktreePath);
      task.updatedAt = nowIso();
      this.db.updateTask(task);
      const changedFiles = await changedFilesBetween(task.worktreePath, task.baseCommit, task.headCommit);
      const proposal: ProposalRecord = {
        id: createId("proposal"),
        sourceTaskId: task.id,
        repoPath: task.repoPath,
        taskRef: task.taskRef,
        headCommit: task.headCommit,
        baseCommit: task.baseCommit,
        changedFiles,
        summary: task.output?.summary ?? task.goal,
        state: "under_review",
        approvalStatus: "pending",
        priorityOverride: false,
        createdAt: nowIso(),
        updatedAt: nowIso()
      };
      task.proposalId = proposal.id;
      this.db.insertProposal(proposal);
      this.db.updateTask(task);
      this.recordTaskEvent(task.id, "proposal_created", { proposalId: proposal.id, taskRef: proposal.taskRef, headCommit: proposal.headCommit });
      return;
    }

    if (task.type === "review") {
      const proposalId = task.proposalId;
      if (!proposalId) {
        throw new Error("Review task missing proposalId");
      }
      const review = task.output as ReviewWorkerResult | null;
      if (!review) {
        throw new Error("Review task missing output");
      }
      const report: ReviewReportRecord = {
        id: createId("review"),
        proposalId,
        taskId: task.id,
        verdict: review.verdict,
        confidence: review.confidence,
        testsRun: review.tests_run,
        assertionsChecked: review.assertions_checked,
        blockingIssues: review.blocking_issues,
        recommendedFollowup: review.recommended_followup,
        createdAt: nowIso()
      };
      this.db.insertReviewReport(report);
      this.recordTaskEvent(task.id, "review_report_created", { proposalId, reviewId: report.id, verdict: report.verdict });
      return;
    }

    const batchId = String(task.contextData.batchId ?? "");
    const batch = this.requireMergeBatch(batchId);
    task.taskRef = await getCurrentBranch(task.worktreePath);
    task.headCommit = await getHeadCommit(task.worktreePath);
    await this.applyVerifiedMerge(task, batch);
  }

  private async applyVerifiedMerge(task: TaskRecord, batch: MergeBatchRecord): Promise<void> {
    if (!task.headCommit) {
      throw new Error("Merge task missing verified head commit");
    }
    const repoLock = this.acquireRepoLock(task);
    this.recordTaskEvent(task.id, "apply_started", { repoPath: task.repoPath, lockFilePath: repoLock.lockFilePath });
    try {
      await ensureCleanWorktree(task.repoPath);
      const mainBranch = await getCurrentBranch(task.repoPath);
      const currentMainHead = await getHeadCommit(task.repoPath, mainBranch);
      if (currentMainHead !== batch.targetHead) {
        batch.state = "conflicted";
        batch.updatedAt = nowIso();
        batch.verificationResult = { reason: "main moved before apply", expected: batch.targetHead, actual: currentMainHead };
        this.db.updateMergeBatch(batch);
        this.markBatchProposals(batch, "conflicted");
        throw new Error("Main moved before apply");
      }
      const candidateContainsBase = await isAncestor(task.repoPath, batch.targetHead, task.headCommit);
      if (!candidateContainsBase) {
        throw new Error("Verified merge head is not a descendant of target main head");
      }
      await fastForwardCurrentBranch(task.repoPath, task.headCommit);
      await this.runVerificationCommands(task.repoPath, task.requiredVerification);
      batch.state = "applied";
      batch.appliedCommit = task.headCommit;
      batch.updatedAt = nowIso();
      batch.verificationResult = { summary: task.output?.summary ?? "merge applied", verificationCommands: task.requiredVerification };
      this.db.updateMergeBatch(batch);
      this.markBatchProposals(batch, "applied");
      this.recordTaskEvent(task.id, "apply_finished", { appliedCommit: task.headCommit });
    } catch (error) {
      if (batch.state !== "applied") {
        batch.state = "conflicted";
        batch.updatedAt = nowIso();
        batch.verificationResult = { error: String(error) };
        this.db.updateMergeBatch(batch);
        this.markBatchProposals(batch, "conflicted");
      }
      throw error;
    } finally {
      this.releaseRepoLock(task.repoPath);
    }
  }

  private async prepareWorktree(task: TaskRecord): Promise<string> {
    await ensureGitRepo(task.repoPath);
    const worktreePath = path.join(this.config.worktreeRoot, task.id);
    if (fs.existsSync(worktreePath)) {
      return worktreePath;
    }

    if (task.type === "implement") {
      const mainBranch = await getCurrentBranch(task.repoPath);
      const branchName = `task/${task.id}`;
      await createWorktree({ repoPath: task.repoPath, worktreePath, branchName, startPoint: mainBranch });
      return worktreePath;
    }

    if (task.type === "review") {
      const proposal = this.requireProposal(task.proposalId ?? "");
      const branchName = `review/${task.id}`;
      await createWorktree({ repoPath: task.repoPath, worktreePath, branchName, startPoint: proposal.headCommit });
      return worktreePath;
    }

    const batchId = String(task.contextData.batchId ?? "");
    const batch = this.requireMergeBatch(batchId);
    const mainBranch = await getCurrentBranch(task.repoPath);
    const branchName = `merge/${task.id}`;
    await createWorktree({ repoPath: task.repoPath, worktreePath, branchName, startPoint: mainBranch });
    await mergeRefs(worktreePath, batch.proposalRefs);
    return worktreePath;
  }

  private buildPrompt(task: TaskRecord, eventPath: string): string {
    const bundle = this.canon.buildPromptBundle();
    const proposal = task.proposalId ? this.db.getProposal(task.proposalId) : null;
    const batch = task.type === "merge" ? this.db.getMergeBatch(String(task.contextData.batchId ?? "")) : null;
    const lines = [
      "You are a Codex worker operating under a local orchestrator.",
      "",
      "Required stance:",
      "- If the current task looks bloated, daft, internally inconsistent, or architecturally wrong, say so clearly.",
      "- Prefer proposing a better path over silently complying.",
      "- If the direction is seriously wrong, raise a formal objection immediately.",
      "",
      `Task ID: ${task.id}`,
      `Task type: ${task.type}`,
      `Goal: ${task.goal}`,
      `Instructions: ${task.instructions || "(none)"}`,
      `Repo path: ${task.repoPath}`,
      `Worktree path: ${task.worktreePath ?? "(to be created)"}`,
      `Base commit: ${task.baseCommit}`,
      `File scope: ${task.fileScope.join(", ") || "(unspecified)"}`,
      `Required verification commands: ${task.requiredVerification.join(" | ") || "(none)"}`,
      `Live event file: ${eventPath}`,
      "",
      "Canonical doc versions:",
      ...Object.entries(bundle.versions).map(([name, version]) => `- ${name}: ${version}`),
      "",
      "Canonical docs:",
      ...Object.entries(bundle.excerpts).flatMap(([name, content]) => [`## ${name}`, content, ""])
    ];

    if (proposal) {
      lines.push(
        "Proposal context:",
        `- Proposal ID: ${proposal.id}`,
        `- Proposal repo: ${proposal.repoPath}`,
        `- Proposal ref: ${proposal.taskRef}`,
        `- Proposal head: ${proposal.headCommit}`,
        `- Changed files: ${proposal.changedFiles.join(", ") || "(none)"}`,
        ""
      );
    }

    if (batch) {
      lines.push(
        "Merge batch context:",
        `- Batch ID: ${batch.id}`,
        `- Proposal refs already merged into this worktree: ${batch.proposalRefs.join(", ")}`,
        `- Target head: ${batch.targetHead}`,
        `- Trigger reason: ${batch.triggerReason}`,
        ""
      );
    }

    if (task.sessionMode !== "start") {
      lines.push(
        "Session continuity:",
        `- Current run mode: ${task.sessionMode}`,
        `- Prior session id: ${task.sessionId ?? "(none)"}`,
        `- Prior checkpoint: ${task.lastCheckpointAt ?? "(none)"}`,
        ""
      );
    }

    lines.push(
      "Live event protocol:",
      "- Append one JSON object per line to the live event file using shell commands when important state changes happen.",
      '- Event shape: {"type":"checkpoint|canon_refresh|concern|formal_objection|progress|session_state","timestamp":"ISO-8601","payload":{...}}',
      "- Required checkpoints: task start, before major architectural changes, before self-refresh, before final completion, and before merge execution.",
      "- If you raise a formal objection, emit the live event first, then stop progressing the task and return the same objection in the final JSON.",
      "",
      "Final response rules:",
      "- Your final message must be a single JSON object and nothing else.",
      "- Include summary, doc_change_suggestions, concerns, formal_objection, and refreshes.",
      "- For implement tasks also include acceptance_result, tests_run, known_risks, and followups.",
      "- For review tasks also include verdict, confidence, tests_run, assertions_checked, blocking_issues, and recommended_followup.",
      "- For merge tasks also include batch_summary, proposals_included, wait_reason, verification_commands, verification_result, apply_result, conflict_reason, and recommended_followup."
    );

    return lines.join("\n");
  }

  private syncCanon(): CanonIndex {
    const index = this.canon.sync();
    this.db.upsertCanonVersions(Object.values(index.docs));
    return index;
  }

  private versionMap(index: CanonIndex): Record<string, string> {
    const versions: Record<string, string> = {};
    for (const [name, record] of Object.entries(index.docs)) {
      versions[name] = record.version;
    }
    return versions;
  }

  private refreshMergeBatchesForProposal(proposal: ProposalRecord): void {
    const existing = this.db
      .listMergeBatches()
      .find((batch) => batch.proposalIds.includes(proposal.id) && ["waiting", "ready", "verifying", "applying"].includes(batch.state));
    if (existing) {
      return;
    }
    const approved = this.db.listApprovedProposals().filter((candidate) => candidate.repoPath === proposal.repoPath);
    const overlapping = approved.filter((candidate) => candidate.id !== proposal.id && overlapScore(candidate.changedFiles, proposal.changedFiles) > 0);
    const grouped = [proposal, ...overlapping];
    const proposalIds = unique(grouped.map((item) => item.id));
    const proposalRefs = unique(grouped.map((item) => item.headCommit));
    const now = Date.now();
    const batch: MergeBatchRecord = {
      id: createId("batch"),
      repoPath: proposal.repoPath,
      proposalIds,
      proposalRefs,
      targetHead: proposal.baseCommit,
      overlapKey: unique(grouped.flatMap((item) => item.changedFiles)).sort().join("|") || proposal.id,
      state: "waiting",
      waitStartedAt: new Date(now).toISOString(),
      waitUntil: new Date(now + this.config.mergeWaitMs).toISOString(),
      triggerReason: proposal.priorityOverride ? "priority_override" : "proposal_approved",
      verificationResult: {},
      appliedCommit: null,
      createdAt: nowIso(),
      updatedAt: nowIso()
    };
    this.db.insertMergeBatch(batch);
    for (const proposalId of proposalIds) {
      const current = this.requireProposal(proposalId);
      current.state = "merge_waiting";
      current.updatedAt = nowIso();
      this.db.updateProposal(current);
    }
  }

  private async maybeQueueReadyMergeTasks(): Promise<void> {
    const batches = this.db
      .listMergeBatches()
      .filter((batch) => batch.state === "waiting" || batch.state === "ready")
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    for (const batch of batches) {
      const existingTask = this.db
        .listTasks()
        .find((task) => task.type === "merge" && String(task.contextData.batchId ?? "") === batch.id && ["queued", "running", "waiting"].includes(task.state));
      if (existingTask) {
        continue;
      }

      const readyByCount = batch.proposalIds.length >= this.config.mergeBatchCount;
      const readyByTime = Date.now() >= Date.parse(batch.waitUntil);
      const readyByOverride = batch.triggerReason === "priority_override" || batch.triggerReason === "manager_force";
      if (!readyByCount && !readyByTime && !readyByOverride) {
        continue;
      }

      batch.state = "ready";
      batch.updatedAt = nowIso();
      const mainBranch = await getCurrentBranch(batch.repoPath);
      batch.targetHead = await getHeadCommit(batch.repoPath, mainBranch);
      this.db.updateMergeBatch(batch);
      await this.createTask({
        type: "merge",
        repoPath: batch.repoPath,
        goal: `Merge batch ${batch.id}`,
        instructions: `Verify the already-integrated proposal refs ${batch.proposalRefs.join(", ")} and leave the worktree on the verified head.`,
        fileScope: batch.overlapKey.split("|").filter(Boolean),
        priority: 0,
        urgent: batch.triggerReason === "priority_override",
        requiredVerification: [],
        contextData: { batchId: batch.id, proposalRefs: batch.proposalRefs }
      });
      batch.state = "verifying";
      batch.updatedAt = nowIso();
      this.db.updateMergeBatch(batch);
    }
  }

  private processRuntimeEvents(task: TaskRecord): void {
    const runtime = this.runtimePaths(task.id);
    if (!fs.existsSync(runtime.eventPath)) {
      return;
    }
    const lines = fs
      .readFileSync(runtime.eventPath, "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    const cursor = Number(task.contextData.sessionEventCursor ?? 0);
    const pending = lines.slice(cursor);
    if (pending.length === 0) {
      return;
    }

    for (const line of pending) {
      const event = JSON.parse(line) as SessionWorkerEvent;
      this.handleRuntimeEvent(task, event);
    }
    task.contextData = { ...task.contextData, sessionEventCursor: lines.length };
    task.updatedAt = nowIso();
    this.db.updateTask(task);
  }

  private handleRuntimeEvent(task: TaskRecord, event: SessionWorkerEvent): void {
    const timestamp = event.timestamp ?? nowIso();
    if (event.type === "checkpoint") {
      task.lastCheckpointAt = timestamp;
      if (event.payload.canon_versions && typeof event.payload.canon_versions === "object") {
        task.canonVersionsSeen = event.payload.canon_versions as Record<string, string>;
      }
      this.recordTaskEvent(task.id, "checkpoint", { ...event.payload, timestamp });
      return;
    }

    if (event.type === "canon_refresh") {
      if (event.payload.canon_versions && typeof event.payload.canon_versions === "object") {
        task.canonVersionsSeen = event.payload.canon_versions as Record<string, string>;
      }
      this.recordTaskEvent(task.id, "canon_refresh", { ...event.payload, timestamp });
      return;
    }

    if (event.type === "concern") {
      task.objectionState = "concern";
      this.recordTaskEvent(task.id, "concern", { ...event.payload, timestamp });
      return;
    }

    if (event.type === "formal_objection") {
      this.raiseFormalObjection(task, {
        summary: String(event.payload.summary ?? ""),
        rationale: String(event.payload.rationale ?? ""),
        why_current_direction_is_wrong: String(event.payload.why_current_direction_is_wrong ?? ""),
        proposed_alternative: String(event.payload.proposed_alternative ?? ""),
        affected_scope: Array.isArray(event.payload.affected_scope) ? (event.payload.affected_scope as string[]) : [],
        related_refs: Array.isArray(event.payload.related_refs) ? (event.payload.related_refs as string[]) : []
      }, "live_event");
      return;
    }

    if (event.type === "session_state" && typeof event.payload.state === "string") {
      task.sessionState = event.payload.state as TaskRecord["sessionState"];
      this.recordTaskEvent(task.id, "session_state", { ...event.payload, timestamp });
      return;
    }

    if (event.type === "progress") {
      task.contextData = { ...task.contextData, lastProgress: event.payload };
      this.recordTaskEvent(task.id, "progress", { ...event.payload, timestamp });
    }
  }

  private raiseFormalObjection(
    task: TaskRecord,
    payload: NonNullable<WorkerResult["formal_objection"]>,
    source: "live_event" | "worker_final_output"
  ): void {
    const existing = this.db.listObjections().find((objection) => objection.taskId === task.id && objection.status === "open");
    if (existing) {
      return;
    }
    const objection: ObjectionRecord = {
      id: createId("objection"),
      taskId: task.id,
      agentRole: task.type,
      level: "formal_objection",
      summary: payload.summary,
      rationale: payload.rationale,
      whyCurrentDirectionIsWrong: payload.why_current_direction_is_wrong,
      proposedAlternative: payload.proposed_alternative,
      affectedScope: payload.affected_scope,
      relatedRefs: payload.related_refs,
      timestamp: nowIso(),
      status: "open",
      managerDisposition: null,
      dispositionAt: null
    };
    this.db.insertObjection(objection);
    task.state = "waiting";
    task.sessionState = "paused";
    task.objectionState = "formal_objection";
    task.terminalReason = "Paused for formal objection";
    task.updatedAt = nowIso();
    this.db.updateTask(task);
    this.recordTaskEvent(task.id, "formal_objection", { objectionId: objection.id, source });
    this.stopRunningProcess(task.id);
    this.releaseTaskLeases(task);
  }

  private flagOverdueObjections(): void {
    const now = Date.now();
    for (const objection of this.db.listObjections()) {
      if (objection.status !== "open") {
        continue;
      }
      const overdue = now - Date.parse(objection.timestamp) > this.config.objectionResponseSlaMs;
      const task = this.requireTask(objection.taskId);
      const currentFlag = Boolean(task.contextData.overdueObjection);
      if (overdue === currentFlag) {
        continue;
      }
      task.contextData = { ...task.contextData, overdueObjection: overdue };
      task.updatedAt = nowIso();
      this.db.updateTask(task);
      this.recordTaskEvent(task.id, overdue ? "objection_overdue" : "objection_current", { objectionId: objection.id });
    }
  }

  private readWorkerResult(task: TaskRecord, messagePath: string): WorkerResult | null {
    if (!fs.existsSync(messagePath)) {
      return null;
    }
    const raw = fs.readFileSync(messagePath, "utf8").trim();
    if (!raw) {
      return null;
    }
    const parsed = this.parseJsonObject(raw) as WorkerResult;
    this.validateWorkerResult(task.type, parsed);
    return parsed;
  }

  private parseJsonObject(raw: string): unknown {
    try {
      return JSON.parse(raw);
    } catch {
      const start = raw.indexOf("{");
      const end = raw.lastIndexOf("}");
      if (start >= 0 && end > start) {
        return JSON.parse(raw.slice(start, end + 1));
      }
      throw new Error("Worker final message is not valid JSON");
    }
  }

  private validateWorkerResult(taskType: TaskRecord["type"], value: unknown): void {
    if (!value || typeof value !== "object") {
      throw new Error("Worker result must be an object");
    }
    const record = value as Record<string, unknown>;
    const baseKeys = ["summary", "doc_change_suggestions", "concerns", "formal_objection", "refreshes"];
    for (const key of baseKeys) {
      if (!(key in record)) {
        throw new Error(`Worker result missing ${key}`);
      }
    }
    if (taskType === "implement") {
      for (const key of ["acceptance_result", "tests_run", "known_risks", "followups"]) {
        if (!(key in record)) {
          throw new Error(`Implement result missing ${key}`);
        }
      }
    }
    if (taskType === "review") {
      for (const key of ["verdict", "confidence", "tests_run", "assertions_checked", "blocking_issues", "recommended_followup"]) {
        if (!(key in record)) {
          throw new Error(`Review result missing ${key}`);
        }
      }
    }
    if (taskType === "merge") {
      for (const key of [
        "batch_summary",
        "proposals_included",
        "wait_reason",
        "verification_commands",
        "verification_result",
        "apply_result",
        "conflict_reason",
        "recommended_followup"
      ]) {
        if (!(key in record)) {
          throw new Error(`Merge result missing ${key}`);
        }
      }
    }
  }

  private normalizeRepoPath(repoPath: string): string {
    return path.resolve(repoPath);
  }

  private ensureRepoAllowed(repoPath: string): void {
    const normalized = this.normalizeRepoPath(repoPath);
    const allowed = this.config.allowedRepoRoots.some((root) => normalized === root || normalized.startsWith(`${root}${path.sep}`));
    if (!allowed) {
      throw new Error(`Repository path is not allowed: ${normalized}`);
    }
  }

  private runtimePaths(taskId: string): RuntimePaths {
    const root = path.join(this.config.runtimeRoot, taskId);
    return {
      promptPath: path.join(root, "prompt.txt"),
      statusPath: path.join(root, "status.json"),
      eventPath: path.join(root, "events.jsonl"),
      logPath: path.join(root, "worker.log"),
      lastMessagePath: path.join(root, "last-message.json")
    };
  }

  private readSessionStatus(taskId: string): SessionHostStatus | null {
    const statusPath = this.runtimePaths(taskId).statusPath;
    if (!fs.existsSync(statusPath)) {
      return null;
    }
    return JSON.parse(fs.readFileSync(statusPath, "utf8")) as SessionHostStatus;
  }

  private sessionHostLaunchArgs(): string[] {
    const currentFile = fileURLToPath(import.meta.url);
    const directory = path.dirname(currentFile);
    if (currentFile.endsWith(".ts")) {
      return ["--experimental-strip-types", path.join(directory, "session-host.ts")];
    }
    return [path.join(directory, "session-host.js")];
  }

  private stopRunningProcess(taskId: string): void {
    const running = this.running.get(taskId);
    if (!running) {
      return;
    }
    running.child.kill("SIGTERM");
    this.running.delete(taskId);
  }

  private isProcessAlive(pid: number | null): boolean {
    if (!pid) {
      return false;
    }
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  private async acquireTaskLeases(task: TaskRecord): Promise<void> {
    if (task.type === "merge") {
      this.db.upsertLease({
        scopeKey: `merge:${task.id}`,
        mode: "exclusive",
        holderId: task.id,
        expiresAt: new Date(Date.now() + this.config.mergeWaitMs).toISOString()
      });
      return;
    }
    for (const scope of task.fileScope) {
      this.db.upsertLease({
        scopeKey: `scope:${scope}`,
        mode: "exclusive",
        holderId: task.id,
        expiresAt: new Date(Date.now() + this.config.mergeWaitMs).toISOString()
      });
    }
  }

  private releaseTaskLeases(task: TaskRecord): void {
    if (task.type === "merge") {
      this.db.releaseLease(`merge:${task.id}`);
      return;
    }
    for (const scope of task.fileScope) {
      this.db.releaseLease(`scope:${scope}`);
    }
  }

  private acquireRepoLock(task: TaskRecord): RepoLockRecord {
    const existing = this.db.getRepoLock(task.repoPath);
    if (existing && existing.holderTaskId !== task.id) {
      throw new Error(`Repository is already locked by ${existing.holderTaskId}`);
    }
    const lockFilePath = path.join(this.config.lockRoot, `${hashText(task.repoPath)}.lock.json`);
    const lock: RepoLockRecord = {
      repoPath: task.repoPath,
      holderTaskId: task.id,
      lockFilePath,
      acquiredAt: nowIso()
    };
    fs.mkdirSync(path.dirname(lockFilePath), { recursive: true });
    fs.writeFileSync(lockFilePath, JSON.stringify({ ...lock, hostPid: process.pid }, null, 2));
    this.db.upsertRepoLock(lock);
    return lock;
  }

  private releaseRepoLock(repoPath: string): void {
    const lock = this.db.getRepoLock(repoPath);
    if (lock?.lockFilePath && fs.existsSync(lock.lockFilePath)) {
      fs.rmSync(lock.lockFilePath, { force: true });
    }
    this.db.releaseRepoLock(repoPath);
  }

  private recoverRepoLocks(): void {
    for (const lock of this.db.listRepoLocks()) {
      const holder = this.db.getTask(lock.holderTaskId);
      if (!holder || ["succeeded", "failed", "cancelled", "stale"].includes(holder.state)) {
        this.releaseRepoLock(lock.repoPath);
      }
    }
  }

  private async runVerificationCommands(repoPath: string, commands: string[]): Promise<void> {
    for (const command of commands) {
      const result = await runCommand("bash", ["-lc", command], repoPath);
      if (result.code !== 0) {
        throw new Error(result.stderr || result.stdout || `Verification failed: ${command}`);
      }
    }
  }

  private markBatchProposals(batch: MergeBatchRecord, state: ProposalRecord["state"]): void {
    for (const proposalId of batch.proposalIds) {
      const proposal = this.requireProposal(proposalId);
      proposal.state = state;
      proposal.updatedAt = nowIso();
      this.db.updateProposal(proposal);
    }
  }

  private requireTask(taskId: string): TaskRecord {
    const task = this.db.getTask(taskId);
    if (!task) {
      throw new Error(`Unknown task ${taskId}`);
    }
    return task;
  }

  private requireProposal(proposalId: string): ProposalRecord {
    const proposal = this.db.getProposal(proposalId);
    if (!proposal) {
      throw new Error(`Unknown proposal ${proposalId}`);
    }
    return proposal;
  }

  private requireObjection(objectionId: string): ObjectionRecord {
    const objection = this.db.getObjection(objectionId);
    if (!objection) {
      throw new Error(`Unknown objection ${objectionId}`);
    }
    return objection;
  }

  private requireMergeBatch(batchId: string): MergeBatchRecord {
    const batch = this.db.getMergeBatch(batchId);
    if (!batch) {
      throw new Error(`Unknown merge batch ${batchId}`);
    }
    return batch;
  }

  private recordTaskEvent(taskId: string, kind: string, details: Record<string, unknown>): void {
    this.db.insertTaskEvent({
      id: createId("event"),
      taskId,
      kind,
      details,
      createdAt: nowIso()
    });
  }
}

export async function createOrchestrator(repoRoot: string): Promise<Orchestrator> {
  const orchestrator = new Orchestrator(repoRoot);
  await orchestrator.initialize();
  return orchestrator;
}
