---
name: production-code-quality
description: "Implement or review scoped React TypeScript and FastAPI PostgreSQL changes in StudyHub with maintainable boundaries, error handling, measured performance and risk-based tests."
---

# Production code quality

Use when implementation or review needs engineering decisions beyond a trivial edit. For a broad cross-project assessment use intelligent-project-audit; for pure visual design use premium-ui-design. Read AGENTS.md once and only the relevant source/tests/contracts.

## Engineering decisions
- Trace component -> request -> route/schema -> service/query -> persisted state. Keep compatible API and observable behavior unless the task requires change. Prefer cohesive functions/modules over a generic layer or SOLID/design-pattern rewrite without demonstrated benefit.
- React: keep a single state owner, stable keys, correct effect cleanup, stale-response guards and explicit save/busy/error states. Memoize only measured expensive work; do not hide effect dependencies or duplicate derived state to silence lint. Preserve the existing router and PDF.js lifecycle.
- FastAPI: validate boundary payloads, bind query values, paginate and whitelist public responses. Keep transactions short; do not hold database locks while calling Gemini. Preserve lock ordering, idempotency/revision checks and rollback/file cleanup.
- PostgreSQL: inspect query shape and indexes before optimization. Avoid N+1, unbounded result sets and loading whole large files. Use EXPLAIN safely when measurements justify it; do not run mutating ANALYZE or production load tests without scope/permission.
- Catch meaningful errors, keep domain conflict distinct from transient failure, return useful recovery guidance and request IDs. Do not expose secrets or swallow exceptions into fake success.
- Use least privilege and resource ownership checks. Invoke security-best-practices for explicitly requested security reviews/secure-by-default help; ordinary work must still preserve security invariants.

## Verification
Choose the smallest existing test that could catch the regression. Add a reproducer for a behavioral bug where useful; do not create tests mirroring code or force full-suite runs. Frontend build already includes type checking. Expand to integration/E2E only when the contract/journey changes. Dependency audits use the existing lockfiles/tools, do not run auto-fix or install upgrades merely to remove every warning. Distinguish environment failure from product failure.

Before delivery inspect the scoped diff for regressions, accidental scope expansion and secrets. Report only actionable review findings with location, trigger and impact; implementation delivery states actual checks and limits. Source review is not a claim of production readiness.
