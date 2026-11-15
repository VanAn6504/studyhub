---
name: architecture-review
description: Review StudyHub architecture, module boundaries, API contracts, PostgreSQL schema, authorization, and AS-IS versus TO-BE alignment. Use when asked to audit architecture, design modules, assess tech choices, or review cross-module changes.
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
- Map routes, services, models, background workers, frontend pages and data flows from actual code.
- Trace Teacher/Student authorization through API and database, not only UI guards.
- Examine Course/Class/Topic/Skill/DocumentVersion/Quiz/Chat relations, migrations, and transactional boundaries.
- Compare with seven audit reports without treating them as live truth.
- Recommend KEEP / REFACTOR / REPLACE with evidence, tradeoffs, cost, and migration/rollback.
- Produce AS-IS and TO-BE Mermaid diagrams when requested.

## Acceptance
- Every major claim has a source path; unknowns explicitly marked.
- No unapproved framework/database switch; no source modifications in review mode.
