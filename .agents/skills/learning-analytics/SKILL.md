---
name: learning-analytics
description: Review StudyHub behavior logs, engagement features, OULAD-trained prediction, SHAP explanations, early warnings, teacher reports, and model validity. Use for analytics, behavior events, risk prediction, reporting, or model evaluation.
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
- Audit event schema, deduplication, timezones, idle-tab behavior, and consent/data minimization.
- Verify feature computation and cutoff: no future information leakage.
- Distinguish OULAD validation, StudyHub observations, and synthetic/demo data.
- Assess calibration, precision/recall, class imbalance and cohort drift only where labels exist; otherwise write evaluation protocol.
- Profile N+1/fan-out queries and GET-side writes before proposing read models, pagination or caching.
- Ensure teacher-only access to class-level learner details; explain risk factors without deterministic claims.

## Acceptance
- Definitions and provenance for each metric; no unverified model claims.
- Query counts/latency compared when optimizing reports; ACL tested.
