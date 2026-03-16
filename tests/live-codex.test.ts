import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { execFileSync, spawn } from "node:child_process";

const RUN_LIVE = process.env.ORCHESTRATOR_RUN_LIVE_CLI_TESTS === "1";

function makeRepo(): string {
  const repoPath = fs.mkdtempSync(path.join(os.tmpdir(), "live-codex-"));
  execFileSync("git", ["init"], { cwd: repoPath });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoPath });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: repoPath });
  fs.writeFileSync(path.join(repoPath, "README.md"), "# live\n");
  execFileSync("git", ["add", "."], { cwd: repoPath });
  execFileSync("git", ["commit", "-m", "init"], { cwd: repoPath });
  return repoPath;
}

function sessionHostPath(): string {
  return path.join(process.cwd(), "dist/src/session-host.js");
}

test(
  "live session host records session id and usage from codex exec",
  { skip: !RUN_LIVE },
  async () => {
    const repoPath = makeRepo();
    const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "live-runtime-"));
    const promptPath = path.join(runtimeRoot, "prompt.txt");
    const statusPath = path.join(runtimeRoot, "status.json");
    const eventPath = path.join(runtimeRoot, "events.jsonl");
    const logPath = path.join(runtimeRoot, "worker.log");
    const outputPath = path.join(runtimeRoot, "last-message.json");
    fs.writeFileSync(promptPath, 'Reply with {"ok":true} and nothing else.');

    await new Promise<void>((resolve, reject) => {
      const args = [
        sessionHostPath(),
        "--mode",
        "start",
        "--task-id",
        "live_task",
        "--worktree-path",
        repoPath,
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
        ""
      ];
      const proc = spawn(process.execPath, args, { cwd: repoPath, stdio: "inherit" });
      proc.on("error", reject);
      proc.on("close", (code: number) => {
        if (code === 0) {
          resolve();
          return;
        }
        reject(new Error(`session host exited with ${code}`));
      });
    });

    const status = JSON.parse(fs.readFileSync(statusPath, "utf8")) as { sessionId: string | null; usage: { totalTokens: number } };
    assert.ok(status.sessionId);
    assert.ok(status.usage.totalTokens > 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(outputPath, "utf8")), { ok: true });
  }
);

test(
  "live session host resumes an existing codex session",
  { skip: !RUN_LIVE },
  async () => {
    const repoPath = makeRepo();
    const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "live-runtime-"));
    const firstPrompt = path.join(runtimeRoot, "prompt-1.txt");
    const firstStatus = path.join(runtimeRoot, "status-1.json");
    const firstEvent = path.join(runtimeRoot, "events-1.jsonl");
    const firstLog = path.join(runtimeRoot, "worker-1.log");
    const firstOutput = path.join(runtimeRoot, "last-message-1.json");
    fs.writeFileSync(firstPrompt, 'Reply with {"step":1} and nothing else.');

    await new Promise<void>((resolve, reject) => {
      const proc = spawn(
        process.execPath,
        [
          sessionHostPath(),
          "--mode",
          "start",
          "--task-id",
          "live_resume_task",
          "--worktree-path",
          repoPath,
          "--prompt-path",
          firstPrompt,
          "--status-path",
          firstStatus,
          "--event-path",
          firstEvent,
          "--log-path",
          firstLog,
          "--last-message-path",
          firstOutput,
          "--worker-command",
          "codex",
          "--worker-args-json",
          "[]",
          "--session-id",
          ""
        ],
        { cwd: repoPath, stdio: "inherit" }
      );
      proc.on("error", reject);
      proc.on("close", (code: number) => (code === 0 ? resolve() : reject(new Error(`first session exited with ${code}`))));
    });

    const firstSession = JSON.parse(fs.readFileSync(firstStatus, "utf8")) as { sessionId: string };
    const secondPrompt = path.join(runtimeRoot, "prompt-2.txt");
    const secondStatus = path.join(runtimeRoot, "status-2.json");
    const secondEvent = path.join(runtimeRoot, "events-2.jsonl");
    const secondLog = path.join(runtimeRoot, "worker-2.log");
    const secondOutput = path.join(runtimeRoot, "last-message-2.json");
    fs.writeFileSync(secondPrompt, 'Reply with {"step":2} and nothing else.');

    await new Promise<void>((resolve, reject) => {
      const proc = spawn(
        process.execPath,
        [
          sessionHostPath(),
          "--mode",
          "resume",
          "--task-id",
          "live_resume_task",
          "--worktree-path",
          repoPath,
          "--prompt-path",
          secondPrompt,
          "--status-path",
          secondStatus,
          "--event-path",
          secondEvent,
          "--log-path",
          secondLog,
          "--last-message-path",
          secondOutput,
          "--worker-command",
          "codex",
          "--worker-args-json",
          "[]",
          "--session-id",
          firstSession.sessionId
        ],
        { cwd: repoPath, stdio: "inherit" }
      );
      proc.on("error", reject);
      proc.on("close", (code: number) => (code === 0 ? resolve() : reject(new Error(`resume session exited with ${code}`))));
    });

    assert.deepEqual(JSON.parse(fs.readFileSync(secondOutput, "utf8")), { step: 2 });
  }
);
