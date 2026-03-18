import test from "node:test";
import assert from "node:assert/strict";
import { assertUnlockedTree } from "./test-helpers.js";
import { assertMalformedWorkerOutput, makeLiveRepo, runSessionHost, RUN_LIVE } from "./live-helpers.js";

test(
  "live session host records session id and usage from codex exec",
  { skip: !RUN_LIVE },
  async () => {
    const repoPath = makeLiveRepo();
    const result = await runSessionHost({
      mode: "start",
      taskId: "live_task",
      repoPath,
      prompt: 'Reply with {"ok":true} and nothing else.'
    });
    try {
      const status = result.status as { sessionId: string | null; usage: { totalTokens: number } };
      assert.ok(status.sessionId);
      assert.ok(status.usage.totalTokens > 0);
      assert.deepEqual(result.output, { ok: true });
    } finally {
      assertUnlockedTree(repoPath);
      assertUnlockedTree(result.runtimeRoot);
    }
  }
);

test(
  "live session host resumes an existing codex session",
  { skip: !RUN_LIVE },
  async () => {
    const repoPath = makeLiveRepo();
    const first = await runSessionHost({
      mode: "start",
      taskId: "live_resume_task",
      repoPath,
      prompt: 'Reply with {"step":1} and nothing else.'
    });
    const firstSession = first.status as { sessionId: string };
    const second = await runSessionHost({
      mode: "resume",
      taskId: "live_resume_task",
      repoPath,
      prompt: 'Reply with {"step":2} and nothing else.',
      sessionId: firstSession.sessionId
    });
    try {
      assert.deepEqual(second.output, { step: 2 });
    } finally {
      assertUnlockedTree(repoPath);
      assertUnlockedTree(first.runtimeRoot);
      assertUnlockedTree(second.runtimeRoot);
    }
  }
);

test(
  "live malformed output is rejected while usage is still recorded",
  { skip: !RUN_LIVE, timeout: 45_000 },
  async () => {
    const repoPath = makeLiveRepo();
    let runtimeRoot: string | null = null;
    try {
      const result = await runSessionHost({
        mode: "start",
        taskId: "live_malformed_output",
        repoPath,
        prompt: "Reply with exactly this text and nothing else: NOT JSON"
      });
      runtimeRoot = result.runtimeRoot;
      const status = result.status as { usage: { totalTokens: number } };
      assert.equal(result.output, null);
      assert.throws(() => assertMalformedWorkerOutput(result.outputPath), /valid JSON|missing/i);
      assert.ok(status.usage.totalTokens > 0);
    } finally {
      assertUnlockedTree(repoPath);
      if (runtimeRoot) {
        assertUnlockedTree(runtimeRoot);
      }
    }
  }
);
