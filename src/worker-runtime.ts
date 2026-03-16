import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { SessionHostStatus, TaskRecord, WorkerResult } from "./types.js";

export interface RuntimePaths {
  promptPath: string;
  statusPath: string;
  eventPath: string;
  logPath: string;
  lastMessagePath: string;
}

export function runtimePaths(runtimeRoot: string, taskId: string): RuntimePaths {
  const root = path.join(runtimeRoot, taskId);
  return {
    promptPath: path.join(root, "prompt.txt"),
    statusPath: path.join(root, "status.json"),
    eventPath: path.join(root, "events.jsonl"),
    logPath: path.join(root, "worker.log"),
    lastMessagePath: path.join(root, "last-message.json")
  };
}

export function readSessionStatus(runtimeRoot: string, taskId: string): SessionHostStatus | null {
  const statusPath = runtimePaths(runtimeRoot, taskId).statusPath;
  if (!fs.existsSync(statusPath)) {
    return null;
  }
  const raw = fs.readFileSync(statusPath, "utf8").trim();
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw) as SessionHostStatus;
  } catch {
    return null;
  }
}

export function sessionHostLaunchArgs(metaUrl: string): string[] {
  const currentFile = fileURLToPath(metaUrl);
  const directory = path.dirname(currentFile);
  if (currentFile.endsWith(".ts")) {
    return ["--experimental-strip-types", path.join(directory, "session-host.ts")];
  }
  return [path.join(directory, "session-host.js")];
}

export function readWorkerResult(taskType: TaskRecord["type"], messagePath: string): WorkerResult | null {
  if (!fs.existsSync(messagePath)) {
    return null;
  }
  const raw = fs.readFileSync(messagePath, "utf8").trim();
  if (!raw) {
    return null;
  }
  const parsed = parseJsonObject(raw) as WorkerResult;
  validateWorkerResult(taskType, parsed);
  return parsed;
}

function parseJsonObject(raw: string): unknown {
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

export function validateWorkerResult(taskType: TaskRecord["type"], value: unknown): void {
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
