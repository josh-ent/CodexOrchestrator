import type {
  AutonomyStateRecord,
  DecisionPointRecord,
  ExecutionTrancheRecord,
  IntakeRecord,
  InstructionBundleRecord,
  MergeBatchRecord,
  ObjectionRecord,
  PlanRecord,
  RepoLockRecord,
  ProposalRecord,
  SchedulerStatus,
  TaskRecord
} from "./types.js";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function table(headers: string[], rows: string[][]): string {
  const head = headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("");
  const body = rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("");
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function card(title: string, body: string): string {
  return `<div class="card"><strong>${escapeHtml(title)}</strong><div>${body}</div></div>`;
}

function controlForms(autonomy: AutonomyStateRecord, latestPlan: PlanRecord | null): string {
  const pauseResume = autonomy.status === "executing"
    ? `<form method="post" action="/api/autonomy/pause"><button type="submit">Pause Autonomous Mode</button></form>`
    : `<form method="post" action="/api/autonomy/resume"><button type="submit">Resume Autonomous Mode</button></form>`;
  const makeItSo = latestPlan
    ? `<form method="post" action="/api/plans/${escapeHtml(latestPlan.id)}/make-it-so"><button type="submit">Make It So</button></form>`
    : "";
  return `<div class="controls">${pauseResume}${makeItSo}</div>`;
}

function decisionAction(decision: DecisionPointRecord): string {
  if (decision.status !== "open") {
    return "";
  }
  return `<form method="post" action="/api/decision-points/${escapeHtml(decision.id)}/resolve-decision">
    <input type="hidden" name="disposition" value="Resolved from control room" />
    <input type="hidden" name="reopenAffectedWork" value="true" />
    <button type="submit">Resolve</button>
  </form>`;
}

function objectionAction(objection: ObjectionRecord): string {
  if (objection.status !== "open") {
    return "";
  }
  return `<form method="post" action="/api/objections/${escapeHtml(objection.id)}/resolve">
    <input type="hidden" name="managerDisposition" value="Resolved from control room" />
    <input type="hidden" name="reopenTask" value="true" />
    <button type="submit">Resolve</button>
  </form>`;
}

function renderBundle(bundle: InstructionBundleRecord): string {
  return `<details>
    <summary>${escapeHtml(`${bundle.role} bundle ${bundle.id}`)}</summary>
    ${bundle.sections
      .map(
        (section) =>
          `<details><summary>${escapeHtml(`${section.title} [${section.source}]`)}</summary><pre>${escapeHtml(section.content)}</pre></details>`
      )
      .join("")}
  </details>`;
}

export function renderDashboard(params: {
  autonomy: AutonomyStateRecord;
  scheduler: SchedulerStatus;
  intakes: IntakeRecord[];
  plans: PlanRecord[];
  decisionPoints: DecisionPointRecord[];
  tranches: ExecutionTrancheRecord[];
  instructionBundles: InstructionBundleRecord[];
  tasks: TaskRecord[];
  proposals: ProposalRecord[];
  objections: ObjectionRecord[];
  mergeBatches: MergeBatchRecord[];
  repoLocks: RepoLockRecord[];
  canonDocs: Record<string, string>;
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
  const latestPlan = params.plans[0] ?? null;
  const latestIntake = params.intakes[0] ?? null;
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Codex Orchestrator Control Room</title>
    <style>
      body { font-family: "Iosevka Web", "IBM Plex Mono", monospace; margin: 2rem; background: #f6f1e8; color: #1c1917; }
      h1, h2 { margin-bottom: 0.5rem; }
      .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: 1rem; margin-bottom: 2rem; }
      .card { background: #fffdf8; border: 1px solid #d6d3d1; padding: 1rem; box-shadow: 0 1px 0 rgba(0,0,0,0.04); }
      .controls { display: flex; flex-wrap: wrap; gap: 0.75rem; margin-bottom: 1.5rem; }
      button { font: inherit; padding: 0.5rem 0.8rem; border: 1px solid #a8a29e; background: #fff; cursor: pointer; }
      table { width: 100%; border-collapse: collapse; margin-bottom: 2rem; background: #fff; }
      th, td { text-align: left; padding: 0.5rem; border: 1px solid #e7e5e4; vertical-align: top; }
      th { background: #f5f5f4; }
      code, pre { background: #f5f5f4; padding: 0.1rem 0.25rem; }
      pre { white-space: pre-wrap; padding: 1rem; }
      details { margin-bottom: 1rem; }
    </style>
  </head>
  <body>
    <h1>Codex Orchestrator Control Room</h1>
    ${controlForms(params.autonomy, latestPlan)}
    <div class="cards">
      ${card("Autonomy Mode", escapeHtml(`${params.autonomy.mode}/${params.autonomy.status}`))}
      ${card("Active Plan", escapeHtml(params.autonomy.planId ?? "(none)"))}
      ${card("Paused Reason", escapeHtml(params.autonomy.pausedReason ?? "(none)"))}
      ${card("Current Brief", escapeHtml(latestIntake?.brief ?? "(none)"))}
      ${card("Plan Goal", escapeHtml(latestPlan?.goal ?? "(none)"))}
      ${card("Open Decision Points", String(params.decisionPoints.filter((item) => item.status === "open").length))}
      ${card("Open Objections", String(params.objections.filter((item) => item.status === "open").length))}
      ${card("Instruction Bundles", String(params.instructionBundles.length))}
      ${card("Total Tokens", String(tokenTotals.totalTokens))}
      ${card("Input Tokens", String(tokenTotals.inputTokens))}
      ${card("Cached Input", String(tokenTotals.cachedInputTokens))}
      ${card("Output Tokens", String(tokenTotals.outputTokens))}
      ${card("Normal Capacity", String(params.scheduler.normalCapacity))}
      ${card("Urgent Capacity", String(params.scheduler.urgentCapacity))}
      ${card("Running Normal", String(params.scheduler.runningNormal))}
      ${card("Running Urgent", String(params.scheduler.runningUrgent))}
    </div>
    <h2>Plans</h2>
    ${table(
      ["ID", "State", "Goal", "Current Revision", "Approved Revision", "Updated"],
      params.plans.slice(0, 20).map((plan) => [
        `<code>${escapeHtml(plan.id)}</code>`,
        escapeHtml(plan.state),
        escapeHtml(plan.goal),
        `<code>${escapeHtml(plan.currentRevisionId ?? "")}</code>`,
        `<code>${escapeHtml(plan.approvedRevisionId ?? "")}</code>`,
        escapeHtml(plan.updatedAt)
      ])
    )}
    <h2>Decision Points</h2>
    ${table(
      ["ID", "Plan", "Status", "Blocking", "Question", "Recommendation", "Action"],
      params.decisionPoints.slice(0, 40).map((decision) => [
        `<code>${escapeHtml(decision.id)}</code>`,
        `<code>${escapeHtml(decision.planId)}</code>`,
        escapeHtml(decision.status),
        escapeHtml(String(decision.blocking)),
        escapeHtml(decision.question),
        escapeHtml(decision.recommendation),
        decisionAction(decision)
      ])
    )}
    <h2>Execution Tranches</h2>
    ${table(
      ["ID", "Plan", "State", "Title", "Task", "Goal"],
      params.tranches.slice(0, 40).map((tranche) => [
        `<code>${escapeHtml(tranche.id)}</code>`,
        `<code>${escapeHtml(tranche.planId)}</code>`,
        escapeHtml(tranche.state),
        escapeHtml(tranche.title),
        `<code>${escapeHtml(tranche.taskId ?? "")}</code>`,
        escapeHtml(tranche.goal)
      ])
    )}
    <h2>Tasks</h2>
    ${table(
      ["ID", "Type", "State", "Session", "Plan", "Tranche", "Bundle", "Total Tokens", "Goal"],
      params.tasks.slice(0, 40).map((task) => [
        `<code>${escapeHtml(task.id)}</code>`,
        escapeHtml(task.type),
        escapeHtml(task.state),
        escapeHtml(`${task.sessionMode}/${task.sessionState}`),
        `<code>${escapeHtml(task.planId ?? "")}</code>`,
        `<code>${escapeHtml(task.trancheId ?? "")}</code>`,
        task.instructionBundleId ? `<code>${escapeHtml(task.instructionBundleId)}</code>` : "",
        String(task.totalTokens),
        escapeHtml(task.goal)
      ])
    )}
    <h2>Proposals</h2>
    ${table(
      ["ID", "Plan", "Tranche", "State", "Approval", "Ref"],
      params.proposals.slice(0, 40).map((proposal) => [
        `<code>${escapeHtml(proposal.id)}</code>`,
        `<code>${escapeHtml(proposal.planId ?? "")}</code>`,
        `<code>${escapeHtml(proposal.trancheId ?? "")}</code>`,
        escapeHtml(proposal.state),
        escapeHtml(proposal.approvalStatus),
        `<code>${escapeHtml(proposal.taskRef)}</code>`
      ])
    )}
    <h2>Merge Batches</h2>
    ${table(
      ["ID", "State", "Repo", "Proposals", "Target Head", "Trigger"],
      params.mergeBatches.slice(0, 40).map((batch) => [
        `<code>${escapeHtml(batch.id)}</code>`,
        escapeHtml(batch.state),
        escapeHtml(batch.repoPath),
        escapeHtml(batch.proposalIds.join(", ")),
        `<code>${escapeHtml(batch.targetHead)}</code>`,
        escapeHtml(batch.triggerReason)
      ])
    )}
    <h2>Objections</h2>
    ${table(
      ["ID", "Task", "Level", "Status", "Summary", "Action"],
      params.objections.slice(0, 40).map((objection) => [
        `<code>${escapeHtml(objection.id)}</code>`,
        `<code>${escapeHtml(objection.taskId)}</code>`,
        escapeHtml(objection.level),
        escapeHtml(objection.status),
        escapeHtml(objection.summary),
        objectionAction(objection)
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
    <h2>Canon</h2>
    ${Object.entries(params.canonDocs)
      .map(([name, content]) => `<details><summary>${escapeHtml(name)}</summary><pre>${escapeHtml(content)}</pre></details>`)
      .join("")}
    <h2>Instruction Bundles</h2>
    ${params.instructionBundles.map((bundle) => renderBundle(bundle)).join("") || "<p>(none)</p>"}
  </body>
</html>`;
}
