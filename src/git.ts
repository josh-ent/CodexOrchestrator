import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { sanitizeBranchSegment } from "./util.js";

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export async function runCommand(command: string, args: string[], cwd: string, extraEnv?: NodeJS.ProcessEnv): Promise<CommandResult> {
  return await new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...extraEnv },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code: code ?? 0, stdout, stderr });
    });
  });
}

export async function runGit(repoPath: string, args: string[], extraEnv?: NodeJS.ProcessEnv): Promise<CommandResult> {
  return await runCommand("git", args, repoPath, extraEnv);
}

export async function ensureGitRepo(repoPath: string): Promise<void> {
  const result = await runGit(repoPath, ["rev-parse", "--is-inside-work-tree"]);
  if (result.code !== 0 || result.stdout.trim() !== "true") {
    throw new Error(`Not a git repository: ${repoPath}`);
  }
  const head = await runGit(repoPath, ["rev-parse", "HEAD"]);
  if (head.code !== 0) {
    throw new Error(`Repository must have at least one commit: ${repoPath}`);
  }
}

export async function getHeadCommit(repoPath: string, ref = "HEAD"): Promise<string> {
  const result = await runGit(repoPath, ["rev-parse", ref]);
  if (result.code !== 0) {
    throw new Error(result.stderr || `Failed to resolve ref ${ref}`);
  }
  return result.stdout.trim();
}

export async function getCurrentBranch(repoPath: string): Promise<string> {
  const result = await runGit(repoPath, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (result.code !== 0) {
    throw new Error(result.stderr || "Failed to determine current branch");
  }
  return result.stdout.trim();
}

export async function createWorktree(params: {
  repoPath: string;
  worktreePath: string;
  branchName: string;
  startPoint: string;
}): Promise<void> {
  fs.mkdirSync(path.dirname(params.worktreePath), { recursive: true });
  const args = ["worktree", "add", "-b", sanitizeBranchSegment(params.branchName), params.worktreePath, params.startPoint];
  const result = await runGit(params.repoPath, args);
  if (result.code !== 0) {
    throw new Error(result.stderr || `Failed to create worktree ${params.worktreePath}`);
  }
}

export async function removeWorktree(repoPath: string, worktreePath: string): Promise<void> {
  if (!fs.existsSync(worktreePath)) {
    return;
  }
  await runGit(repoPath, ["worktree", "remove", "--force", worktreePath]);
}

export async function commitAll(worktreePath: string, message: string): Promise<void> {
  await runGit(worktreePath, ["add", "-A"]);
  const result = await runGit(
    worktreePath,
    ["commit", "--allow-empty", "-m", message],
    {
      GIT_AUTHOR_NAME: "Codex Orchestrator",
      GIT_AUTHOR_EMAIL: "codex-orchestrator@example.local",
      GIT_COMMITTER_NAME: "Codex Orchestrator",
      GIT_COMMITTER_EMAIL: "codex-orchestrator@example.local"
    }
  );
  if (result.code !== 0) {
    throw new Error(result.stderr || "Failed to commit worktree");
  }
}

export async function changedFilesBetween(repoPath: string, baseCommit: string, headCommit: string): Promise<string[]> {
  const result = await runGit(repoPath, ["diff", "--name-only", `${baseCommit}..${headCommit}`]);
  if (result.code !== 0) {
    throw new Error(result.stderr || "Failed to list changed files");
  }
  return result.stdout
    .split("\n")
    .map((value) => value.trim())
    .filter(Boolean);
}

export async function getStatusPorcelain(repoPath: string): Promise<string> {
  const result = await runGit(repoPath, ["status", "--porcelain"]);
  if (result.code !== 0) {
    throw new Error(result.stderr || "Failed to read worktree status");
  }
  return result.stdout;
}

export async function ensureCleanWorktree(repoPath: string): Promise<void> {
  const status = await getStatusPorcelain(repoPath);
  if (status.trim()) {
    throw new Error(`Repository has uncommitted changes: ${repoPath}`);
  }
}

export async function mergeRefs(repoPath: string, refs: string[]): Promise<void> {
  if (refs.length === 0) {
    return;
  }
  const result = await runGit(repoPath, ["merge", "--no-edit", ...refs]);
  if (result.code !== 0) {
    throw new Error(result.stderr || "Failed to merge refs");
  }
}

export async function fastForwardCurrentBranch(repoPath: string, targetCommit: string): Promise<void> {
  const result = await runGit(repoPath, ["merge", "--ff-only", targetCommit]);
  if (result.code !== 0) {
    throw new Error(result.stderr || "Failed to fast-forward current branch");
  }
}

export async function isAncestor(repoPath: string, ancestor: string, descendant: string): Promise<boolean> {
  const result = await runGit(repoPath, ["merge-base", "--is-ancestor", ancestor, descendant]);
  return result.code === 0;
}

export async function branchExists(repoPath: string, ref: string): Promise<boolean> {
  const result = await runGit(repoPath, ["rev-parse", "--verify", ref]);
  return result.code === 0;
}
