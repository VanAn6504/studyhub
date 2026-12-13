"""Small independent oracle for feature timelines and person-disjoint splitting."""
import sys
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from train_oulad import build_features, choose_threshold, coverage, group_split


def test_oulad_cutoff_missing_clicks_scores_and_labels(tmp_path):
    path = tmp_path / 'fixture.zip'
    files = {
        'studentInfo.csv': 'code_module,code_presentation,id_student,final_result\nAAA,2020J,1,Fail\nAAA,2020J,2,Pass\nAAA,2020J,3,Withdrawn\nAAA,2020J,4,Distinction\n',
        'assessments.csv': 'id_assessment,code_module,code_presentation\n10,AAA,2020J\n11,AAA,2020J\n12,AAA,2020J\n',
        'studentAssessment.csv': 'id_assessment,id_student,date_submitted,is_banked,score\n10,1,10,0,40\n10,1,11,0,100\n11,1,42,0,75\n12,1,43,0,100\n10,2,2,1,100\n11,2,3,0,\n',
        'studentVle.csv': 'code_module,code_presentation,id_student,date,sum_click\nAAA,2020J,1,0,2\nAAA,2020J,1,2,3\nAAA,2020J,1,2,4\nAAA,2020J,1,42,5\nAAA,2020J,1,43,50\nAAA,2020J,1,-1,100\nAAA,2020J,2,0,0\n',
    }
    with ZipFile(path, 'w') as archive:
        for name, contents in files.items():
            archive.writestr(name, contents)
    frames, report = build_features(path, chunksize=2)
    assert report['excluded_withdrawn'] == 1 and report['eligible_rows'] == 3
    day42 = frames[42].set_index('id_student')
    assert list(day42.index) == [1, 2, 4]
    assert list(day42.label) == [1, 0, 0]
    row = day42.loc[1]
    assert row.active_days == 3 and row.material_interactions == 14 and row.days_since_last_activity == 0
    assert row.assessment_count == 2 and row.mean_assessment_score == 57.5 and row.has_assessment == 1
    assert day42.loc[2].active_days == 0 and day42.loc[2].days_since_last_activity == 43
    assert day42.loc[2].assessment_count == 0 and np.isnan(day42.loc[2].mean_assessment_score)
    row28 = frames[28].set_index('id_student').loc[1]
    assert row28.active_days == 2 and row28.material_interactions == 9
    assert row28.assessment_count == 1 and row28.mean_assessment_score == 40
    assert coverage(frames[42]) == {'rows': 3, 'active_fraction': 1 / 3, 'assessment_fraction': 1 / 3}


def test_group_split_is_reproducible_and_threshold_uses_validation_only():
    frame = pd.DataFrame({'id_student': np.repeat(np.arange(80), 2), 'label': np.repeat(np.arange(80) % 2, 2)})
    splits = group_split(frame)
    repeated = group_split(frame)
    for name in splits:
        assert np.array_equal(splits[name], repeated[name])
    groups = {name: set(frame.iloc[index].id_student) for name, index in splits.items()}
    assert not groups['train'] & groups['validation'] and not groups['train'] & groups['test'] and not groups['validation'] & groups['test']
    assert set(np.concatenate(list(splits.values()))) == set(range(len(frame)))
    assert choose_threshold(np.array([0, 0, 1, 1]), np.array([0.1, 0.2, 0.3, 0.4])) == 0.3


def test_daily_oulad_features_match_studyhub_prefix_and_keep_zero_activity(tmp_path):
    from datetime import date, timedelta
    from types import SimpleNamespace
    from train_engagement import FEATURES, snapshots
    from app.engagement_features import snapshot_features

    archive = tmp_path / 'daily.zip'
    with ZipFile(archive, 'w') as file:
        file.writestr('studentInfo.csv', 'code_module,code_presentation,id_student,final_result\nA,P,1,Fail\nA,P,2,Pass\nA,P,3,Withdrawn\n')
        file.writestr('studentRegistration.csv', 'code_module,code_presentation,id_student,date_registration\nA,P,1,-2\nA,P,2,0\nA,P,3,0\n')
        file.writestr('courses.csv', 'code_module,code_presentation,module_presentation_length\nA,P,10\n')
        file.writestr('studentVle.csv', 'code_module,code_presentation,id_student,date,id_site,sum_click\n'
                      'A,P,1,0,10,3\nA,P,1,0,10,2\nA,P,1,1,10,5\nA,P,1,7,11,2\nA,P,1,8,12,99\nA,P,2,0,10,0\n')
    frame = snapshots(archive).set_index(['id_student', 'day'])
    start = date(2026, 1, 1)
    run = SimpleNamespace(course_run_start_date=start)
    activity = [(start + timedelta(days=day), resource) for day, resource in [(0, 10), (1, 10), (7, 11)]]
    assert frame.loc[(1, 7), FEATURES].to_dict() == snapshot_features(run, 7, activity)
    assert frame.loc[(2, 7), FEATURES].to_dict() == snapshot_features(run, 7, [])
    assert frame.loc[(1, 7), 'distinct_resources'] == 2
    assert frame.loc[(1, 7), 'active_days_7'] == 2
    assert (1, 10) not in frame.index and (3, 0) not in frame.index

    from daily_v2 import build
    with ZipFile(archive, 'a') as file:
        file.writestr('assessments.csv', 'code_module,code_presentation,id_assessment,assessment_type,date\n'
                      'A,P,10,TMA,2\nA,P,11,CMA,4\nA,P,12,Exam,3\nA,P,13,TMA,5\n')
        file.writestr('studentAssessment.csv', 'id_assessment,id_student,date_submitted,is_banked,score\n'
                      '10,1,1,0,50\n10,1,2,0,100\n11,1,7,0,80\n12,1,2,0,10\n13,1,0,1,100\n')
    v2 = build(archive,evidence_counts=True).set_index(['id_student', 'day'])
    assert v2.loc[(1, 6), 'scored_assessment_count'] == 1
    assert v2.loc[(1, 7), 'scored_assessment_count'] == 2
    assert v2.loc[(1, 6), 'due_assessment_count'] == 2
    assert pd.isna(v2.loc[(1, 0), 'assessment_submission_rate'])
    assert pd.isna(v2.loc[(2, 7), 'mean_assessment_score'])
    assert v2.loc[(1, 6), 'mean_assessment_score'] == 50
    assert v2.loc[(1, 6), 'overdue_assessment_count'] == 1
    assert v2.loc[(1, 6), 'assessment_submission_rate'] == .5
    assert v2.loc[(1, 7), 'assessment_score_trend'] == .3
    assert v2.loc[(1, 7), 'overdue_assessment_count'] == 0
    assert v2.loc[(1, 7), 'active_day_rate_7'] == 2/7


def test_two_full_weeks_and_missing_deadline_history():
    from app.forecast_v2 import extra
    assert extra(12, 3, 2, [])['activity_trend_7'] is None
    assert extra(13, 3, 2, [])['activity_trend_7'] == 1/7
    assert extra(13, 3, 2, [0])['mean_assessment_score'] == 0
    assert extra(13, 3, 2, [])['overdue_assessment_count'] is None


def test_semester_split_purges_returning_students():
    from train_semesters import temporal_split
    f = pd.DataFrame({'code_presentation':['2013J','2013B','2014B','2014B','2014J'],
                      'id_student':[1,2,2,3,3]})
    assert [part.tolist() for part in temporal_split(f)] == [[0],[2],[4]]
