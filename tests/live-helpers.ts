import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { execFileSync, spawn } from "node:child_process";
import { readWorkerResult } from "../src/worker-runtime.js";

export const RUN_LIVE = process.env.ORCHESTRATOR_RUN_LIVE_CLI_TESTS === "1";

export function makeLiveRepo(prefix = "live-codex-"): string {
  const repoPath = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  execFileSync("git", ["init"], { cwd: repoPath });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoPath });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: repoPath });
  fs.writeFileSync(path.join(repoPath, "README.md"), "# live\n");
  execFileSync("git", ["add", "."], { cwd: repoPath });
  execFileSync("git", ["commit", "-m", "init"], { cwd: repoPath });
  return repoPath;
}

export function makeLiveRoot(): { root: string; targetRepo: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "live-orchestrator-root-"));
  fs.writeFileSync(path.join(root, "MISSION.md"), "# Mission\n");
  fs.writeFileSync(path.join(root, "PLAN.md"), "# Plan\n");
  fs.writeFileSync(path.join(root, "DECISIONS.md"), "# Decisions\n");
  fs.writeFileSync(path.join(root, "ARCHITECTURE.md"), "# Architecture\n");
  const targetRepo = path.join(root, "target");
  fs.mkdirSync(targetRepo);
  execFileSync("git", ["init"], { cwd: targetRepo });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: targetRepo });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: targetRepo });
  fs.writeFileSync(path.join(targetRepo, "README.md"), "# live orchestrator\n");
  execFileSync("git", ["add", "."], { cwd: targetRepo });
  execFileSync("git", ["commit", "-m", "init"], { cwd: targetRepo });
  return { root, targetRepo };
}

function sessionHostPath(): string {
  return path.join(process.cwd(), "dist/src/session-host.js");
}

export function setLiveEnv(extra: Record<string, string> = {}): () => void {
  const keys = ["ORCHESTRATOR_MERGE_WAIT_MS", "ORCHESTRATOR_PORT"] as const;
  const previous = new Map<string, string | undefined>();
  for (const key of keys) {
    previous.set(key, process.env[key]);
  }
  for (const [key, value] of Object.entries(extra)) {
    process.env[key] = value;
  }
  return () => {
    for (const key of keys) {
      const value = previous.get(key);
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    for (const key of Object.keys(extra)) {
      if (!keys.includes(key as (typeof keys)[number])) {
        delete process.env[key];
      }
    }
  };
}

export async function runSessionHost(params: {
  mode: "start" | "resume";
  taskId: string;
  repoPath: string;
  prompt: string;
  sessionId?: string;
}): Promise<{
  status: Record<string, unknown>;
  output: unknown | null;
  runtimeRoot: string;
  outputPath: string;
}> {
  const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "live-runtime-"));
  const promptPath = path.join(runtimeRoot, "prompt.txt");
  const statusPath = path.join(runtimeRoot, "status.json");
  const eventPath = path.join(runtimeRoot, "events.jsonl");
  const logPath = path.join(runtimeRoot, "worker.log");
  const outputPath = path.join(runtimeRoot, "last-message.json");
  fs.writeFileSync(promptPath, params.prompt);

  await new Promise<void>((resolve, reject) => {
    const args = [
      sessionHostPath(),
      "--mode",
      params.mode,
      "--task-id",
      params.taskId,
      "--worktree-path",
      params.repoPath,
      "--prompt-path",
      promptPath,
      "--status-path",
      statusPath,
      "--event-path",
      eventPath,
      "--log-path",
      logPath,
      "--last-message-path",
      outputPath,
      "--worker-command",
      "codex",
      "--worker-args-json",
      "[]",
      "--session-id",
      params.sessionId ?? ""
    ];
    const proc = spawn(process.execPath, args, { cwd: params.repoPath, stdio: "inherit" });
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`session host exited with ${code}`));
    });
  });

  return {
    status: JSON.parse(fs.readFileSync(statusPath, "utf8")) as Record<string, unknown>,
    output: readJsonIfPresent(outputPath),
    runtimeRoot,
    outputPath
  };
}

function readJsonIfPresent(filePath: string): unknown | null {
  const raw = fs.readFileSync(filePath, "utf8").trim();
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function assertMalformedWorkerOutput(outputPath: string): void {
  readWorkerResult("implement", outputPath);
}

export function implementInstructions(fileName: string, content: string, summary: string): string {
  return [
    `Create or overwrite the file ${fileName} with exactly this content:`,
    content,
    "Run only the minimum commands needed.",
    "Return exactly this JSON object and nothing else:",
    JSON.stringify(
      {
        summary,
        doc_change_suggestions: [],
        concerns: [],
        formal_objection: null,
        refreshes: [],
        acceptance_result: `wrote ${fileName}`,
        tests_run: [],
        known_risks: [],
        followups: []
      },
      null,
      2
    )
  ].join("\n");
}

export function reviewInstructions(summary: string, verdict: "approve" | "reject" | "needs_changes" = "approve"): string {
  return [
    "Inspect the proposal changes in the repository and keep your work minimal.",
    "Return exactly this JSON object and nothing else:",
    JSON.stringify(
      {
        summary,
        doc_change_suggestions: [],
        concerns: [],
        formal_objection: null,
        refreshes: [],
        verdict,
        confidence: "high",
        tests_run: [],
        assertions_checked: ["proposal_changes_visible"],
        blocking_issues: [],
        recommended_followup: []
      },
      null,
      2
    )
  ].join("\n");
}
