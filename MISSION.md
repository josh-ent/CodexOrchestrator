# Mission

Build a local-first multi-agent Codex orchestrator that stays small, direct, and auditable.

## Goals

- Coordinate multiple Codex workers safely on one repository.
- Keep manager intent, active plan, architecture, and decisions explicit.
- Let workers challenge poor direction instead of silently implementing it.
- Prefer stable Git refs as handoff objects and isolated worktrees as execution contexts.

## Non-Goals

- Distributed orchestration.
- Remote control planes.
- Heavy workflow frameworks.
- Automatic conflict resolution magic.

## Quality Bar

- Shallow execution paths.
- Small number of concepts.
- Durable audit trail for objections, approvals, and merges.
- Deterministic enough to debug locally.
