"""Local BM25 baseline with accent folding and explicit Vietnamese query expansion."""
import math
import re
import unicodedata
from collections import Counter

import numpy as np

from app.local_embeddings import get_encoder, unavailable

STOP = set('la gi co va cua tu trong voi cho nao the nhu nhung mot cac ve hay toi ban xin nay de khi ra duoc khong thi at the a an in of to is are how what where and or from this do does please'.split())
EXPANSIONS = {
    'thu muc': 'directory folder', 'vai tro': 'purpose contains directory',
    'khac nhau': 'horizontal vertical', 'kich thuoc': 'size constraints dimensions',
    'ngang': 'horizontal', 'doc': 'vertical', 'cha': 'parent',
}
TECHNICAL = set('lib row column layoutbuilder sqlite methodchannel isolate listview gridview'.split())
SEMANTIC_CONTEXT_SLOTS = 2
REQUEST_WORDS = set('explain describe define compare summarize list why which giai thich trinh bay tom tat biet'.split())


def literal_query_anchors(question):
    anchors = set(tokens(question)) & TECHNICAL
    anchors.update(normalize(t) for t in re.findall(r'\b[A-Za-z]+(?:[A-Z][a-z]+)+\b', question))
    return anchors


def query_anchors(question):
    """Named APIs, acronyms and numbered identifiers need literal evidence.

    E5 similarity alone can be high for an unrelated technical subject. PDF is
    a presentation format in the question, not a required subject of the text.
    Keep ordinary language free to match semantic paraphrases.
    """
    anchors = literal_query_anchors(question)
    anchors.update(normalize(t) for t in re.findall(r'\b(?:[A-Z]{2,}[0-9]*|[A-Za-z]+[0-9]+)\b', question)
                   if normalize(t) not in STOP | REQUEST_WORDS | {'pdf'}
                   and not re.fullmatch(r'(?:cau|trang|chuong|page|chapter)\d+', t, re.I))
    return anchors


def source_anchor_terms(source, context_anchors):
    # A page inherits a trusted document title such as "UML". Specific APIs
    # (CamelCase/TECHNICAL) still require literal evidence in the chunk itself.
    return set(tokens(source['text'])) | (set(tokens(source.get('title', ''))) & context_anchors)


def evidence_terms(question):
    """Do not count request verbs as the subject's lexical evidence."""
    content = re.sub(r'\b(?:giải thích|giai thich|trình bày|trinh bay|cho biết|cho biet|đánh dấu|danh dau)\b',
                     ' ', question, flags=re.I)
    return set(tokens(content))


def _definition_term(question):
    value = re.sub(r'^(?:(?:hãy|hay)\s+)?(?:giải thích|giai thich|cho biết|cho biet|cách|cach)\s+', '', question.splitlines()[0].strip(), flags=re.I)
    match = re.fullmatch(r'(.+?)\s+(?:là gì|la gi|hoạt động ra sao|hoat dong ra sao)[?.!]*', value, re.I)
    return match.group(1) if match else ''


def definition_subject(question):
    """A short explicit term definition must mention that term in this corpus.

    This conservative guard is not applied to long descriptions, why/how
    paraphrases or the tutor's verified current-page context selection.
    """
    subject = set(tokens(_definition_term(question)))
    return subject if 0 < len(subject) <= 4 else set()


def definition_groups(question):
    subject = definition_subject(question)
    if not subject:
        return []
    groups = [subject]
    # Only vocabulary appended by the server's bounded query expander, not a
    # client-authored newline, can supply an alternative language formulation.
    from app.rag_question import retrieval_question
    original = question.splitlines()[0]
    if question == retrieval_question(original) and '\n' in question:
        hint = set(tokens(question.split('\n', 1)[1]))
        if hint:
            groups.append(hint)
    return groups


def _local_terms(sequence, group):
    if not group <= set(sequence):
        return False
    latest = {}
    for index, term in enumerate(sequence):
        if term in group:
            latest[term] = index
            if len(latest) == len(group) and index - min(latest.values()) < 64:
                return True
    return False


def definition_support(source, groups, question=''):
    """Conservative explanatory-text signal, not a faithfulness validator.

    A term co-mention or slide title alone must not outrank an explanation.
    Sources with no such signal retain the existing semantic fallback when
    there is no explanatory candidate; paraphrases remain supported.
    """
    if not groups:
        return False
    body = '\n'.join(line for line in source['text'].splitlines() if not line.rstrip().endswith('?'))
    sequence = tokens(body)
    # The required terms must occur locally, not merely somewhere across a
    # long page. 64 content words bounds a short explanatory passage.
    local = [_local_terms(sequence, group) for group in groups]
    if not any(local):
        return 0
    value = normalize(body)
    marker = re.search(r'\b(?:la|neu|gom|goi|nhan|chua|ket hop|xu ly|hien thi|'
                       r'is|are|means|refers|that|does|displays|changes)\b', value)
    if not marker or len(tokens(body[marker.end():])) < 4:
        return 0
    # A direct subject -> predicate statement is stronger than an incidental
    # mention. Retain stopwords here: "đồ thị không liên thông" is not the
    # requested phrase "đồ thị liên thông".
    phrase = r'\s+'.join(re.escape(word) for word in re.findall(r'\w+', normalize(_definition_term(question))))
    if phrase and local[0] and re.search(r'\b'+phrase+r'\b[\s:.,;•✓▪()]*'
            r'(?:la|neu|gom|nhan|chua|ket hop|xu ly|hien thi|is|are|means|refers|that|does|displays|changes)\b', value):
        return 3
    return 2 if any(local[1:]) else 1


