import type { SchedulerStatus, TaskRecord } from "./types.js";

export interface SchedulerDecision {
  task: TaskRecord | null;
  useUrgentSlot: boolean;
}

const TYPE_PRIORITY: Record<TaskRecord["type"], number> = {
  review: 3,
  merge: 2,
  implement: 1
};

export function getSchedulerStatus(tasks: TaskRecord[], normalCapacity: number, urgentCapacity: number): SchedulerStatus {
  const runningNormal = tasks.filter((task) => task.state === "running" && !(task.urgent && (task.type === "review" || task.type === "merge"))).length;
  const runningUrgent = tasks.filter((task) => task.state === "running" && task.urgent && (task.type === "review" || task.type === "merge")).length;
  const queuedByType = {
    implement: 0,
    review: 0,
    merge: 0
  };
  for (const task of tasks) {
    if (task.state === "queued") {
      queuedByType[task.type] += 1;
    }
  }
  return { normalCapacity, urgentCapacity, runningNormal, runningUrgent, queuedByType };
}

function compareTasks(a: TaskRecord, b: TaskRecord): number {
  const typeDiff = TYPE_PRIORITY[b.type] - TYPE_PRIORITY[a.type];
  if (typeDiff !== 0) {
    return typeDiff;
  }
  if (a.priority !== b.priority) {
    return b.priority - a.priority;
  }
  return a.createdAt.localeCompare(b.createdAt);
}

export function chooseNextTask(tasks: TaskRecord[], normalCapacity: number, urgentCapacity: number): SchedulerDecision {
  const running = tasks.filter((task) => task.state === "running");
  const queued = tasks.filter((task) => task.state === "queued").sort(compareTasks);
  const normalRunning = running.filter((task) => !(task.urgent && (task.type === "review" || task.type === "merge"))).length;
  const urgentRunning = running.filter((task) => task.urgent && (task.type === "review" || task.type === "merge")).length;

  const urgentCandidate = queued.find((task) => task.urgent && (task.type === "review" || task.type === "merge"));
  if (urgentCandidate && normalRunning + urgentRunning < normalCapacity + urgentCapacity && urgentRunning < urgentCapacity) {
    return { task: urgentCandidate, useUrgentSlot: true };
  }

  if (normalRunning < normalCapacity) {
    return { task: queued[0] ?? null, useUrgentSlot: false };
  }

  return { task: null, useUrgentSlot: false };
}
