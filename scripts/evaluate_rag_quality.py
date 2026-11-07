"""Read-only, local-embedding RAG audit. NEVER calls Gemini.

Run with backend/.venv/Scripts/python.exe scripts/evaluate_rag_quality.py
  --output .local/rag-quality/comparison.json
  [--baseline-module .local/rag-quality/baseline_retrieval.py]

Sources for both algorithms come from one REPEATABLE READ, READ ONLY snapshot.
Output is metadata/hashes/ranks only, not passages, responses, accounts or keys.
Gold references are local PDF 1-based pages, scoped to course/document/version.
"""
import argparse
import hashlib
import importlib.util
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app import rag_retrieval
from app.config import get_settings
from app.db import get_engine
from app.local_embeddings import get_encoder
from app.models import Course
from app.rag import current_sources
from app.rag_evaluation import aggregate, evidence_metrics, source_key


def evaluate(cases, corpora, settings, algorithms):
    output = {}
    for name, module in algorithms.items():
        rows = []
        for case in cases:
            sources = corpora[case['course']]
            selected = module.retrieve_hybrid(settings, case['question'], iter(sources))
            row = {'id': case['id'], 'course': case['course'], 'provenance': case['provenance'],
                   **evidence_metrics(case, selected, sources)}
            row['selected'] = [dict(document=s['document_code'], version=s['version'],
                                    page=s['pdf_page'], chunk_index=s['chunk_index'],
                                    chunk=s['id'], source_hash=s['source_hash']) for s in selected]
            # Diagnostic metadata only: all gold chunks, including ones the
            # final budget missed. Scores never imply answer correctness.
            gold_keys = {tuple(page) for group in case['gold'] for page in group}
            vector = np.asarray(module.get_encoder(settings).encode([case['question']], query=True)[0], dtype=np.float32)
            scored = sorted(((float(np.asarray(s['embedding'], dtype=np.float32) @ vector), s)
                             for s in sources if s['embedding']), key=lambda pair: (-pair[0], pair[1]['id']))
            lexical = module.retrieve(case['question'], sources)
            row['gold_diagnostics'] = [
                {'document': s['document_code'], 'version': s['version'], 'page': s['pdf_page'],
                 'chunk_index': s['chunk_index'], 'chunk': s['id'], 'chars': len(s['text']),
                 'flags': s['flags'], 'extraction_method': s['extraction_method'],
                 'cosine': cosine, 'passes_cosine_gate': cosine >= .72,
                 'semantic_rank_all_eligible': index + 1,
                 'bm25_standalone_top4_rank': next((i + 1 for i, t in enumerate(lexical) if t['id'] == s['id']), None),
                 'query_overlap': sorted(set(module.tokens(case['question'])) & set(module.tokens(s['text']))),
                 'final_rank': next((i + 1 for i, t in enumerate(selected) if t['id'] == s['id']), None)}
                for index, (cosine, s) in enumerate(scored) if source_key(s) in gold_keys]
            rows.append(row)
        output[name] = {
            'implementation_sha256': hashlib.sha256(Path(module.__file__).read_bytes()).hexdigest(),
            'summary': aggregate(rows),
            'by_provenance': {p: aggregate([r for r in rows if r['provenance'] == p])
                              for p in sorted({r['provenance'] for r in rows})},
            'cases': rows,
        }
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cases', type=Path, default=ROOT / 'content/rag_quality_cases.json')
    parser.add_argument('--baseline-module', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    data = json.loads(args.cases.read_text(encoding='utf-8-sig'))
    if data['schema_version'] != 1:
        raise SystemExit('Unsupported case schema')
    cases = data['cases']
    algorithms = {'current': rag_retrieval}
    if args.baseline_module:
        spec = importlib.util.spec_from_file_location('baseline_retrieval', args.baseline_module)
        baseline = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(baseline)
        algorithms = {'baseline': baseline, **algorithms}
    settings = get_settings()
    encoder = get_encoder(settings)
    # Reuse exact query vectors across variants. No source re-embedding or writes.
    vectors = {}
    class CachedEncoder:
        code = encoder.code
        def encode(self, values, query=False):
            if not query:
                raise ValueError('Audit must not re-embed passages')
            return [vectors.setdefault(value, encoder.encode([value], query=True)[0])
                    if value not in vectors else vectors[value] for value in values]
    for module in algorithms.values():
        module.get_encoder = lambda _: CachedEncoder()
    with Session(get_engine()) as db:
        db.execute(text('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY'))
        corpora = {}
        for code in sorted({case['course'] for case in cases}):
            course_id = db.scalar(select(Course.id).where(Course.code == code))
            corpora[code] = list(current_sources(db, course_id)) if course_id else []
        manifest = {}
        for code, sources in corpora.items():
            # Hash stable content/eligibility identity, without serializing corpus.
            identifiers = sorted((s['id'], s['source_hash'], s['embedding_code'], source_key(s)) for s in sources)
            manifest[code] = {'authorized_chunks': len(sources),
                              'corpus_sha256': hashlib.sha256(json.dumps(identifiers).encode()).hexdigest()}
        results = evaluate(cases, corpora, settings, algorithms)
    report = {'created_at': datetime.now(timezone.utc).isoformat(), 'mode': 'read_only_retrieval_no_gemini',
              'cases_sha256': hashlib.sha256(args.cases.read_bytes()).hexdigest(),
              'encoder': encoder.code, 'corpora': manifest, 'results': results}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({name: result['summary'] for name, result in results.items()}, indent=2))


if __name__ == '__main__':
    main()
