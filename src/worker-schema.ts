import fs from "node:fs";
import path from "node:path";
import type { TaskType } from "./types.js";

function baseSchema() {
  return {
    type: "object",
    required: ["summary", "doc_change_suggestions", "concerns", "formal_objection", "refreshes"],
    additionalProperties: false,
    properties: {
      summary: { type: "string" },
      doc_change_suggestions: { type: "array", items: { type: "string" } },
      concerns: { type: "array", items: { type: "string" } },
      formal_objection: {
        anyOf: [
          { type: "null" },
          {
            type: "object",
            additionalProperties: false,
            required: [
              "summary",
              "rationale",
              "why_current_direction_is_wrong",
              "proposed_alternative",
              "affected_scope",
              "related_refs"
            ],
            properties: {
              summary: { type: "string" },
              rationale: { type: "string" },
              why_current_direction_is_wrong: { type: "string" },
              proposed_alternative: { type: "string" },
              affected_scope: { type: "array", items: { type: "string" } },
              related_refs: { type: "array", items: { type: "string" } }
            }
          }
        ]
      },
      refreshes: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["from_head", "to_head", "reason", "actions"],
          properties: {
            from_head: { type: "string" },
            to_head: { type: "string" },
            reason: { type: "string" },
            actions: { type: "array", items: { type: "string" } }
          }
        }
      }
    }
  };
}

function implementSchema() {
  return {
    ...baseSchema(),
    required: [...baseSchema().required, "acceptance_result", "tests_run", "known_risks", "followups"],
    properties: {
      ...baseSchema().properties,
      acceptance_result: { type: "string" },
      tests_run: { type: "array", items: { type: "string" } },
      known_risks: { type: "array", items: { type: "string" } },
      followups: { type: "array", items: { type: "string" } }
    }
  };
}

function reviewSchema() {
  return {
    ...baseSchema(),
    required: [...baseSchema().required, "verdict", "confidence", "tests_run", "assertions_checked", "blocking_issues", "recommended_followup"],
    properties: {
      ...baseSchema().properties,
      verdict: { enum: ["approve", "reject", "needs_changes"] },
      confidence: { enum: ["low", "medium", "high"] },
      tests_run: { type: "array", items: { type: "string" } },
      assertions_checked: { type: "array", items: { type: "string" } },
      blocking_issues: { type: "array", items: { type: "string" } },
      recommended_followup: { type: "array", items: { type: "string" } }
    }
  };
}

function mergeSchema() {
  return {
    ...baseSchema(),
    required: [
      ...baseSchema().required,
      "batch_summary",
      "proposals_included",
      "wait_reason",
      "verification_commands",
      "verification_result",
      "apply_result",
      "conflict_reason",
      "recommended_followup"
    ],
    properties: {
      ...baseSchema().properties,
      batch_summary: { type: "string" },
      proposals_included: { type: "array", items: { type: "string" } },
      wait_reason: { type: "string" },
      verification_commands: { type: "array", items: { type: "string" } },
      verification_result: { type: "string" },
      apply_result: { type: "string" },
      conflict_reason: { type: "string" },
      recommended_followup: { type: "array", items: { type: "string" } }
    }
  };
}

export function ensureWorkerSchema(root: string, type: TaskType): string {
  fs.mkdirSync(root, { recursive: true });
  const filePath = path.join(root, `${type}.schema.json`);
  const schema = type === "implement" ? implementSchema() : type === "review" ? reviewSchema() : mergeSchema();
  fs.writeFileSync(filePath, JSON.stringify(schema, null, 2));
  return filePath;
}
