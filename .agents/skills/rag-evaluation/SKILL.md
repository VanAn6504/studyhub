---
name: rag-evaluation
description: Evaluate and improve StudyHub RAG ingestion, ONNX embeddings, cosine/BM25/RRF retrieval, evidence grounding, citations, Gemini answers, and document ACL. Use for RAG, retrieval, embeddings, chatbot quality, citations, or hallucination issues.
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
- Inspect actual retrieval and ingestion pipeline, including version/status and access filters.
- Check whether cosine thresholds suppress lexical matches before BM25/RRF; measure rather than assume.
- Create a gold set from permissioned, representative documents with reviewed question, answerability, expected version/page/chunks and scope.
- Measure Recall@K, MRR, false refusals, citation accuracy, faithfulness, p50/p95 latency and failure slices; distinguish fixtures from live tests.
- Compare baseline and candidate under identical datasets and conditions. Prefer minimal retrieval fixes before changing models or vector DB.
- Test revoked documents, cross-class access, prompt injection, provider timeout and unsupported questions.

## Acceptance
- Before/after metrics and test provenance documented; no citation/ACL regression.
- Never claim semantic correctness from citation syntax alone or invent live Gemini results.
