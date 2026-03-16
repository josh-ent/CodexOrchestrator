import fs from "node:fs";
import path from "node:path";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { CanonService } from "./canon.js";
import { loadConfig, type OrchestratorConfig } from "./config.js";
import { OrchestratorDb } from "./db.js";
import { changedFilesBetween, commitAll, createWorktree, ensureGitRepo, fastForwardBranch, getCurrentBranch, getHeadCommit, removeWorktree } from "./git.js";
import { chooseNextTask, getSchedulerStatus } from "./scheduler.js";
import type {
  CanonIndex,
  CreateTaskInput,
  MergeBatchRecord,
  ObjectionRecord,
  ProposalRecord,
  ResolveObjectionInput,
  ReviewReportRecord,
  ReviewWorkerResult,
  SchedulerStatus,
  TaskEventRecord,
  TaskRecord,
  WorkerResult
} from "./types.js";
import { ensureWorkerSchema } from "./worker-schema.js";
import { createId, nowIso, overlapScore, unique } from "./util.js";

interface RunningProcess {
  child: ChildProcessWithoutNullStreams;
  logPath: string;
}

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
    fs.mkdirSync(this.config.schemaRoot, { recursive: true });
    this.db = new OrchestratorDb(this.config.dbPath);
    this.canon = new CanonService(repoRoot, this.config.canonIndexPath);
  }

  async initialize(): Promise<void> {
    const index = this.canon.sync();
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
    this.db.close();
  }

  async recover(): Promise<void> {
    const active = this.db.listTasksByStates(["running", "waiting", "queued"]);
    for (const task of active) {
      if (task.state === "running") {
        task.state = "stale";
        task.terminalReason = "Daemon restarted while task was running";
        task.updatedAt = nowIso();
        this.db.updateTask(task);
        this.recordTaskEvent(task.id, "recovered_stale", { reason: task.terminalReason });
      }
    }
  }

  async createTask(input: CreateTaskInput): Promise<TaskRecord> {
    await ensureGitRepo(input.repoPath);
    const canonIndex = this.syncCanon();
    const id = createId("task");
    const baseCommit = await getHeadCommit(input.repoPath);
    const task: TaskRecord = {
      id,
      type: input.type,
      state: "queued",
      goal: input.goal,
      instructions: input.instructions ?? "",
      repoPath: input.repoPath,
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

  async cancelTask(taskId: string): Promise<TaskRecord> {
    const task = this.requireTask(taskId);
    task.state = "cancelled";
    task.updatedAt = nowIso();
    task.terminalReason = "Cancelled by manager";
    this.db.updateTask(task);
    this.recordTaskEvent(task.id, "cancelled", {});
    const running = this.running.get(task.id);
    if (running) {
      running.child.kill("SIGTERM");
      this.running.delete(task.id);
    }
    return task;
  }

  async approveProposal(proposalId: string, priorityOverride = false): Promise<ProposalRecord> {
    const proposal = this.requireProposal(proposalId);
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
    objection.status = "resolved";
    objection.managerDisposition = input.managerDisposition;
    objection.dispositionAt = nowIso();
    this.db.updateObjection(objection);
    this.recordTaskEvent(objection.taskId, "objection_resolved", { objectionId, managerDisposition: input.managerDisposition });

    if (input.reopenTask) {
      const task = this.requireTask(objection.taskId);
      task.state = "queued";
      task.objectionState = "none";
      task.updatedAt = nowIso();
      this.db.updateTask(task);
      this.recordTaskEvent(task.id, "requeued_after_objection", { objectionId });
    }

    return objection;
  }

  async forceMergeNow(batchId: string): Promise<MergeBatchRecord> {
    const batch = this.requireMergeBatch(batchId);
    batch.waitUntil = nowIso();
    batch.updatedAt = nowIso();
    batch.triggerReason = "manager_force";
    this.db.updateMergeBatch(batch);
    return batch;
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
    await this.maybeQueueReadyMergeTasks();
    const decision = chooseNextTask(this.db.listTasks(), this.config.normalCapacity, this.config.urgentCapacity);
    if (decision.task) {
      await this.dispatchTask(decision.task);
    }
  }

  private async dispatchTask(task: TaskRecord): Promise<void> {
    if (this.running.has(task.id)) {
      return;
    }

    task.state = "running";
    task.updatedAt = nowIso();
    this.db.updateTask(task);
    this.recordTaskEvent(task.id, "started", { urgent: task.urgent });

    if (task.type === "merge") {
      this.db.upsertLease({
        scopeKey: `merge:${task.id}`,
        mode: "exclusive",
        holderId: task.id,
        expiresAt: new Date(Date.now() + this.config.mergeWaitMs).toISOString()
      });
    } else if (task.fileScope.length > 0) {
      for (const scope of task.fileScope) {
        this.db.upsertLease({
          scopeKey: `scope:${scope}`,
          mode: "exclusive",
          holderId: task.id,
          expiresAt: new Date(Date.now() + this.config.mergeWaitMs).toISOString()
        });
      }
    }

    const worktreePath = await this.prepareWorktree(task);
    task.worktreePath = worktreePath;
    task.workerPid = null;
    this.db.updateTask(task);

    const schemaPath = ensureWorkerSchema(this.config.schemaRoot, task.type);
    const outputPath = path.join(this.config.logsRoot, `${task.id}.output.json`);
    const logPath = path.join(this.config.logsRoot, `${task.id}.log`);
    const prompt = this.buildPrompt(task);

    const child = spawn(
      "codex",
      [
        "exec",
        "-",
        "--cd",
        worktreePath,
        "-s",
        "workspace-write",
        "-a",
        "never",
        "--output-schema",
        schemaPath,
        "-o",
        outputPath
      ],
      { cwd: worktreePath, stdio: ["pipe", "pipe", "pipe"] }
    );

    task.workerPid = child.pid ?? null;
    task.updatedAt = nowIso();
    this.db.updateTask(task);
    fs.writeFileSync(logPath, "");
    child.stdin.write(prompt);
    child.stdin.end();
    child.stdout.on("data", (chunk) => {
      fs.appendFileSync(logPath, String(chunk));
    });
    child.stderr.on("data", (chunk) => {
      fs.appendFileSync(logPath, String(chunk));
    });
    this.running.set(task.id, { child, logPath });

    child.on("close", (code) => {
      void this.finishTask(task.id, code ?? 0, outputPath, logPath);
    });
  }

  private async finishTask(taskId: string, exitCode: number, outputPath: string, logPath: string): Promise<void> {
    this.running.delete(taskId);
    const task = this.requireTask(taskId);
    const finishedAt = nowIso();
    const output = fs.existsSync(outputPath) ? (JSON.parse(fs.readFileSync(outputPath, "utf8")) as WorkerResult) : null;
    task.output = output;

    if (output?.refreshes?.length) {
      task.refreshCount += output.refreshes.length;
      for (const refresh of output.refreshes) {
        this.recordTaskEvent(task.id, "self_refresh", refresh as unknown as Record<string, unknown>);
      }
    }

    if (output?.formal_objection) {
      const objection = this.createObjectionFromTask(task, output.formal_objection);
      task.state = "waiting";
      task.objectionState = "formal_objection";
      task.terminalReason = "Paused for formal objection";
      task.updatedAt = finishedAt;
      this.db.updateTask(task);
      this.db.insertObjection(objection);
      this.recordTaskEvent(task.id, "formal_objection", { objectionId: objection.id });
      return;
    }

    if (output?.concerns?.length) {
      this.recordTaskEvent(task.id, "concerns", { concerns: output.concerns });
    }
    if (output?.doc_change_suggestions?.length) {
      this.recordTaskEvent(task.id, "doc_change_suggestions", { suggestions: output.doc_change_suggestions });
    }

    try {
      if (exitCode !== 0) {
        throw new Error(`codex exited with code ${exitCode}`);
      }
      await this.finalizeTaskArtifacts(task);
      task.state = "succeeded";
      task.updatedAt = finishedAt;
      task.terminalReason = null;
      this.db.updateTask(task);
      this.recordTaskEvent(task.id, "completed", { logPath });
    } catch (error) {
      task.state = "failed";
      task.updatedAt = finishedAt;
      task.terminalReason = String(error);
      this.db.updateTask(task);
      this.recordTaskEvent(task.id, "failed", { error: String(error), logPath });
    } finally {
      if (task.type === "merge") {
        this.db.releaseLease(`merge:${task.id}`);
      } else {
        for (const scope of task.fileScope) {
          this.db.releaseLease(`scope:${scope}`);
        }
      }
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

    if (task.type === "merge") {
      const batchId = String(task.contextData.batchId ?? "");
      const batch = this.requireMergeBatch(batchId);
      task.taskRef = await getCurrentBranch(task.worktreePath);
      task.headCommit = await getHeadCommit(task.worktreePath);
      const mainBranch = await getCurrentBranch(task.repoPath);
      const currentMainHead = await getHeadCommit(task.repoPath, mainBranch);
      if (currentMainHead !== batch.targetHead) {
        batch.state = "conflicted";
        batch.updatedAt = nowIso();
        batch.verificationResult = { reason: "main moved during merge execution", expected: batch.targetHead, actual: currentMainHead };
        this.db.updateMergeBatch(batch);
        throw new Error("Main moved during merge execution");
      }
      await fastForwardBranch(task.repoPath, mainBranch, batch.targetHead, task.headCommit);
      batch.state = "applied";
      batch.appliedCommit = task.headCommit;
      batch.updatedAt = nowIso();
      batch.verificationResult = { summary: task.output?.summary ?? "merge applied" };
      this.db.updateMergeBatch(batch);
      for (const proposalId of batch.proposalIds) {
        const proposal = this.requireProposal(proposalId);
        proposal.state = "applied";
        proposal.updatedAt = nowIso();
        this.db.updateProposal(proposal);
      }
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

    const mainBranch = await getCurrentBranch(task.repoPath);
    const branchName = `merge/${task.id}`;
    await createWorktree({ repoPath: task.repoPath, worktreePath, branchName, startPoint: mainBranch });
    return worktreePath;
  }

  private buildPrompt(task: TaskRecord): string {
    const bundle = this.canon.buildPromptBundle();
    const proposal = task.proposalId ? this.db.getProposal(task.proposalId) : null;
    const batch = task.type === "merge" ? this.db.getMergeBatch(String(task.contextData.batchId ?? "")) : null;
    const lines = [
      "You are a Codex worker operating under a local orchestrator.",
      "",
      "Required stance:",
      "- If the current task looks bloated, daft, internally inconsistent, or architecturally wrong, say so clearly.",
      "- Prefer proposing a better path over silently complying.",
      "- If the direction is seriously wrong, return a formal objection instead of pushing ahead.",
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
        `- Proposal refs: ${batch.proposalRefs.join(", ")}`,
        `- Target head: ${batch.targetHead}`,
        `- Trigger reason: ${batch.triggerReason}`,
        "",
        "If this is a merge task, integrate the listed proposal refs into the current worktree, run the required verification, and leave the worktree on the verified branch head."
      );
    }

    lines.push(
      "",
      "Checkpoint rule:",
      "- Re-check CANON_INDEX.json at task start, before architectural changes, before self-refresh, before completion, and before merge execution.",
      "- If canon changed in a relevant way, account for it and report the refresh in the structured output.",
      "",
      "Output requirements:",
      "- Return valid JSON matching the provided schema.",
      "- Include doc_change_suggestions and concerns even if empty.",
      "- Include formal_objection = null unless you are formally objecting."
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

  private createObjectionFromTask(task: TaskRecord, payload: NonNullable<WorkerResult["formal_objection"]>): ObjectionRecord {
    return {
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
  }

  private refreshMergeBatchesForProposal(proposal: ProposalRecord): void {
    const existing = this.db.listMergeBatches().find((batch) => batch.proposalIds.includes(proposal.id) && ["waiting", "ready", "verifying", "applying"].includes(batch.state));
    if (existing) {
      return;
    }
    const sourceTask = this.requireTask(proposal.sourceTaskId);
    const approved = this.db.listApprovedProposals().filter((candidate) => {
      if (candidate.id === proposal.id) {
        return false;
      }
      const candidateTask = this.requireTask(candidate.sourceTaskId);
      return candidateTask.repoPath === sourceTask.repoPath;
    });
    const overlapping = approved.filter((candidate) => overlapScore(candidate.changedFiles, proposal.changedFiles) > 0);
    const grouped = [proposal, ...overlapping];
    const proposalIds = unique(grouped.map((item) => item.id));
    const proposalRefs = unique(grouped.map((item) => item.headCommit));
    const now = Date.now();
    const batch: MergeBatchRecord = {
      id: createId("batch"),
      repoPath: sourceTask.repoPath,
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

      const runningImplementOverlap = this.db
        .listTasks()
        .filter((task) => task.type === "implement" && task.state === "running")
        .some((task) => overlapScore(task.fileScope, batch.overlapKey.split("|").filter(Boolean)) > 0);
      const readyByCount = batch.proposalIds.length >= this.config.mergeBatchCount;
      const readyByTime = Date.now() >= Date.parse(batch.waitUntil);
      const shouldQueue = readyByCount || readyByTime || !runningImplementOverlap;
      if (!shouldQueue) {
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
        instructions: `Integrate proposal refs ${batch.proposalRefs.join(", ")} into current main, verify, and prepare fast-forward head.`,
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