def comparison_groups(question):
    """The two subjects of an explicit comparison, without their shared words."""
    value = normalize(question)
    if 'khac nhau' in value:
        value = value.split('khac nhau', 1)[0]
        value = re.sub(r'^so sanh\s+', '', value)
        parts = re.split(r'\s+(?:va|voi)\s+', value, maxsplit=1)
    else:
        match = re.search(r'\b(?:difference|differences) between (.+?) and (.+?)[?.]*$', value)
        parts = list(match.groups()) if match else []
    if len(parts) != 2:
        return []
    left, right = (set(tokens(part)) for part in parts)
    shared = left & right
    return [left - shared, right - shared] if left - shared and right - shared else []


def direct_comparison(source, groups):
    """Prefer explanatory labels for both subjects, not a generic co-mention."""
    if not groups:
        return False
    fields = re.findall(r'(?:^|\n)[^\w\n]*([^:\n]{1,100}):[ \t]*([^\n]+)', normalize(source['text']))
    labels = [set(tokens(label)) for label, explanation in fields if len(tokens(explanation)) >= 3]
    return all(any(group <= label and not any(other <= label for other in groups if other != group)
                   for label in labels) for group in groups)


def normalize(value):
    value = unicodedata.normalize('NFKD', value.lower().replace('đ', 'd'))
    return ''.join(c for c in value if not unicodedata.combining(c))


def tokens(value):
    # Preserve explicit Latin symbols (T/E/P, K, x/y) while avoiding one-letter
    # tokens created only by accent folding Vietnamese words such as "ở".
    symbols = {t.lower() for t in re.findall(r'\b[A-Za-z]\b', value)}
    return [t for t in re.findall(r'[a-z0-9_]+', normalize(value))
            if (len(t) > 1 or t in symbols) and t not in STOP and not t.isdigit()]


def retrieve(question, sources, *, limit=4):
    """BM25 over authorized chunks; full ranking is available for hybrid fusion.

    The standalone retriever still returns at most four. No quiz tables queried.
    """
    normalized = normalize(question)
    original = set(tokens(question))
    expanded = question
    for phrase, words in EXPANSIONS.items():
        if phrase in normalized:
            expanded += ' ' + words
    query = set(tokens(expanded))
    # Named APIs/identifiers must occur in the returned evidence, not just an alias.
    anchors = query_anchors(question)
    context_anchors = anchors - literal_query_anchors(question)
    if not query or not sources:
        return []
    counts = [Counter(tokens(s['text'])) for s in sources]
    lengths = [sum(c.values()) for c in counts]
    average = sum(lengths) / max(1, len(lengths)) or 1
    df = Counter(t for c in counts for t in c)
    results = []
    for source, count, length in zip(sources, counts, lengths):
        overlap = query & count.keys()
        if not overlap:
            continue
        # Code copied from an image has no evidence until a manual transcription is reviewed.
        if ('ma nguon' in normalized or 'code' in original) and 'contains_images' in source['flags'] and source['extraction_method'] != 'manual':
            continue
        score = sum(math.log(1 + (len(sources) - df[t] + .5) / (df[t] + .5)) *
                    count[t] * 2.2 / (count[t] + 1.2 * (.25 + .75 * length / average)) *
                    (3 if t in anchors else 1) for t in overlap)
        results.append((score, source))
    results.sort(key=lambda row: (-row[0], row[1]['pdf_page'], row[1]['chunk_index'], row[1]['id']))
    selected = [source for _, source in results[:limit]]
    if anchors and not anchors.issubset(set(t for s in selected for t in source_anchor_terms(s, context_anchors))):
        return []
    return selected


def _keep_candidate(heap, score, source):
    import heapq

    entry = (score, source['id'], source)
    if len(heap) < 64:
        heapq.heappush(heap, entry)
    elif entry[:2] > heap[0][:2]:
        heapq.heapreplace(heap, entry)


