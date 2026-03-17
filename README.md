# Codex Orchestrator

Codex Orchestrator is a local-first multi-agent task runner for Codex.

It exists to let one manager agent coordinate several worker sessions against one or more local Git repositories without turning the workflow into chaos.

The normal operating model is still:
- a human sits in an interactive Codex session
- that manager session uses MCP to steer the orchestrator
- the orchestrator handles delegation, review, merge, canon, recovery, and budget tracking

The orchestrator now also has an `autonomous mode`:
- the human and manager collaborate on a plan
- the human approves that plan with `Make it so`
- the orchestrator advances approved tranches with exceptions-only pauses

It gives you:
- a daemon that owns scheduling, persistence, worktrees, merge execution, and recovery state
- a CLI for humans
- an HTTP API plus a control-room dashboard
- an MCP server for manager agents
- stable Git handoff through `taskRef` and `headCommit`
- shared project canon through `MISSION.md`, `PLAN.md`, `DECISIONS.md`, `ARCHITECTURE.md`, and generated `CANON_INDEX.json`
- objection handling, so workers can challenge bad direction instead of blindly carrying it out
- persisted planning through `intake`, `plan`, `plan revision`, `decision point`, and `execution tranche`
- built-in platform doctrine derived from this repository's `AGENTS.md`
- token budgets and autonomous execution guards

This is a local development tool. It is not a hosted service, not a distributed orchestrator, and not a production CI system.

## What The Project Is For

Use this project when you want Codex to work on a codebase in a more structured way than “one prompt, one session, one diff”.

Typical use:
- create an `implement` task against a repo
- let the worker produce a reviewable `proposal`
- run a `review` task against that proposal
- approve the proposal
- let a `merge` task verify and apply the result

Autonomous use:
- create an `intake` from a vague brief
- create or revise a `plan`
- review the control room, canon, and decision points
- approve the plan with `Make it so`
- let the orchestrator drive tranches through implement, review, and merge

The orchestrator keeps:
- task state
- session state
- token usage
- plan state
- decision points
- instruction bundles
- objections
- merge batches
- repo locks
- task events

## What You Need Before You Start

You need all of these installed and working on your machine:

1. `Node.js 24` or newer
2. `npm`
3. `git`
4. `codex` CLI on your `PATH`
5. a working Codex login/auth setup for that CLI

Check them like this:

```bash
node --version
npm --version
git --version
codex --version
```

If `codex --version` fails, stop there and fix that first. The orchestrator cannot do anything useful without the Codex CLI.

## Repository Layout

Important files and folders:

- `src/cli.ts`
  Human CLI entrypoint.
- `src/http.ts`
  HTTP API and dashboard server.
- `src/mcp-server.ts`
  MCP server entrypoint.
- `src/orchestrator.ts`
  Core orchestration runtime.
- `src/session-host.ts`
  Session host that runs and monitors Codex sessions.
- `MISSION.md`, `PLAN.md`, `DECISIONS.md`, `ARCHITECTURE.md`
  Manager-owned canon.
- `CANON_INDEX.json`
  Generated canon version metadata.
- `.orchestrator/`
  Runtime data written by the daemon.

## Install

From the repository root:

```bash
npm install
npm run build
```

That produces the runnable JavaScript in `dist/`.

## Configuration

The daemon works with sensible defaults, but you should understand them.

### Default Behavior

By default the daemon:
- stores runtime data in `.orchestrator/`
- listens on `127.0.0.1:4318`
- allows task repos inside:
  - the orchestrator repo itself
  - the parent directory of the orchestrator repo
- runs up to `4` normal workers
- allows `1` extra urgent worker for urgent `review` or `merge` work

### Environment Variables

You can override behavior with these environment variables:

- `ORCHESTRATOR_HOST`
  HTTP bind host. Default: `127.0.0.1`
- `ORCHESTRATOR_PORT`
  HTTP port. Default: `4318`
- `ORCHESTRATOR_ALLOWED_REPO_ROOTS`
  Colon-separated list of allowed repo roots
- `ORCHESTRATOR_NORMAL_CAPACITY`
  Normal worker capacity. Default: `4`
- `ORCHESTRATOR_URGENT_CAPACITY`
  Urgent burst capacity. Default: `1`
