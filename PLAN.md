# Active Plan

This repository is implementing the first local orchestrator generation.

## Priorities

1. Get daemon, persistence, scheduler, and worktree lifecycle working end to end.
2. Expose the same core capabilities through CLI, HTTP, dashboard, and MCP.
3. Make objections, canon sync, and merge execution first-class.

## Current Direction

- Single-node daemon.
- SQLite WAL persistence.
- `codex exec` worker runtime only.
- Stable branch/head commit handoff between tasks.
- Four canonical docs plus generated canon index.
