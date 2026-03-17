export const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    state TEXT NOT NULL,
    goal TEXT NOT NULL,
    instructions TEXT NOT NULL,
    repo_path TEXT NOT NULL,
    base_commit TEXT NOT NULL,
    task_ref TEXT,
    head_commit TEXT,
    file_scope_json TEXT NOT NULL,
    priority INTEGER NOT NULL,
    urgent INTEGER NOT NULL DEFAULT 0,
    parent_task_id TEXT,
    proposal_id TEXT,
    plan_id TEXT,
    plan_revision_id TEXT,
    tranche_id TEXT,
    worker_pid INTEGER,
    worktree_path TEXT,
    session_id TEXT,
    session_mode TEXT NOT NULL DEFAULT 'start',
    session_state TEXT NOT NULL DEFAULT 'idle',
    resume_parent_session_id TEXT,
    last_checkpoint_at TEXT,
    last_seen_pid INTEGER,
    recovery_status TEXT NOT NULL DEFAULT 'none',
    input_tokens INTEGER NOT NULL DEFAULT 0,
    cached_input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    total_tokens INTEGER NOT NULL DEFAULT 0,
    refresh_count INTEGER NOT NULL DEFAULT 0,
    canon_versions_seen_json TEXT NOT NULL,
    objection_state TEXT NOT NULL DEFAULT 'none',
    instruction_bundle_id TEXT,
    blocking_decision_ids_json TEXT NOT NULL,
    required_verification_json TEXT NOT NULL,
    context_data_json TEXT NOT NULL,
    output_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    terminal_reason TEXT
  );

  CREATE TABLE IF NOT EXISTS proposals (
    id TEXT PRIMARY KEY,
    source_task_id TEXT NOT NULL,
    plan_id TEXT,
    plan_revision_id TEXT,
    tranche_id TEXT,
    repo_path TEXT NOT NULL DEFAULT '',
    task_ref TEXT NOT NULL,
    head_commit TEXT NOT NULL,
    base_commit TEXT NOT NULL,
    changed_files_json TEXT NOT NULL,
    summary TEXT NOT NULL,
    state TEXT NOT NULL,
    approval_status TEXT NOT NULL,
    priority_override INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS review_reports (
    id TEXT PRIMARY KEY,
    proposal_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    verdict TEXT NOT NULL,
    confidence TEXT NOT NULL,
    tests_run_json TEXT NOT NULL,
    assertions_checked_json TEXT NOT NULL,
    blocking_issues_json TEXT NOT NULL,
    recommended_followup_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS merge_batches (
    id TEXT PRIMARY KEY,
    repo_path TEXT NOT NULL,
    proposal_ids_json TEXT NOT NULL,
    proposal_refs_json TEXT NOT NULL,
    target_head TEXT NOT NULL,
    overlap_key TEXT NOT NULL,
    state TEXT NOT NULL,
    wait_started_at TEXT NOT NULL,
    wait_until TEXT NOT NULL,
    trigger_reason TEXT NOT NULL,
    verification_result_json TEXT NOT NULL,
    applied_commit TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS objections (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    agent_role TEXT NOT NULL,
    level TEXT NOT NULL,
    summary TEXT NOT NULL,
    rationale TEXT NOT NULL,
    why_current_direction_is_wrong TEXT NOT NULL,
    proposed_alternative TEXT NOT NULL,
    affected_scope_json TEXT NOT NULL,
    related_refs_json TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    status TEXT NOT NULL,
    manager_disposition TEXT,
    disposition_at TEXT
  );

  CREATE TABLE IF NOT EXISTS task_events (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    details_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS leases (
    scope_key TEXT PRIMARY KEY,
    mode TEXT NOT NULL,
    holder_id TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS canon_versions (
    name TEXT PRIMARY KEY,
    hash TEXT NOT NULL,
    version TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS repo_locks (
    repo_path TEXT PRIMARY KEY,
    holder_task_id TEXT NOT NULL,
    lock_file_path TEXT NOT NULL,
    acquired_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS intakes (
    id TEXT PRIMARY KEY,
    repo_path TEXT NOT NULL,
    brief TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS plans (
    id TEXT PRIMARY KEY,
    intake_id TEXT NOT NULL,
    repo_path TEXT NOT NULL,
    goal TEXT NOT NULL,
    state TEXT NOT NULL,
    current_revision_id TEXT,
    approved_revision_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS plan_revisions (
    id TEXT PRIMARY KEY,
    plan_id TEXT NOT NULL,
    revision_number INTEGER NOT NULL,
    summary TEXT NOT NULL,
    goal TEXT NOT NULL,
    success_criteria_json TEXT NOT NULL,
    scope_boundaries_json TEXT NOT NULL,
    assumptions_json TEXT NOT NULL,
    architecture_direction TEXT NOT NULL,
    risks_json TEXT NOT NULL,
    acceptance_checks_json TEXT NOT NULL,
    budget_policy_json TEXT NOT NULL,
    execution_policy_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    approved_at TEXT
  );

  CREATE TABLE IF NOT EXISTS decision_points (
    id TEXT PRIMARY KEY,
    plan_id TEXT NOT NULL,
    plan_revision_id TEXT,
    related_task_id TEXT,
    related_tranche_id TEXT,
    question TEXT NOT NULL,
    rationale TEXT NOT NULL,
    recommendation TEXT NOT NULL,
    alternatives_json TEXT NOT NULL,
    affected_scope_json TEXT NOT NULL,
    blocking INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    disposition TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS execution_tranches (
    id TEXT PRIMARY KEY,
    plan_id TEXT NOT NULL,
    plan_revision_id TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    repo_path TEXT NOT NULL,
    title TEXT NOT NULL,
    goal TEXT NOT NULL,
    instructions TEXT NOT NULL,
    file_scope_json TEXT NOT NULL,
    required_verification_json TEXT NOT NULL,
    priority INTEGER NOT NULL,
    urgent INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL,
    task_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS instruction_bundles (
    id TEXT PRIMARY KEY,
    role TEXT NOT NULL,
    repo_path TEXT NOT NULL,
    task_id TEXT,
    plan_id TEXT,
    plan_revision_id TEXT,
    sections_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS autonomy_state (
    id TEXT PRIMARY KEY,
    mode TEXT NOT NULL,
    status TEXT NOT NULL,
    plan_id TEXT,
    plan_revision_id TEXT,
    paused_reason TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`;
