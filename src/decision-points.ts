import fs from "node:fs";
import path from "node:path";
import type { OrchestratorDb } from "./db.js";
import { detectDoctrineTensions } from "./instructions.js";
import type { DecisionPointRecord, FormalObjectionPayload } from "./types.js";
import { createId, nowIso } from "./util.js";

export function sanitizeFormalObjectionPayload(payload: FormalObjectionPayload): FormalObjectionPayload {
  const coerceText = (value: unknown): string => {
    if (typeof value === "string") {
      return value;
    }
    if (value === null || value === undefined) {
      return "";
    }
    return typeof value === "object" ? JSON.stringify(value) : String(value);
  };
  const coerceList = (value: unknown): string[] => (Array.isArray(value) ? value.map((item) => coerceText(item)).filter(Boolean) : []);
  return {
    summary: coerceText(payload.summary),
    rationale: coerceText(payload.rationale),
    why_current_direction_is_wrong: coerceText(payload.why_current_direction_is_wrong),
    proposed_alternative: coerceText(payload.proposed_alternative),
    affected_scope: coerceList(payload.affected_scope),
    related_refs: coerceList(payload.related_refs)
  };
}

export function createDecisionIfMissing(
  db: OrchestratorDb,
  params: {
    planId: string | null;
    planRevisionId: string | null;
    relatedTaskId?: string | null;
    relatedTrancheId?: string | null;
    question: string;
    rationale: string;
    recommendation: string;
    affectedScope: string[];
    blocking: boolean;
  }
): DecisionPointRecord | null {
  if (!params.planId) {
    return null;
  }
  const existing = db
    .listDecisionPoints(params.planId)
    .find(
      (decision) =>
        decision.status === "open" &&
        decision.question === params.question &&
        decision.relatedTaskId === (params.relatedTaskId ?? null) &&
        decision.relatedTrancheId === (params.relatedTrancheId ?? null)
    );
  if (existing) {
    return existing;
  }

  const createdAt = nowIso();
  const decision: DecisionPointRecord = {
    id: createId("decision"),
    planId: params.planId,
    planRevisionId: params.planRevisionId,
    relatedTaskId: params.relatedTaskId ?? null,
    relatedTrancheId: params.relatedTrancheId ?? null,
    question: params.question,
    rationale: params.rationale,
    recommendation: params.recommendation,
    alternatives: [],
    affectedScope: params.affectedScope,
    blocking: params.blocking,
    status: "open",
    disposition: null,
    createdAt,
    updatedAt: createdAt
  };
  db.insertDecisionPoint(decision);
  if (decision.blocking && decision.relatedTrancheId) {
    const tranche = db.getExecutionTranche(decision.relatedTrancheId);
    if (tranche) {
      tranche.state = "blocked";
      tranche.updatedAt = nowIso();
      db.updateExecutionTranche(tranche);
    }
  }
  return decision;
}

export function hasOpenBlockingDecision(db: OrchestratorDb, planId: string, trancheId: string | null): boolean {
  return db.listDecisionPoints(planId).some((decision) => {
    if (decision.status !== "open" || !decision.blocking) {
      return false;
    }
    if (!decision.relatedTrancheId) {
      return trancheId === null;
    }
    return decision.relatedTrancheId === trancheId;
  });
}

export function createDoctrineDecisionInputs(
  repoPath: string,
  planId: string,
  planRevisionId: string
): Array<{
  planId: string;
  planRevisionId: string;
  question: string;
  rationale: string;
  recommendation: string;
  affectedScope: string[];
  blocking: false;
}> {
  const targetAgentsPath = path.join(repoPath, "AGENTS.md");
  const targetAgents = fs.existsSync(targetAgentsPath) ? fs.readFileSync(targetAgentsPath, "utf8") : null;
  return detectDoctrineTensions(targetAgents).map((rationale) => ({
    planId,
    planRevisionId,
    question: "Review instruction tension between platform doctrine and target-repo instructions",
    rationale,
    recommendation: "Decide whether the target repo requires an exception or whether the simpler platform doctrine should lead.",
    affectedScope: ["instruction_bundle", "AGENTS.md"],
    blocking: false as const
  }));
}
