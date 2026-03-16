# Architecture

## Core Runtime

- One local daemon owns scheduling, persistence, objections, canon index generation, worktree lifecycle, and worker supervision.
- Workers run through `codex exec`.
- Running tasks use isolated Git worktrees.

## Task Types

- `implement`
- `review`
- `merge`

## Handoff

- Official handoff object: `task_ref` + `head_commit`
- Worktrees are execution contexts only.

## Queueing

- Normal capacity: 4
- Urgent burst slot: +1 for urgent review or merge
- Priority order: review, merge, implement

## Shared Worldview

- Canonical docs: `MISSION.md`, `PLAN.md`, `DECISIONS.md`, `ARCHITECTURE.md`
- Generated metadata: `CANON_INDEX.json`
- Manager owns canonical docs
- Workers may raise concerns or formal objections
