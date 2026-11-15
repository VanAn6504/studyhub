# StudyHub — Codex project instructions

Read the relevant `.agents/skills/*/SKILL.md` before performing related work. Choose the most specific skill; combine with `safe-refactor` for implementation and `regression-testing` for verification. When cross-module architecture changes are proposed, also use `architecture-review`.

## Routing
- Architecture, schema, APIs, module boundaries → architecture-review
- Any source change, bug fix, migration → safe-refactor
- RAG, retrieval, Gemini, citation, document indexing → rag-evaluation
- Behavior logs, OULAD, prediction, SHAP, teacher reports → learning-analytics
- Skill mastery, prerequisites, quiz evidence, learning path → adaptive-learning
- UI, UX, PDF reader, dashboard, responsiveness → ux-ui-review
- Tests, E2E, validation, release readiness → regression-testing

## Non-negotiable safeguards
- Preserve existing React/TypeScript/Vite, FastAPI, PostgreSQL/Alembic stack by default.
- Review `docs/architecture-audit/` and verify against current source.
- Inspect Git status and never overwrite uncommitted user changes.
- Plan first; require approval before code changes. Stop after each approved task.
- Do not reset databases, run destructive migrations on production, leak secrets, or modify unrelated files.
- Preserve Teacher/Student authorization, document version/citation, quiz evidence, mastery and learning-path integrity.
- Report file paths, tests PASS/FAIL/NOT RUN, limitations and rollback.
