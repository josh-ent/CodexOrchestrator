import type { MergeBatchRecord, ProposalRecord, TaskRecord } from "./types.js";

export interface WorkerPromptBundle {
  versions: Record<string, string>;
  excerpts: Record<string, string>;
}

export function buildWorkerPrompt(params: {
  task: TaskRecord;
  bundle: WorkerPromptBundle;
  proposal: ProposalRecord | null;
  batch: MergeBatchRecord | null;
  eventPath: string;
}): string {
  const { task, bundle, proposal, batch, eventPath } = params;
  const lines = [
    "You are a Codex worker operating under a local orchestrator.",
    "",
    "Required stance:",
    "- If the current task looks bloated, daft, internally inconsistent, or architecturally wrong, say so clearly.",
    "- Prefer proposing a better path over silently complying.",
    "- If the direction is seriously wrong, raise a formal objection immediately.",
    "",
    `Task ID: ${task.id}`,
    `Task type: ${task.type}`,
    `Goal: ${task.goal}`,
    `Instructions: ${task.instructions || "(none)"}`,
    `Repo path: ${task.repoPath}`,
    `Worktree path: ${task.worktreePath ?? "(to be created)"}`,
    `Base commit: ${task.baseCommit}`,
    `File scope: ${task.fileScope.join(", ") || "(unspecified)"}`,
    `Required verification commands: ${task.requiredVerification.join(" | ") || "(none)"}`,
    `Live event file: ${eventPath}`,
    "",
    "Canonical doc versions:",
    ...Object.entries(bundle.versions).map(([name, version]) => `- ${name}: ${version}`),
    "",
    "Canonical docs:",
    ...Object.entries(bundle.excerpts).flatMap(([name, content]) => [`## ${name}`, content, ""])
  ];

  if (proposal) {
    lines.push(
      "Proposal context:",
      `- Proposal ID: ${proposal.id}`,
      `- Proposal repo: ${proposal.repoPath}`,
      `- Proposal ref: ${proposal.taskRef}`,
      `- Proposal head: ${proposal.headCommit}`,
      `- Changed files: ${proposal.changedFiles.join(", ") || "(none)"}`,
      ""
    );
  }

  if (batch) {
    lines.push(
      "Merge batch context:",
      `- Batch ID: ${batch.id}`,
      `- Proposal refs already merged into this worktree: ${batch.proposalRefs.join(", ")}`,
      `- Target head: ${batch.targetHead}`,
      `- Trigger reason: ${batch.triggerReason}`,
      ""
    );
  }

  if (task.sessionMode !== "start") {
    lines.push(
      "Session continuity:",
      `- Current run mode: ${task.sessionMode}`,
      `- Prior session id: ${task.sessionId ?? "(none)"}`,
      `- Prior checkpoint: ${task.lastCheckpointAt ?? "(none)"}`,
      ""
    );
  }

  lines.push(
    "Live event protocol:",
    "- Append one JSON object per line to the live event file using shell commands when important state changes happen.",
    '- Event shape: {"type":"checkpoint|canon_refresh|concern|formal_objection|progress|session_state","timestamp":"ISO-8601","payload":{...}}',
    "- Required checkpoints: task start, before major architectural changes, before self-refresh, before final completion, and before merge execution.",
    "- If you raise a formal objection, emit the live event first, then stop progressing the task and return the same objection in the final JSON.",
    "",
    "Final response rules:",
    "- Your final message must be a single JSON object and nothing else.",
    "- Include summary, doc_change_suggestions, concerns, formal_objection, and refreshes.",
    "- For implement tasks also include acceptance_result, tests_run, known_risks, and followups.",
    "- For review tasks also include verdict, confidence, tests_run, assertions_checked, blocking_issues, and recommended_followup.",
    "- For merge tasks also include batch_summary, proposals_included, wait_reason, verification_commands, verification_result, apply_result, conflict_reason, and recommended_followup."
  );

  return lines.join("\n");
}
