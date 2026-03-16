# Glossary

This file defines the canonical terms used by the orchestrator codebase.

## Core Entities

- `task`
  - A scheduled unit of work owned by the orchestrator.
  - Canonical code type: `TaskRecord`.
  - Valid task types: `implement`, `review`, `merge`.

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
