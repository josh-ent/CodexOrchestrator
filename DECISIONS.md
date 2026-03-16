# Decisions

## 2026-03-16 - Local-First Single Node

The orchestrator is local-first and single-node in v1.

Reason:
- Simpler operational model.
- Matches the intended use case of 4-5 local workers.

## 2026-03-16 - Stable Git Ref Handoff

Workers hand off via task branch/head commit, not live worktree state or raw diffs.

Reason:
- Durable handoff.
- Better auditability.
- Cleaner downstream review and merge semantics.
