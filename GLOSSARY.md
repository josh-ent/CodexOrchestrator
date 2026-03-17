# Glossary

This file defines the canonical terms used by the orchestrator codebase.

## Core Entities

- `task`
  - A scheduled unit of work owned by the orchestrator.
  - Canonical code type: `TaskRecord`.
  - Valid task types: `implement`, `review`, `merge`.

- `intake`
  - A persisted vague brief captured before detailed planning.
  - Canonical code type: `IntakeRecord`.

- `plan`
  - A persisted execution plan linked to an intake and repository.
  - Canonical code type: `PlanRecord`.

- `plan revision`
  - An immutable version of a plan used for approval and execution.
  - Canonical code type: `PlanRevisionRecord`.

- `decision point`
  - A persisted question or exception that may block some or all work until disposition.
  - Canonical code type: `DecisionPointRecord`.

- `execution tranche`
  - A planned implementation slice that can launch one orchestrated implement task.
  - Canonical code type: `ExecutionTrancheRecord`.
  - Canonical ordering field: `position`.

- `instruction bundle`
  - The canonical ordered prompt inputs for a manager or worker role.
  - Canonical code type: `InstructionBundleRecord`.

- `budget policy`
  - The token-spend limits applied to a plan and its tasks.
  - Canonical code type: `BudgetPolicy`.

- `proposal`
  - A reviewable change handoff produced by an implement task.
  - Canonical code type: `ProposalRecord`.
  - Official handoff fields: `taskRef`, `headCommit`.

- `merge batch`
  - A scheduled integration unit containing one or more approved proposals for the same repository.
  - Canonical code type: `MergeBatchRecord`.

- `objection`
  - A structured worker challenge to the current direction.
  - Canonical code type: `ObjectionRecord`.
  - Valid levels: `concern`, `formal_objection`.

- `repo lock`
  - The exclusive lock that protects checked-out merge application for one repository.
  - Canonical code type: `RepoLockRecord`.

## Session Terms

- `session`
  - The durable Codex conversation used to execute an implement or review task.
  - Canonical fields: `sessionId`, `sessionMode`, `sessionState`.

- `session mode`
  - How a task enters its current session run.
  - Valid values: `start`, `resume`, `bootstrap`.

- `session state`
  - The current runtime state reported for a session host.
  - Valid values: `idle`, `starting`, `running`, `paused`, `completed`, `failed`.

- `recovery status`
  - The orchestrator's recorded recovery outcome for a task after interruption or restart.
  - Valid values: `none`, `reattached`, `resumed`, `bootstrapped`, `stale`, `failed`.

- `token usage`
  - The recorded token consumption for a task run.
  - Canonical fields: `inputTokens`, `cachedInputTokens`, `outputTokens`, `totalTokens`.

- `autonomous mode`
  - The orchestrator execution mode that continues from an approved plan with exceptions-only pauses.
  - Canonical code type: `AutonomyStateRecord`.
  - Valid modes: `manual`, `autonomous`.

## State Terms

- `task state`
  - The scheduler lifecycle state for a task.
  - Valid values: `queued`, `waiting`, `running`, `succeeded`, `failed`, `cancelled`, `stale`.

- `proposal state`
  - The lifecycle state for a proposal.
  - Valid values: `draft`, `under_review`, `approved`, `merge_waiting`, `merging`, `applied`, `rejected`, `conflicted`, `superseded`.

- `merge batch state`
  - The lifecycle state for a merge batch.
  - Valid values: `waiting`, `ready`, `verifying`, `applying`, `applied`, `conflicted`, `abandoned`.

- `plan state`
  - The lifecycle state for a plan.
  - Valid values: `draft`, `approved`, `executing`, `paused`, `completed`, `aborted`.

- `decision point state`
  - The lifecycle state for a decision point.
  - Valid values: `open`, `resolved`, `overruled`.

- `execution tranche state`
  - The lifecycle state for an execution tranche.
  - Valid values: `planned`, `queued`, `running`, `blocked`, `completed`, `failed`, `cancelled`.

- `autonomy state`
  - The high-level execution state for autonomous mode.
  - Valid values: `idle`, `planning`, `executing`, `paused`, `completed`.

## Canonical Handoff And Challenge Terms

- `taskRef`
  - The branch name recorded as the proposal handoff for a completed implement task.

- `headCommit`
  - The exact commit hash recorded as the canonical code handoff.

- `formal_objection`
  - The blocking objection event and output field that pauses only the raising task until manager disposition.

- `canon`
  - The manager-owned project documents that define mission, plan, decisions, and architecture.

- `canon refresh`
  - A worker event showing that canon versions were re-read and reassessed during task execution.

- `platform doctrine`
  - The built-in engineering doctrine derived from this repository’s `AGENTS.md` and injected into orchestrated prompts.
