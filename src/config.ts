import path from "node:path";

export interface OrchestratorConfig {
  dataDir: string;
  dbPath: string;
  canonIndexPath: string;
  worktreeRoot: string;
  logsRoot: string;
  schemaRoot: string;
  daemonHost: string;
  daemonPort: number;
  normalCapacity: number;
  urgentCapacity: number;
  urgentTypes: string[];
  mergeWaitMs: number;
  mergeBatchCount: number;
  objectionResponseSlaMs: number;
}

export const CANON_FILES = ["MISSION.md", "PLAN.md", "DECISIONS.md", "ARCHITECTURE.md"] as const;

export function loadConfig(repoRoot: string): OrchestratorConfig {
  const dataDir = path.join(repoRoot, ".orchestrator");
  return {
    dataDir,
    dbPath: path.join(dataDir, "orchestrator.sqlite"),
    canonIndexPath: path.join(repoRoot, "CANON_INDEX.json"),
    worktreeRoot: path.join(dataDir, "worktrees"),
    logsRoot: path.join(dataDir, "logs"),
    schemaRoot: path.join(dataDir, "schemas"),
    daemonHost: process.env.ORCHESTRATOR_HOST ?? "127.0.0.1",
    daemonPort: Number(process.env.ORCHESTRATOR_PORT ?? "4318"),
    normalCapacity: Number(process.env.ORCHESTRATOR_NORMAL_CAPACITY ?? "4"),
    urgentCapacity: Number(process.env.ORCHESTRATOR_URGENT_CAPACITY ?? "1"),
    urgentTypes: ["review", "merge"],
    mergeWaitMs: Number(process.env.ORCHESTRATOR_MERGE_WAIT_MS ?? `${5 * 60 * 1000}`),
    mergeBatchCount: Number(process.env.ORCHESTRATOR_MERGE_BATCH_COUNT ?? "2"),
    objectionResponseSlaMs: Number(process.env.ORCHESTRATOR_OBJECTION_SLA_MS ?? `${10 * 60 * 1000}`)
  };
}
