import fs from "node:fs";
import path from "node:path";
import process from "node:process";

interface FakeEvent {
  type: string;
  payload: Record<string, unknown>;
  timestamp?: string;
}

interface FakeStep {
  holdOpenMs?: number;
  threadId?: string;
  writeFile?: { path: string; content: string };
  events?: FakeEvent[];
  finalOutput?: Record<string, unknown>;
  usage?: {
    input_tokens?: number;
    cached_input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
  };
  exitCode?: number;
}

interface FakeScenario {
  start?: FakeStep;
  resume?: FakeStep;
  bootstrap?: FakeStep;
}

function parseTaskId(prompt: string): string {
  const match = prompt.match(/^Task ID: (.+)$/m);
  if (!match) {
    throw new Error("Missing task id in prompt");
  }
  return match[1]!.trim();
}

function parseTaskType(prompt: string): string {
  const match = prompt.match(/^Task type: (.+)$/m);
  if (!match) {
    throw new Error("Missing task type in prompt");
  }
  return match[1]!.trim();
}

function parseRunMode(prompt: string): "start" | "resume" | "bootstrap" | null {
  const match = prompt.match(/^- Current run mode: (.+)$/m);
  return match ? (match[1]!.trim() as "start" | "resume" | "bootstrap") : null;
}

function parseEventPath(prompt: string): string {
  const match = prompt.match(/^Live event file: (.+)$/m);
  if (!match) {
    throw new Error("Missing event path in prompt");
  }
  return match[1]!.trim();
}

function parseOutputPath(argv: string[]): string {
  const index = argv.indexOf("-o");
  if (index < 0 || !argv[index + 1]) {
    throw new Error("Missing -o output path");
  }
  return argv[index + 1]!;
}

function defaultFinalOutput(taskType: string): Record<string, unknown> {
  const base = {
    summary: `${taskType} completed`,
    doc_change_suggestions: [],
    concerns: [],
    formal_objection: null,
    refreshes: []
  };
  if (taskType === "implement") {
    return {
      ...base,
      acceptance_result: "accepted",
      tests_run: [],
      known_risks: [],
      followups: []
    };
  }
  if (taskType === "review") {
    return {
      ...base,
      verdict: "approve",
      confidence: "high",
      tests_run: [],
      assertions_checked: [],
      blocking_issues: [],
      recommended_followup: []
    };
  }
  return {
    ...base,
    batch_summary: "merge verified",
    proposals_included: [],
    wait_reason: "ready",
    verification_commands: [],
    verification_result: "passed",
    apply_result: "ready",
    conflict_reason: "",
    recommended_followup: []
  };
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function main(): Promise<void> {
  const stdin = await new Promise<string>((resolve) => {
    let value = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      value += chunk;
    });
    process.stdin.on("end", () => resolve(value));
  });

  const argv = process.argv.slice(2);
  const isResume = argv[0] === "exec" && argv[1] === "resume";
  const mode = parseRunMode(stdin) ?? (isResume ? "resume" : "start");
  const providedSessionId = isResume ? argv[2] ?? null : null;
  const outputPath = parseOutputPath(argv);
  const taskId = parseTaskId(stdin);
  const taskType = parseTaskType(stdin);
  const eventPath = parseEventPath(stdin);
  const scenarioDir = process.env.ORCHESTRATOR_FAKE_SCENARIO_DIR;
  const scenarioPath = scenarioDir ? path.join(scenarioDir, `${taskId}.json`) : "";
  const scenario = scenarioPath && fs.existsSync(scenarioPath) ? (JSON.parse(fs.readFileSync(scenarioPath, "utf8")) as FakeScenario) : {};
  const step = (scenario[mode] ?? scenario.start) as FakeStep | undefined;
  const threadId = step?.threadId ?? providedSessionId ?? `${taskId}-session`;

  process.stdout.write(`${JSON.stringify({ type: "thread.started", thread_id: threadId })}\n`);
  process.stdout.write(`${JSON.stringify({ type: "turn.started" })}\n`);

  if (step?.writeFile) {
    fs.mkdirSync(path.dirname(step.writeFile.path), { recursive: true });
    fs.writeFileSync(step.writeFile.path, step.writeFile.content);
  }

  if (step?.events?.length) {
    fs.mkdirSync(path.dirname(eventPath), { recursive: true });
    for (const event of step.events) {
      fs.appendFileSync(eventPath, `${JSON.stringify({ ...event, timestamp: event.timestamp ?? new Date().toISOString() })}\n`);
    }
  }

  if (step?.holdOpenMs) {
    await sleep(step.holdOpenMs);
  }

  fs.writeFileSync(outputPath, JSON.stringify(step?.finalOutput ?? defaultFinalOutput(taskType), null, 2));
  process.stdout.write(
    `${JSON.stringify({
      type: "turn.completed",
      usage: step?.usage ?? { input_tokens: 100, cached_input_tokens: 0, output_tokens: 25, total_tokens: 125 }
    })}\n`
  );
  process.exitCode = step?.exitCode ?? 0;
}

void main().catch((error) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});
