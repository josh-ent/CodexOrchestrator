import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createOrchestrator } from "../src/orchestrator.js";

function writeCanon(root: string): void {
  fs.writeFileSync(path.join(root, "MISSION.md"), "# Mission\n");
  fs.writeFileSync(path.join(root, "PLAN.md"), "# Plan\n");
  fs.writeFileSync(path.join(root, "DECISIONS.md"), "# Decisions\n");
  fs.writeFileSync(path.join(root, "ARCHITECTURE.md"), "# Architecture\n");
}

function initGitRepo(repoPath: string): void {
  execFileSync("git", ["init"], { cwd: repoPath });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoPath });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: repoPath });
  fs.writeFileSync(path.join(repoPath, "README.md"), "# temp\n");
  execFileSync("git", ["add", "."], { cwd: repoPath });
  execFileSync("git", ["commit", "-m", "init"], { cwd: repoPath });
}

test("orchestrator creates implement task with canon versions and git base", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orchestrator-root-"));
  writeCanon(root);
  const targetRepo = path.join(root, "target");
  fs.mkdirSync(targetRepo);
  initGitRepo(targetRepo);

  const orchestrator = await createOrchestrator(root);
  const task = await orchestrator.createTask({
    type: "implement",
    repoPath: targetRepo,
    goal: "Build something"
  });

  assert.equal(task.type, "implement");
  assert.equal(task.state, "queued");
  assert.ok(task.baseCommit.length >= 7);
  assert.equal(Object.keys(task.canonVersionsSeen).length, 4);
  await orchestrator.shutdown();
});
