import type {
  AutonomyStateRecord,
  DecisionPointRecord,
  ExecutionTrancheRecord,
  IntakeRecord,
  InstructionBundleRecord,
  MergeBatchRecord,
  ObjectionRecord,
  PlanRecord,
  ProposalRecord,
  RepoLockRecord,
  SchedulerStatus,
  TaskRecord
} from "./types.js";
import type { Orchestrator } from "./orchestrator.js";

export interface ControlRoomSnapshot {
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
}

export function buildControlRoomSnapshot(orchestrator: Orchestrator): ControlRoomSnapshot {
  return {
    autonomy: orchestrator.getAutonomyState(),
    scheduler: orchestrator.getSchedulerStatus(),
    intakes: orchestrator.listIntakes(),
    plans: orchestrator.listPlans(),
    decisionPoints: orchestrator.listDecisionPoints(),
    tranches: orchestrator.listExecutionTranches(),
    instructionBundles: orchestrator.listInstructionBundles(),
    tasks: orchestrator.listTasks(),
    proposals: orchestrator.listProposals(),
    objections: orchestrator.listObjections(),
    mergeBatches: orchestrator.listMergeBatches(),
    repoLocks: orchestrator.listRepoLocks(),
    canonDocs: {
      "MISSION.md": orchestrator.canon.readDoc("MISSION.md"),
      "PLAN.md": orchestrator.canon.readDoc("PLAN.md"),
      "DECISIONS.md": orchestrator.canon.readDoc("DECISIONS.md"),
      "ARCHITECTURE.md": orchestrator.canon.readDoc("ARCHITECTURE.md"),
      "GLOSSARY.md": orchestrator.canon.readDoc("GLOSSARY.md")
    }
  };
}
