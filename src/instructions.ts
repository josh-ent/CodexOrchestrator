import fs from "node:fs";
import path from "node:path";
import type { InstructionBundleRecord, InstructionRole, InstructionSectionRecord } from "./types.js";
import { CANON_FILES } from "./config.js";
import { createId, nowIso } from "./util.js";

const PLATFORM_DOCTRINE_LINES = [
  "Optimise for the simplest correct system, not the cleverest, most extensible, or most fashionable one.",
  "Treat complexity, duplication, stale structure, and speculative abstraction as defects to be removed.",
  "Prefer change in this order: delete, consolidate, simplify, relocate to the correct place, extend existing code where it truly belongs, then add new code when needed.",
  "Write new code freely when that is the cleanest solution; do not contort existing code just to avoid novelty.",
  "Preserve no legacy merely for its own sake: replace wrong designs directly, remove obsolete code, and complete cutovers cleanly.",
  "Keep the repository structurally honest: files, folders, modules, and namespaces should reflect actual responsibilities, and should be split, moved, or renamed promptly when they do not.",
  "Avoid unnecessary layers, wrappers, indirection, speculative hooks, and architecture-for-appearance; prefer direct ownership, shallow call chains, and explicit control flow.",
  "Maintain one canonical terminology system via GLOSSARY.md, and treat terminology changes as migration work across code, schemas, docs, and interfaces rather than local text edits.",
  "Follow useful conventions and consistent naming, but do not preserve bad conventions when replacing them makes the system simpler and clearer.",
  "Always report what changed, what was removed or consolidated, and why the resulting design is simpler."
].join("\n");

const ROLE_RULES: Record<InstructionRole, string[]> = {
  manager: [
    "Turn vague briefs into concrete plans with explicit goals, scope, risks, tranches, and acceptance checks.",
    "Challenge bloated or fashionable plans before delegating work.",
    "Surface doctrine conflicts and unresolved design choices as decision points instead of silently choosing."
  ],
  implement: [
    "Prefer deleting or simplifying structure over layering new abstractions on top of bad design.",
    "When new code is required, write the smallest direct implementation in the module that naturally owns the behavior."
  ],
  review: [
    "Review for bugs, regressions, complexity creep, duplication, structural dishonesty, and terminology drift.",
    "Do not approve changes that are functionally correct but architecturally bloated."
  ],
  merge: [
    "Verify that the integrated result still respects the plan, doctrine, glossary, and merge safety rules before apply.",
    "Surface policy or doctrine violations instead of silently pushing them through."
  ]
};

function readOptionalFile(repoPath: string, name: string): string | null {
  const filePath = path.join(repoPath, name);
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : null;
}

function buildTargetSections(repoPath: string): InstructionSectionRecord[] {
  const sections: InstructionSectionRecord[] = [];
  for (const name of CANON_FILES) {
    const content = readOptionalFile(repoPath, name);
    if (!content) {
      continue;
    }
    sections.push({ title: name, source: "target_canon", content });
  }
  const glossary = readOptionalFile(repoPath, "GLOSSARY.md");
  if (glossary) {
    sections.push({ title: "GLOSSARY.md", source: "target_glossary", content: glossary });
  }
  const agents = readOptionalFile(repoPath, "AGENTS.md");
  if (agents) {
    sections.push({ title: "AGENTS.md", source: "target_agents", content: agents });
  }
  return sections;
}

export function detectDoctrineTensions(targetAgents: string | null): string[] {
  if (!targetAgents) {
    return [];
  }
  const checks: Array<{ marker: RegExp; message: string }> = [
    { marker: /backward|compatib/i, message: "Target instructions emphasize compatibility and may conflict with direct replacement of wrong designs." },
    { marker: /small diff|minimi[sz]e diff/i, message: "Target instructions mention keeping diffs small and may conflict with structural honesty refactors." },
    { marker: /avoid new file|avoid new module/i, message: "Target instructions discourage new code or modules and may conflict with direct correct placement." },
    { marker: /do not rename|do not move/i, message: "Target instructions may resist moving or renaming structurally dishonest modules." }
  ];
  return checks.filter((check) => check.marker.test(targetAgents)).map((check) => check.message);
}

export function buildInstructionBundle(params: {
  orchestratorRepoPath: string;
  repoPath: string;
  role: InstructionRole;
  taskId?: string | null;
  planId?: string | null;
  planRevisionId?: string | null;
  taskContext?: string[];
}): InstructionBundleRecord {
  const sections: InstructionSectionRecord[] = [
    { title: "Platform Doctrine", source: "platform_doctrine", content: PLATFORM_DOCTRINE_LINES },
    { title: `${params.role} role rules`, source: "role_rules", content: ROLE_RULES[params.role].join("\n") }
  ];

  for (const name of CANON_FILES) {
    sections.push({
      title: `Orchestrator ${name}`,
      source: "orchestrator_canon",
      content: fs.readFileSync(path.join(params.orchestratorRepoPath, name), "utf8")
    });
  }

  sections.push(...buildTargetSections(params.repoPath));

  if (params.taskContext && params.taskContext.length > 0) {
    sections.push({
      title: "Task Context",
      source: "task_context",
      content: params.taskContext.join("\n")
    });
  }

  return {
    id: createId("bundle"),
    role: params.role,
    repoPath: params.repoPath,
    taskId: params.taskId ?? null,
    planId: params.planId ?? null,
    planRevisionId: params.planRevisionId ?? null,
    sections,
    createdAt: nowIso()
  };
}
