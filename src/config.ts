import path from "node:path";

export interface OrchestratorConfig {
  dataDir: string;
  dbPath: string;
  canonIndexPath: string;
  worktreeRoot: string;
  logsRoot: string;
  runtimeRoot: string;
  lockRoot: string;
  daemonHost: string;
  daemonPort: number;
  normalCapacity: number;
  urgentCapacity: number;
  urgentTypes: string[];
  mergeWaitMs: number;
  mergeBatchCount: number;
  objectionResponseSlaMs: number;
  allowedRepoRoots: string[];
  workerCommand: string;
  workerArgs: string[];
}

export const CANON_FILES = ["MISSION.md", "PLAN.md", "DECISIONS.md", "ARCHITECTURE.md"] as const;

export function loadConfig(repoRoot: string): OrchestratorConfig {
  const dataDir = path.join(repoRoot, ".orchestrator");
  const parentRoot = path.dirname(repoRoot);
  const configuredRoots = process.env.ORCHESTRATOR_ALLOWED_REPO_ROOTS
    ?.split(path.delimiter)
    .map((value) => value.trim())
    .filter(Boolean);
  return {
    dataDir,
    dbPath: path.join(dataDir, "orchestrator.sqlite"),
    canonIndexPath: path.join(repoRoot, "CANON_INDEX.json"),
    worktreeRoot: path.join(dataDir, "worktrees"),
    logsRoot: path.join(dataDir, "logs"),
    runtimeRoot: path.join(dataDir, "runtime"),
    lockRoot: path.join(dataDir, "locks"),
    daemonHost: process.env.ORCHESTRATOR_HOST ?? "127.0.0.1",
    daemonPort: Number(process.env.ORCHESTRATOR_PORT ?? "4318"),
    normalCapacity: Number(process.env.ORCHESTRATOR_NORMAL_CAPACITY ?? "4"),
    urgentCapacity: Number(process.env.ORCHESTRATOR_URGENT_CAPACITY ?? "1"),
    urgentTypes: ["review", "merge"],
    mergeWaitMs: Number(process.env.ORCHESTRATOR_MERGE_WAIT_MS ?? `${5 * 60 * 1000}`),
    mergeBatchCount: Number(process.env.ORCHESTRATOR_MERGE_BATCH_COUNT ?? "2"),
    objectionResponseSlaMs: Number(process.env.ORCHESTRATOR_OBJECTION_SLA_MS ?? `${10 * 60 * 1000}`),
    allowedRepoRoots: configuredRoots && configuredRoots.length > 0 ? configuredRoots : [repoRoot, parentRoot],
    workerCommand: process.env.ORCHESTRATOR_WORKER_COMMAND ?? "codex",
    workerArgs: process.env.ORCHESTRATOR_WORKER_ARGS_JSON ? (JSON.parse(process.env.ORCHESTRATOR_WORKER_ARGS_JSON) as string[]) : []
  };
}
