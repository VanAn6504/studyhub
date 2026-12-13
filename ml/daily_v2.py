"""Build offline snapshots from the original OULAD zip, never from website data."""
from zipfile import ZipFile

import pandas as pd

from train_engagement import snapshots
from train_oulad import KEY, csv
from app.forecast_v2 import extra


def build(dataset, *, include_withdrawn=False, evidence_counts=False):
    frame = snapshots(dataset, include_previous=True, include_withdrawn=include_withdrawn)
    with ZipFile(dataset) as z:
        tasks = csv(z, 'assessments.csv')
        tasks['date'] = pd.to_numeric(tasks.date, errors='coerce')
        tasks = tasks[tasks.assessment_type != 'Exam']
        grades = csv(z, 'studentAssessment.csv').merge(tasks, on='id_assessment', validate='many_to_one')
    grades['score'] = pd.to_numeric(grades.score, errors='coerce')
    due = {}
    for module, presentation, task, date in tasks[KEY[:2]+['id_assessment','date']].itertuples(index=False, name=None):
        if pd.notna(date) and 0 <= date <= 41:
            due.setdefault((module, presentation), []).append((task, date))
    submitted, banked = {}, {}
    for m, p, student, task, date, score, credit in grades.sort_values(
            ['date_submitted','id_assessment'])[KEY+['id_assessment','date_submitted','score','is_banked']].itertuples(index=False, name=None):
        key = (m, p, student)
        if credit:
            banked.setdefault(key, set()).add(task)
        elif 0 <= date <= 41:
            submitted.setdefault(key, {}).setdefault(task, (date, score))
    previous = frame.pop('previous_week')
    def rows():
        for (m,p,s,d,recent), old in zip(frame[KEY+['day','active_days_7']].itertuples(index=False,name=None), previous):
            key = (m,p,s)
            attempts = submitted.get(key, {})
            scores = [score for date,score in attempts.values() if date <= d and 0 <= score <= 100]
            required = [task for task, date in due.get((m,p), ()) if date <= d and task not in banked.get(key, ())]
            done = sum(task in attempts and attempts[task][0] <= d for task in required)
            values = extra(d, recent, old, scores, len(required), done)
            if evidence_counts:
                values.update(scored_assessment_count=len(scores), due_assessment_count=len(required))
            yield values
    return frame.join(pd.DataFrame.from_records(rows()))