def retrieve_hybrid(settings, question, sources, topic_id=None):
    """Scan authorized sources in bounded batches, then BM25+cosine RRF.

    Each branch retains at most 64 candidates from the authorized stream.
    BM25 ranks the lexical shortlist independently of the semantic gate.
    """
    from itertools import chain, islice
    iterator=iter(sources)
    first=next(iterator,None)
    if first is None:return []
    iterator=chain([first],iterator)
    normalized,original=normalize(question),evidence_terms(question)
    if not original:return []
    anchors=query_anchors(question)
    context_anchors=anchors-literal_query_anchors(question)
    subject=definition_subject(question)
    groups=definition_groups(question)
    subject_seen=not subject
    encoder=get_encoder(settings)
    try:
        vector=np.asarray(encoder.encode([question],query=True)[0],dtype=np.float32)
        if vector.shape!=(384,) or not np.isfinite(vector).all():raise ValueError('Invalid query embedding')
    except Exception:raise unavailable() from None
    semantic_heap,lexical_heap=[],[]
    while batch:=list(islice(iterator,128)):
        batch=[s for s in batch if not (('ma nguon' in normalized or 'code' in original) and 'contains_images' in s['flags'] and s['extraction_method']!='manual')]
        if anchors:batch=[s for s in batch if anchors.intersection(source_anchor_terms(s,context_anchors))]
        if not batch:continue
        if any(s['embedding_code']!=encoder.code or not s['embedding'] for s in batch):raise unavailable()
        try:
            matrix=np.asarray([s['embedding'] for s in batch],dtype=np.float32)
            if matrix.shape!=(len(batch),384) or not np.isfinite(matrix).all():raise ValueError('Invalid passage embedding')
            similarities=matrix@vector
        except Exception:raise unavailable() from None
        for source, similarity in zip(batch, similarities):
            similarity = float(similarity)
            terms = Counter(tokens(source['text']))
            subject_seen = subject_seen or any(group <= terms.keys() for group in groups)
            overlap = original & terms.keys()
            # Exact identifiers can qualify on their own. Ordinary words need
            # substantial overlap so isolated or generic words do not qualify.
            strong_overlap = len(overlap) >= 3 and len(overlap) * 2 >= len(original)
            lexical_match = ((bool(anchors) and anchors.issubset(overlap)) or strong_overlap
                             or (any(group <= terms.keys() for group in groups)
                                 and definition_support(source, groups, question)))
            if similarity >= .72:
                _keep_candidate(semantic_heap, similarity, source)
            if lexical_match:
                weight = sum(min(terms[t], 3) * (3 if t in anchors else 1) for t in overlap)
                _keep_candidate(lexical_heap, weight, source)
    if not subject_seen:return []
    semantic = [source for _, _, source in sorted(semantic_heap, key=lambda row: (-row[0], row[1]))]
    lexical_candidates = [source for _, _, source in lexical_heap]
    lexical = retrieve(question, lexical_candidates, limit=None) if lexical_candidates else []
    candidates = {source['id']: source for source in semantic + lexical}
    semantic_rank = {source['id']: rank for rank, source in enumerate(semantic)}
    lexical_rank={s['id']:i for i,s in enumerate(lexical)}
    def score(source):
        value=1/(60+semantic_rank[source['id']]) if source['id'] in semantic_rank else 0
        if source['id'] in lexical_rank:value+=1/(60+lexical_rank[source['id']])
        if original.intersection(tokens(source['text'])):
            if topic_id and str(topic_id) in source.get('topic_ids',[]):value*=1.04
            if source.get('document_type')=='textbook':value*=1.01
        return value
    ranked = sorted(candidates.values(), key=lambda source: (-score(source), source['id']))
    support = {source['id']: definition_support(source, groups, question) for source in ranked}
    best_support = max(support.values(), default=0)
    explanatory = [source for source in ranked if support[source['id']] == best_support] if best_support else []
    if explanatory:
        # Do not pad an explicit definition with high-cosine title-only pages.
        # Same eligible candidate pool, cosine gate, RRF and four-source cap.
        selected = explanatory[:4]
        if not anchors or anchors.issubset(set(t for s in selected for t in source_anchor_terms(s, context_anchors))):
            return selected
    selected = ranked[:4]
    # Agreement between branches should not fill the context at the expense
    # of the strongest semantic matches. Keep pure RRF when both are present.
    semantic_leaders = semantic[:SEMANTIC_CONTEXT_SLOTS]
    leader_ids = {source['id'] for source in semantic_leaders}
    if not leader_ids.issubset(source['id'] for source in selected):
        selected = (semantic_leaders + [source for source in ranked if source['id'] not in leader_ids])[:4]
    groups = comparison_groups(question)
    direct = next((source for source in ranked if direct_comparison(source, groups)), None)
    if direct is not None:
        # One explicit comparison anchor, the existing semantic leaders, then
        # RRF. Still at most four authorized chunks and no relaxed threshold.
        unique = {}
        for source in [direct, *semantic_leaders, *ranked]:
            unique.setdefault(source['id'], source)
        selected = list(unique.values())[:4]
    if anchors and not anchors.issubset(set(t for source in selected for t in source_anchor_terms(source,context_anchors))):return []
    return selected