- `ORCHESTRATOR_MERGE_WAIT_MS`
  Merge-batch wait window in milliseconds. Default: `300000`
- `ORCHESTRATOR_MERGE_BATCH_COUNT`
  Overlap count that triggers early merge batching. Default: `2`
- `ORCHESTRATOR_OBJECTION_SLA_MS`
  Formal objection response SLA in milliseconds. Default: `600000`
- `ORCHESTRATOR_WORKER_COMMAND`
  Worker executable. Default: `codex`
- `ORCHESTRATOR_WORKER_ARGS_JSON`
  Extra JSON array of arguments to prepend before the Codex subcommand

Example:

```bash
export ORCHESTRATOR_PORT=4500
export ORCHESTRATOR_ALLOWED_REPO_ROOTS="/home/you/source:/home/you/scratch"
```

## Bring It Up

### 1. Build The Project

```bash
npm install
npm run build
```

### 2. Start The Daemon

From the repository root:

```bash
npm start
```

That runs:

```bash
node dist/src/cli.js daemon start
```

If it starts correctly, you should see something like:

```text
daemon listening on http://127.0.0.1:4318
```

Leave that process running.

### 3. Open The Dashboard

In your browser:

```text
http://127.0.0.1:4318/
```

You should see a control room with:
- autonomy mode and plan state
- current brief
- current plan and plan revision
- open decision points
- scheduler capacity
- running counts
- token totals
- active tranches
- task table
- proposals
- merge batches
- objections
- repo locks

### 4. Confirm The Daemon Is Alive

In another terminal:

```bash
node dist/src/cli.js daemon status
```

Expected result:

```json
{
  "ok": true
}
```

## First Real Use

The simplest way to prove the system works is to run one implement task.

Assume you want the orchestrator to work on `/home/you/source/my-app`.

### 1. Submit An Implement Task

```bash
node dist/src/cli.js task submit implement /home/you/source/my-app "Add a health check endpoint"
```

That creates a `task`.

### 2. List Tasks

```bash
node dist/src/cli.js task list
```

### 3. Inspect One Task

```bash
node dist/src/cli.js task show <task-id>
```

Look for fields like:
- `state`
- `sessionId`
- `sessionMode`
- `sessionState`
- `recoveryStatus`
- `taskRef`
- `headCommit`
- token usage fields

### 4. Watch The Dashboard

The dashboard is usually the easiest way to understand what is happening.

As work progresses you should see:
- the task enter `running`
- token usage start accumulating
- a `proposal` appear when an implement task succeeds

## Normal Workflow

The normal lifecycle is:

1. create an `implement` task
2. wait for it to produce a `proposal`
3. create a `review` task for that proposal
4. approve the proposal
5. let the `merge` task verify and apply it

### Submit Implement Task

```bash
node dist/src/cli.js task submit implement /path/to/repo "Implement feature X"
```

### List Proposals

```bash
node dist/src/cli.js proposal list
```

### Inspect A Proposal

```bash
node dist/src/cli.js proposal show <proposal-id>
```

### Request Review

```bash
node dist/src/cli.js review request <proposal-id> "Review this proposal for correctness and unnecessary complexity"
```

### Approve Proposal

```bash
node dist/src/cli.js proposal approve <proposal-id>
```

Once approved, the orchestrator can create a `merge batch` and run merge verification/apply.

### Inspect Merge Batches

```bash
node dist/src/cli.js merge list
```

### Force A Merge Batch Immediately

```bash
node dist/src/cli.js merge force <merge-batch-id>
```

## Autonomous Workflow

Autonomous mode is additive. It does not replace the normal MCP-managed workflow.

The usual sequence is:

1. capture an `intake`
2. draft a `plan`
3. review or revise the generated `plan revision`
4. resolve any blocking `decision point`
5. approve the plan with `Make it so`
6. let the orchestrator advance tranches in plan order

### Create An Intake

```bash
node dist/src/cli.js intake create /path/to/repo "Build a simple internal admin tool from this vague brief"
```

### List Intakes

```bash
node dist/src/cli.js intake list
```

### Create A Plan

Create a JSON file such as `plan.json`:

