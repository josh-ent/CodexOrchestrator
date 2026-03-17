import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawn, type ChildProcess } from "node:child_process";
import type { SessionHostStatus, SessionMode, TokenUsage } from "./types.js";

interface Args {
  mode: SessionMode;
  taskId: string;
  worktreePath: string;
  promptPath: string;
  statusPath: string;
  eventPath: string;
  logPath: string;
  lastMessagePath: string;
  workerCommand: string;
  workerArgs: string[];
  sessionId: string | null;
}

function requireArg(args: Record<string, string>, key: string): string {
  const value = args[key];
  if (!value) {
    throw new Error(`Missing required argument --${key}`);
  }
  return value;
}

function parseArgs(argv: string[]): Args {
  const parsed: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith("--") || value === undefined) {
      throw new Error(`Invalid arguments: ${argv.join(" ")}`);
    }
    parsed[key.slice(2)] = value;
  }
  return {
    mode: requireArg(parsed, "mode") as SessionMode,
    taskId: requireArg(parsed, "task-id"),
    worktreePath: requireArg(parsed, "worktree-path"),
    promptPath: requireArg(parsed, "prompt-path"),
    statusPath: requireArg(parsed, "status-path"),
    eventPath: requireArg(parsed, "event-path"),
    logPath: requireArg(parsed, "log-path"),
    lastMessagePath: requireArg(parsed, "last-message-path"),
    workerCommand: requireArg(parsed, "worker-command"),
    workerArgs: parsed["worker-args-json"] ? (JSON.parse(parsed["worker-args-json"]) as string[]) : [],
    sessionId: parsed["session-id"] ?? null
  };
}

function writeStatus(statusPath: string, status: SessionHostStatus): void {
  fs.mkdirSync(path.dirname(statusPath), { recursive: true });
  fs.writeFileSync(statusPath, JSON.stringify(status, null, 2));
}

function appendLog(logPath: string, value: string): void {
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  fs.appendFileSync(logPath, value);
}

function buildCommand(args: Args): string[] {
  if (args.mode === "resume") {
    if (!args.sessionId) {
      throw new Error("Resume mode requires session id");
    }
    return [...args.workerArgs, "exec", "resume", "--full-auto", "--json", "-o", args.lastMessagePath, args.sessionId, "-"];
  }
  return [...args.workerArgs, "exec", "--json", "-C", args.worktreePath, "-s", "workspace-write", "-o", args.lastMessagePath, "-"];
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const prompt = fs.readFileSync(args.promptPath, "utf8");
  fs.mkdirSync(path.dirname(args.logPath), { recursive: true });
  fs.mkdirSync(path.dirname(args.lastMessagePath), { recursive: true });
  fs.mkdirSync(path.dirname(args.eventPath), { recursive: true });
  if (!fs.existsSync(args.eventPath)) {
    fs.writeFileSync(args.eventPath, "");
  }
  fs.writeFileSync(args.logPath, "");

  let sessionId = args.sessionId;
  let usage: TokenUsage = {
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    totalTokens: 0
  };
  const startedAt = new Date().toISOString();
  const baseStatus: SessionHostStatus = {
    taskId: args.taskId,
    mode: args.mode,
    state: "starting",
    hostPid: process.pid,
    sessionId,
    updatedAt: startedAt,
    startedAt,
    exitCode: null,
    error: null,
    usage,
    lastMessagePath: args.lastMessagePath,
    eventPath: args.eventPath,
    logPath: args.logPath
  };
  writeStatus(args.statusPath, baseStatus);

  const child = spawn(args.workerCommand, buildCommand(args), {
    cwd: args.worktreePath,
    stdio: ["pipe", "pipe", "pipe"]
  });
  installSignalHandlers(child);

  child.stdin.write(prompt);
  child.stdin.end();

  let stdoutBuffer = "";

  const update = (state: SessionHostStatus["state"], extra?: Partial<SessionHostStatus>): void => {
    writeStatus(args.statusPath, {
      ...baseStatus,
      sessionId,
      state,
      usage,
      updatedAt: new Date().toISOString(),
      ...extra
    });
  };

  child.stdout.on("data", (chunk) => {
    const text = String(chunk);
    appendLog(args.logPath, text);
    stdoutBuffer += text;
    const lines = stdoutBuffer.split("\n");
    stdoutBuffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      try {
        const event = JSON.parse(trimmed) as Record<string, unknown>;
        if (event.type === "thread.started" && typeof event.thread_id === "string") {
          sessionId = event.thread_id;
          update("running");
          continue;
        }
        if (event.type === "turn.started") {
          update("running");
          continue;
        }
        if (event.type === "turn.completed" && typeof event.usage === "object" && event.usage) {
          const eventUsage = event.usage as Record<string, unknown>;
          usage = {
            inputTokens: Number(eventUsage.input_tokens ?? 0),
            cachedInputTokens: Number(eventUsage.cached_input_tokens ?? 0),
            outputTokens: Number(eventUsage.output_tokens ?? 0),
            totalTokens:
              Number(eventUsage.total_tokens ?? 0) ||
              Number(eventUsage.input_tokens ?? 0) + Number(eventUsage.output_tokens ?? 0)
          };
          update("running");
        }
      } catch {
        continue;
      }
    }
  });

  child.stderr.on("data", (chunk) => {
    appendLog(args.logPath, String(chunk));
  });

  child.on("error", (error) => {
    update("failed", { error: String(error), exitCode: -1 });
  });

  child.on("close", (code) => {
    update(code === 0 ? "completed" : "failed", { exitCode: code ?? 0, error: code === 0 ? null : `worker exited with ${code ?? 0}` });
  });
}

function installSignalHandlers(child: ChildProcess): void {
  let shuttingDown = false;
  const stop = (signal: NodeJS.Signals): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    if (child.exitCode !== null) {
      process.exit(0);
      return;
    }
    const timer = setTimeout(() => {
      if (child.exitCode === null) {
        child.kill("SIGKILL");
      }
    }, 2000);
    child.once("close", () => {
      clearTimeout(timer);
      process.exit(0);
    });
    child.kill(signal);
  };
  process.on("SIGTERM", () => {
    stop("SIGTERM");
  });
  process.on("SIGINT", () => {
    stop("SIGINT");
  });
}

void main().catch((error) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});
