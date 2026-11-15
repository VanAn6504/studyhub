---
name: adaptive-learning
description: Validate StudyHub skill mastery, question-skill mapping, prerequisite graph, quiz evidence, learning paths, and RAG Skill Tutor handoff. Use for mastery, adaptive recommendations, learning paths, quiz review, or personalized study.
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
- Read current mastery policy and tests; preserve minimum three distinct logical questions, 80% threshold and retake deduplication unless explicitly approved otherwise.
- Validate question/skill/topic/document mappings, publication status, prerequisites and cycles.
- Test insufficient evidence, threshold boundaries, retakes, changed quiz versions, missing resources, path refresh and mastered transitions.
- Keep scoring and path selection deterministic and auditable; LLM can explain and tutor but must not award mastery.
- Verify Tutor handoff passes correct skill, class and authorized document scope.

## Acceptance
- Same evidence yields consistent mastery/path; no duplicate evidence or unauthorized retrieval.
- Student UI distinguishes weak, mastered, and insufficient evidence.