```json
{
  "intakeId": "intake_...",
  "goal": "Ship the first admin-tool slice",
  "summary": "Initial autonomous plan",
  "successCriteria": ["A working route exists", "Tests pass"],
  "scopeBoundaries": ["No auth provider work yet"],
  "architectureDirection": "Prefer direct code in the natural module",
  "tranches": [
    {
      "title": "First slice",
      "goal": "Implement the first route",
      "fileScope": ["src/routes/**", "tests/routes/**"]
    }
  ]
}
```

Then create the plan:

```bash
node dist/src/cli.js plan create plan.json
```

### Show A Plan

```bash
node dist/src/cli.js plan show <plan-id>
```

### Revise A Plan

```bash
node dist/src/cli.js plan revise <plan-id> revised-plan.json
```

### Approve With Make It So

```bash
node dist/src/cli.js plan make-it-so <plan-id> <plan-revision-id>
```

### Inspect And Resolve Decision Points

```bash
node dist/src/cli.js decision list [plan-id]
node dist/src/cli.js decision show <decision-id>
node dist/src/cli.js decision resolve <decision-id> "Use the direct design and continue"
```

### Pause Or Resume Autonomous Mode

```bash
node dist/src/cli.js autonomy show
node dist/src/cli.js autonomy pause "Stopping for manual inspection"
node dist/src/cli.js autonomy resume
```

## Handling Objections

Workers can raise:
- `concern`
- `formal_objection`

A `formal_objection` pauses only the raising task until you resolve it.

### List Objections

```bash
node dist/src/cli.js objection list
```

### Show One Objection

```bash
node dist/src/cli.js objection show <objection-id>
```

### Resolve An Objection

```bash
node dist/src/cli.js objection resolve <objection-id> "Agreed. Reduce scope and avoid adding a new abstraction layer."
```

By default the CLI resolves the objection and reopens the task.

Decision points are broader than objections. They can also come from:
- planning gaps
- review findings
- merge verification
- budget or policy breaches

Blocking decision points can pause autonomous mode or a specific tranche.

## Session And Recovery Operations

Tasks are backed by Codex `session`s.

Useful commands:

### Show Session State

```bash
node dist/src/cli.js task session <task-id>
```

### Resume A Task

```bash
node dist/src/cli.js task resume <task-id>
```

### Bootstrap A Replacement Session

```bash
node dist/src/cli.js task fork <task-id>
```

### Show Recovery State

```bash
node dist/src/cli.js recovery show
```

## Canon And Shared Worldview

The orchestrator expects the manager to keep the project canon current.

The canon files are:
- `MISSION.md`
- `PLAN.md`
- `DECISIONS.md`
- `ARCHITECTURE.md`
- `GLOSSARY.md`

Generated metadata:
- `CANON_INDEX.json`

Workers read canon and may emit canon refresh events while running.

The orchestrator also injects a built-in platform doctrine derived from this repository's `AGENTS.md`. That doctrine is always present in orchestrated manager, implement, review, and merge prompts, even when the target repo has its own local `AGENTS.md`.

To inspect the current canon versions:

```bash
node dist/src/cli.js canon versions
```

## Dashboard

The dashboard is intentionally simple.

Open:

```text
http://127.0.0.1:4318/
```

It shows:
- autonomy mode and current plan
- current brief
- decision points and objections
- scheduler capacity and running counts
- token totals
- active tranches
- recent tasks
- proposals
- merge batches
- objections
- repo locks

If you are worried about spend, this is the first place to look. Token accounting is aggregated there.

## MCP Server

If you want another agent to control the orchestrator through MCP, start the daemon first, then run:

```bash
npm run mcp-server
```

That starts the stdio MCP server.

Exposed MCP tools include:
- `create_intake`
- `list_intakes`
- `create_plan`
- `list_plans`
- `get_plan`
- `create_plan_revision`
- `make_it_so`
- `list_decision_points`
- `get_decision_point`
- `resolve_decision_point`
- `get_autonomy_state`
- `pause_autonomy`
- `resume_autonomy`
- `get_instruction_bundle`
- `build_manager_bundle`
- `create_task`
- `list_tasks`
- `get_task`
- `get_session_state`
- `resume_task`
- `fork_task`
- `list_proposals`
- `approve_proposal`
- `list_objections`
- `get_objection`
- `resolve_objection`
- `get_canon_versions`
- `get_scheduler_status`
- `list_repo_locks`
- `get_recovery_status`

