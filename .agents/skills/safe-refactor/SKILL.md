---
name: safe-refactor
description: Perform evidence-based, minimal, reversible refactors in StudyHub while protecting PostgreSQL data, API compatibility, authorization, PDF versions, quiz results, and student progress. Use for bug fixes, component extraction, service refactors, or performance changes.
---

# StudyHub context

Read `docs/architecture-audit/` when present and verify every finding against the current HEAD. Preserve React/TypeScript/Vite, FastAPI, PostgreSQL/Alembic, existing authentication, PDF versioning, ONNX embeddings, Gemini integration, and existing analytics/adaptive modules unless evidence and user approval justify change. Never assume audit observations are still current.

## Mandatory workflow
1. Inspect relevant source, Git status, existing tests, and dependencies.
2. Report evidence with file paths and distinguish verified, inferred, and untested claims.
3. Present a minimal plan, risks, tests, and rollback; obtain user approval before code changes.
4. After approval, change only the agreed scope; preserve uncommitted work, data, APIs, ACLs, and migration compatibility.
5. Verify with safe tests and report PASS / FAIL / NOT RUN. Stop before the next phase.

Never execute destructive migrations, reset production data, expose secrets, or claim unmeasured improvements.

## Procedure
- Capture `git status`, relevant diffs and baseline tests; never overwrite user changes.
- Reproduce the issue with a failing test where feasible.
- Define invariants: API contract, ACL, document version/citation, quiz attempt, skill evidence, path snapshots, chat history.
- Propose smallest change and rollback; await approval.
- Implement scoped changes and tests, review diff, run targeted and adjacent regression tests.
- For schema changes, write forward/backward migration strategy; never apply to production automatically.

## Acceptance
- Reproduction and regression test pass or limitation documented.
- No unrelated changes; rollback documented; PASS/FAIL/NOT RUN reported.
