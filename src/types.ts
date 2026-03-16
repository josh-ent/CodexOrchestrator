export type TaskType = "implement" | "review" | "merge";
export type TaskState = "queued" | "waiting" | "running" | "succeeded" | "failed" | "cancelled" | "stale";
export type SessionMode = "start" | "resume" | "bootstrap";
export type SessionState = "idle" | "starting" | "running" | "paused" | "completed" | "failed";
export type RecoveryStatus = "none" | "reattached" | "resumed" | "bootstrapped" | "stale" | "failed";
export type ProposalState =
  | "draft"
  | "under_review"
  | "approved"
  | "merge_waiting"
  | "merging"
  | "applied"
  | "rejected"
  | "conflicted"
  | "superseded";
export type MergeBatchState = "waiting" | "ready" | "verifying" | "applying" | "applied" | "conflicted" | "abandoned";
export type ObjectionLevel = "concern" | "formal_objection";
export type ObjectionStatus = "open" | "resolved" | "overruled";

export interface CanonVersionRecord {
  name: string;
  hash: string;
  version: string;
  updatedAt: string;
}

export interface CanonIndex {
  generatedAt: string;
  docs: Record<string, CanonVersionRecord>;
}

export interface TokenUsage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface FormalObjectionPayload {
  summary: string;
  rationale: string;
  why_current_direction_is_wrong: string;
  proposed_alternative: string;
  affected_scope: string[];
  related_refs: string[];
}

export interface RefreshRecord {
  from_head: string;
  to_head: string;
  reason: string;
  actions: string[];
}

export interface WorkerBaseResult {
  summary: string;
  doc_change_suggestions: string[];
  concerns: string[];
  formal_objection: FormalObjectionPayload | null;
  refreshes: RefreshRecord[];
}

export interface ImplementWorkerResult extends WorkerBaseResult {
  acceptance_result: string;
  tests_run: string[];
  known_risks: string[];
  followups: string[];
}

export interface ReviewWorkerResult extends WorkerBaseResult {
  verdict: "approve" | "reject" | "needs_changes";
  confidence: "low" | "medium" | "high";
  tests_run: string[];
  assertions_checked: string[];
  blocking_issues: string[];
  recommended_followup: string[];
}

export interface MergeWorkerResult extends WorkerBaseResult {
  batch_summary: string;
  proposals_included: string[];
  wait_reason: string;
  verification_commands: string[];
  verification_result: string;
  apply_result: string;
  conflict_reason: string;
  recommended_followup: string[];
}

export type WorkerResult = ImplementWorkerResult | ReviewWorkerResult | MergeWorkerResult;

export interface TaskRecord {
  id: string;
  type: TaskType;
  state: TaskState;
  goal: string;
  instructions: string;
  repoPath: string;
  baseCommit: string;
  taskRef: string | null;
  headCommit: string | null;
  fileScope: string[];
  priority: number;
  urgent: boolean;
  parentTaskId: string | null;
  proposalId: string | null;
  workerPid: number | null;
  worktreePath: string | null;
  sessionId: string | null;
  sessionMode: SessionMode;
  sessionState: SessionState;
  resumeParentSessionId: string | null;
  lastCheckpointAt: string | null;
  lastSeenPid: number | null;
  recoveryStatus: RecoveryStatus;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  totalTokens: number;
  refreshCount: number;
  canonVersionsSeen: Record<string, string>;
  objectionState: "none" | "concern" | "formal_objection";
  requiredVerification: string[];
  contextData: Record<string, unknown>;
  output: WorkerResult | null;
  createdAt: string;
  updatedAt: string;
  terminalReason: string | null;
}

export interface ProposalRecord {
  id: string;
  sourceTaskId: string;
  repoPath: string;
  taskRef: string;
  headCommit: string;
  baseCommit: string;
  changedFiles: string[];
  summary: string;
  state: ProposalState;
  approvalStatus: "pending" | "approved" | "rejected";
  priorityOverride: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewReportRecord {
  id: string;
  proposalId: string;
  taskId: string;
  verdict: string;
  confidence: string;
  testsRun: string[];
  assertionsChecked: string[];
  blockingIssues: string[];
  recommendedFollowup: string[];
  createdAt: string;
}

export interface MergeBatchRecord {
  id: string;
  repoPath: string;
  proposalIds: string[];
  proposalRefs: string[];
  targetHead: string;
  overlapKey: string;
  state: MergeBatchState;
  waitStartedAt: string;
  waitUntil: string;
  triggerReason: string;
  verificationResult: Record<string, unknown>;
  appliedCommit: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ObjectionRecord {
  id: string;
  taskId: string;
  agentRole: TaskType;
  level: ObjectionLevel;
  summary: string;
  rationale: string;
  whyCurrentDirectionIsWrong: string;
  proposedAlternative: string;
  affectedScope: string[];
  relatedRefs: string[];
  timestamp: string;
  status: ObjectionStatus;
  managerDisposition: string | null;
  dispositionAt: string | null;
}

export interface TaskEventRecord {
  id: string;
  taskId: string;
  kind: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface LeaseRecord {
  scopeKey: string;
  mode: string;
  holderId: string;
  expiresAt: string;
}

export interface RepoLockRecord {
  repoPath: string;
  holderTaskId: string;
  lockFilePath: string;
  acquiredAt: string;
}

export interface SessionHostStatus {
  taskId: string;
  mode: SessionMode;
  state: SessionState;
  hostPid: number;
  sessionId: string | null;
  updatedAt: string;
  startedAt: string;
  exitCode: number | null;
  error: string | null;
  usage: TokenUsage;
  lastMessagePath: string;
  eventPath: string;
  logPath: string;
}

export interface SessionWorkerEvent {
  type: "checkpoint" | "canon_refresh" | "concern" | "formal_objection" | "progress" | "session_state";
  timestamp?: string;
  payload: Record<string, unknown>;
}

export interface CreateTaskInput {
  type: TaskType;
  repoPath: string;
  goal: string;
  instructions?: string;
  fileScope?: string[];
  priority?: number;
  urgent?: boolean;
  parentTaskId?: string;
  proposalId?: string;
  requiredVerification?: string[];
  contextData?: Record<string, unknown>;
}

export interface ResolveObjectionInput {
  managerDisposition: string;
  reopenTask?: boolean;
}

export interface SchedulerStatus {
  normalCapacity: number;
  urgentCapacity: number;
  runningNormal: number;
  runningUrgent: number;
  queuedByType: Record<TaskType, number>;
}
