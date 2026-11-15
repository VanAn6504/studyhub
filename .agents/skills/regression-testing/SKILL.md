---
name: regression-testing
description: Plan and run safe StudyHub regression tests for React, FastAPI, PostgreSQL, PDF versions, quiz/mastery, RAG ACL, analytics and Teacher/Student E2E workflows. Use for testing, validation, verification, bug fixes, or release readiness.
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
- Identify environment, test database isolation, dangerous fixtures/scripts, and Git state before running tests.
- Never run destructive or state-changing tests against production or unknown databases.
- Select unit, integration, API contract, component and E2E tests for affected areas plus adjacent invariants.
- Cover enrollment, teacher approval, PDF upload/publish/revoke/citation, quiz submission, skill mastery/path, tutor scope and teacher reports.
- Include security cases: unauthorized student, cross-class resource, revoked document, prompt injection, CSRF and session isolation.
- Capture exact commands, environment, results and failures; distinguish not run from pass.

## Acceptance
- Reproducible test report with PASS/FAIL/NOT RUN, blockers and rollback readiness.