Important: the MCP server talks to the daemon over HTTP. If the daemon is not running first, the MCP server will not be useful.

## HTTP API

The daemon also exposes a plain local HTTP API.

Useful endpoints:
- `GET /`
  Control room
- `GET /api/health`
  Health check
- `GET /api/autonomy`
  Autonomous mode state
- `POST /api/autonomy/pause`
  Pause autonomous mode
- `POST /api/autonomy/resume`
  Resume autonomous mode
- `GET /api/intakes`
  List intakes
- `POST /api/intakes`
  Create intake
- `GET /api/plans`
  List plans
- `POST /api/plans`
  Create plan
- `GET /api/plans/:id`
  Show plan with revisions, tranches, and decision points
- `POST /api/plans/:id/revisions`
  Create plan revision
- `POST /api/plans/:id/make-it-so`
  Approve plan revision and enter autonomous mode
- `GET /api/decision-points`
  List decision points
- `POST /api/decision-points`
  Create decision point
- `GET /api/decision-points/:id`
  Show decision point
- `POST /api/decision-points/:id/resolve-decision`
  Resolve decision point
- `GET /api/instruction-bundles?id=<bundle-id>`
  Show one instruction bundle
- `GET /api/manager-bundle?repoPath=<repo-path>`
  Build the manager instruction bundle for a repo
- `GET /api/tasks`
  List tasks
- `POST /api/tasks`
  Create task
- `GET /api/proposals`
  List proposals
- `POST /api/proposals/:id/approve`
  Approve proposal
- `GET /api/objections`
  List objections
- `POST /api/objections/:id/resolve`
  Resolve objection
- `GET /api/scheduler`
  Scheduler state
- `GET /api/repo-locks`
  Repo lock state
- `GET /api/recovery`
  Recovery state

This API is local-only by design. There is no auth layer here.

## Runtime Files

The daemon writes state into `.orchestrator/`.

You will see directories like:
- `.orchestrator/orchestrator.sqlite`
- `.orchestrator/runtime/`
- `.orchestrator/worktrees/`
- `.orchestrator/logs/`
- `.orchestrator/locks/`

What they are for:
- `orchestrator.sqlite`
  Main SQLite database
- `runtime/`
  Session host status, events, and last message files
- `worktrees/`
  Task worktrees
- `logs/`
  Worker logs
- `locks/`
  Repo lock metadata

Do not casually delete `.orchestrator/` while the daemon is running.

## Running Tests

Build first:

```bash
npm run build
```

Run the deterministic suite:

```bash
npm test
```

Run the full suite including live Codex-backed tests once:

```bash
ORCHESTRATOR_RUN_LIVE_CLI_TESTS=1 node --test --test-concurrency=1 dist/tests/**/*.test.js
```

That serializes the live tests so they do not all run at once and burn through tokens unnecessarily.

## Troubleshooting

### The daemon will not start

Check:
- you ran `npm run build`
- port `4318` is free, or set `ORCHESTRATOR_PORT`
- your Node version is `24+`

### Tasks fail immediately

Check:
- `codex` is installed
- the CLI is authenticated
- the target repo is inside `ORCHESTRATOR_ALLOWED_REPO_ROOTS`

### The MCP server appears dead

Check:
- the daemon is running first
- the MCP client is launching `npm run mcp-server` from this repo root

### A task repo is rejected

That usually means the repo path is outside the allowed roots.

Set:

```bash
export ORCHESTRATOR_ALLOWED_REPO_ROOTS="/path/one:/path/two"
```

Then restart the daemon.

### The dashboard loads but nothing happens

Check:
- you actually submitted a task
- the target repo is a real Git repo
- `codex` can run in your shell

### I want to inspect artifacts after tests

The tests keep temp files for inspection, but they are supposed to release locks and worker processes. If a temp tree is unwritable or still looks live after a test, that is a bug.

## Minimal Quickstart

If you want the absolute shortest path:

```bash
npm install
npm run build
npm start
```

Then in a second terminal:

```bash
node dist/src/cli.js daemon status
node dist/src/cli.js task submit implement /path/to/repo "Make a small safe change"
node dist/src/cli.js task list
node dist/src/cli.js proposal list
```

And in a browser:

```text
http://127.0.0.1:4318/
```

That is enough to prove the system is up and working.
