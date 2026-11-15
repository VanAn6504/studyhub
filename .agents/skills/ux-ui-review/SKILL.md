---
name: ux-ui-review
description: Audit and improve StudyHub educational UX/UI for Teacher and Student workspaces, PDF reader, quiz, adaptive learning, analytics and AI chat. Use for interface, responsive design, accessibility, dashboard, or visual cleanup requests.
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
- Inspect existing components/styles/routes and document current flows before proposing changes.
- Present a non-destructive preview and obtain approval before replacing active UI.
- Favor pedagogical hierarchy, readable typography, restrained color, clear primary actions, and minimal unnecessary annotations.
- Preserve state during quiz submission/path refresh, PDF citation navigation, chat drafts, browser back/forward and class changes.
- Verify desktop/mobile widths, keyboard/focus, 200% zoom, loading/empty/error states, and accessibility.
- Refactor one surface at a time; avoid dead buttons, invented backend behavior or large UI dependency swaps.

## Acceptance
- Preview approved; responsive and role-based flows verified; no API or navigation regressions.
