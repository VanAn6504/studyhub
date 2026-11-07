"""Offline evaluation primitives. No model calls, database writes or text logging."""


def source_key(source):
    return (source['document_code'], source['version'], source['pdf_page'])


def evidence_metrics(case, selected, available):
    """Recall measures gold evidence groups, not redundant copies of one page.

    A group can contain alternative pages; all groups are needed for complete
    evidence. An empty gold list denotes an explicitly unsupported question.
    This measures retrieval opportunity, never a model's answer/refusal.
    """
    groups = [{tuple(page) for page in group} for group in case['gold']]
    keys = [source_key(source) for source in selected]
    available_keys = {source_key(source) for source in available}
    ranks = [next((i + 1 for i, key in enumerate(keys) if key in group), None) for group in groups]
    covered = sum(bool(group & available_keys) for group in groups)
    found = sum(rank is not None for rank in ranks)
    first = min((rank for rank in ranks if rank is not None), default=None)
    return {
        'gold_groups': len(groups), 'eligible_gold_groups': covered,
        'gold_ranks': ranks,
        'recall_at_4': found / len(groups) if groups else None,
        'reciprocal_rank': 1 / first if first else (0 if groups else None),
        'complete_evidence': found == len(groups) if groups else None,
        'retrieval_empty': not selected,
    }


def aggregate(rows):
    supported = [row for row in rows if row['gold_groups']]
    eligible = [row for row in supported if row['eligible_gold_groups'] == row['gold_groups']]
    unsupported = [row for row in rows if not row['gold_groups']]
    def mean(items, key):
        return sum(item[key] for item in items) / len(items) if items else None
    return {
        'supported_cases': len(supported), 'fully_eligible_cases': len(eligible),
        'unsupported_cases': len(unsupported),
        'recall_at_4': mean(supported, 'recall_at_4'),
        'mrr_at_4': mean(supported, 'reciprocal_rank'),
        'complete_evidence_rate': mean(supported, 'complete_evidence'),
        'eligible_recall_at_4': mean(eligible, 'recall_at_4'),
        'eligible_complete_evidence_rate': mean(eligible, 'complete_evidence'),
        'unsupported_retrieval_empty_rate': mean(unsupported, 'retrieval_empty'),
        # These require actual reviewed provider responses; don't invent them
        # from a retriever hit or an HTTP contract fixture.
        'false_refusal_rate': None, 'correct_refusal_rate': None,
        'citation_accuracy': None, 'answer_completeness': None,
    }


def aggregate_answer_reviews(rows):
    """Explicit rubric reviews, separate from retrieval/HTTP fixture metrics.

    citation_valid contains a check for each cited excerpt (empty refusals are
    not perfect citations). rubric_scores is a binary, case-specific checklist;
    None means unreviewed, never a passing answer. Review provenance belongs in
    the report; this helper performs arithmetic, not an independent judgment.
    """
    supported = [row for row in rows if row['answerable']]
    unsupported = [row for row in rows if not row['answerable']]
    citations = [valid for row in rows for valid in row['citation_valid']]
    completeness = [sum(row['rubric_scores']) / len(row['rubric_scores'])
                    for row in rows if row.get('rubric_scores')]
    return {
        'calls': len(rows),
        'false_refusal_rate': sum(row['status'] == 'insufficient_sources' for row in supported) / len(supported) if supported else None,
        'correct_refusal_rate': sum(row['status'] == 'insufficient_sources' for row in unsupported) / len(unsupported) if unsupported else None,
        'cited_excerpts': len(citations),
        'citation_literal_accuracy': sum(citations) / len(citations) if citations else None,
        'reviewed_answers': len(completeness),
        'answer_completeness': sum(completeness) / len(completeness) if completeness else None,
    }
