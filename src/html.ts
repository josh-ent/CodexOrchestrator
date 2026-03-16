import type { MergeBatchRecord, ObjectionRecord, ProposalRecord, RepoLockRecord, SchedulerStatus, TaskRecord } from "./types.js";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function table(headers: string[], rows: string[][]): string {
  const head = headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("");
  const body = rows
    .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`)
    .join("");
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

export function renderDashboard(params: {
  scheduler: SchedulerStatus;
  tasks: TaskRecord[];
  proposals: ProposalRecord[];
  objections: ObjectionRecord[];
  mergeBatches: MergeBatchRecord[];
  repoLocks: RepoLockRecord[];
}): string {
  const tokenTotals = params.tasks.reduce(
    (accumulator, task) => ({
      inputTokens: accumulator.inputTokens + task.inputTokens,
      cachedInputTokens: accumulator.cachedInputTokens + task.cachedInputTokens,
      outputTokens: accumulator.outputTokens + task.outputTokens,
      totalTokens: accumulator.totalTokens + task.totalTokens
    }),
    { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, totalTokens: 0 }
  );
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Codex Orchestrator</title>
    <style>
      body { font-family: "Iosevka Web", "IBM Plex Mono", monospace; margin: 2rem; background: #f6f1e8; color: #1c1917; }
      h1, h2 { margin-bottom: 0.5rem; }
      .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); gap: 1rem; margin-bottom: 2rem; }
      .card { background: #fffdf8; border: 1px solid #d6d3d1; padding: 1rem; box-shadow: 0 1px 0 rgba(0,0,0,0.04); }
      table { width: 100%; border-collapse: collapse; margin-bottom: 2rem; background: #fff; }
      th, td { text-align: left; padding: 0.5rem; border: 1px solid #e7e5e4; vertical-align: top; }
      th { background: #f5f5f4; }
      code { background: #f5f5f4; padding: 0.1rem 0.25rem; }
    </style>
  </head>
  <body>
    <h1>Codex Orchestrator</h1>
    <div class="cards">
      <div class="card"><strong>Normal Capacity</strong><div>${params.scheduler.normalCapacity}</div></div>
      <div class="card"><strong>Urgent Capacity</strong><div>${params.scheduler.urgentCapacity}</div></div>
      <div class="card"><strong>Running Normal</strong><div>${params.scheduler.runningNormal}</div></div>
      <div class="card"><strong>Running Urgent</strong><div>${params.scheduler.runningUrgent}</div></div>
      <div class="card"><strong>Total Tokens</strong><div>${tokenTotals.totalTokens}</div></div>
      <div class="card"><strong>Input Tokens</strong><div>${tokenTotals.inputTokens}</div></div>
      <div class="card"><strong>Cached Input</strong><div>${tokenTotals.cachedInputTokens}</div></div>
      <div class="card"><strong>Output Tokens</strong><div>${tokenTotals.outputTokens}</div></div>
    </div>
    <h2>Tasks</h2>
    ${table(
      ["ID", "Type", "State", "Session", "Recovery", "Total Tokens", "Goal", "Ref", "Updated"],
      params.tasks.slice(0, 40).map((task) => [
        `<code>${escapeHtml(task.id)}</code>`,
        escapeHtml(task.type),
        escapeHtml(task.state),
        escapeHtml(`${task.sessionMode}/${task.sessionState}`),
        escapeHtml(task.recoveryStatus),
        String(task.totalTokens),
        escapeHtml(task.goal),
        escapeHtml(task.taskRef ?? ""),
        escapeHtml(task.updatedAt)
      ])
    )}
    <h2>Proposals</h2>
    ${table(
      ["ID", "Source Task", "State", "Approval", "Ref", "Changed Files"],
      params.proposals.slice(0, 40).map((proposal) => [
        `<code>${escapeHtml(proposal.id)}</code>`,
        `<code>${escapeHtml(proposal.sourceTaskId)}</code>`,
        escapeHtml(proposal.state),
        escapeHtml(proposal.approvalStatus),
        `<code>${escapeHtml(proposal.taskRef)}</code>`,
        escapeHtml(proposal.changedFiles.join(", "))
      ])
    )}
    <h2>Merge Batches</h2>
    ${table(
      ["ID", "State", "Repo", "Proposals", "Target Head", "Trigger", "Wait Until"],
      params.mergeBatches.slice(0, 40).map((batch) => [
        `<code>${escapeHtml(batch.id)}</code>`,
        escapeHtml(batch.state),
        escapeHtml(batch.repoPath),
        escapeHtml(batch.proposalIds.join(", ")),
        `<code>${escapeHtml(batch.targetHead)}</code>`,
        escapeHtml(batch.triggerReason),
        escapeHtml(batch.waitUntil)
      ])
    )}
    <h2>Objections</h2>
    ${table(
      ["ID", "Task", "Level", "Status", "Summary", "Disposition"],
      params.objections.slice(0, 40).map((objection) => [
        `<code>${escapeHtml(objection.id)}</code>`,
        `<code>${escapeHtml(objection.taskId)}</code>`,
        escapeHtml(objection.level),
        escapeHtml(objection.status),
        escapeHtml(objection.summary),
        escapeHtml(objection.managerDisposition ?? "")
      ])
    )}
    <h2>Repo Locks</h2>
    ${table(
      ["Repo", "Holder Task", "Acquired"],
      params.repoLocks.slice(0, 40).map((lock) => [
        escapeHtml(lock.repoPath),
        `<code>${escapeHtml(lock.holderTaskId)}</code>`,
        escapeHtml(lock.acquiredAt)
      ])
    )}
  </body>
</html>`;
}
