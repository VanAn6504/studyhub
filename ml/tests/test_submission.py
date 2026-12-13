"""No future submission or withdrawal status can enter predictors."""
from zipfile import ZipFile
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from train_submission import examples


def test_deadline_target_and_at_risk_population(tmp_path):
    path=tmp_path/'deadline.zip'
    with ZipFile(path,'w') as z:
        z.writestr('studentInfo.csv','code_module,code_presentation,id_student,final_result\n'+
            ''.join(f'A,P,{i},Withdrawn\n' for i in range(1,5)))
        z.writestr('studentRegistration.csv','code_module,code_presentation,id_student,date_registration,date_unregistration\n'
            'A,P,1,0,\nA,P,2,0,\nA,P,3,0,2\nA,P,4,0,\n')
        z.writestr('courses.csv','code_module,code_presentation,module_presentation_length\nA,P,10\n')
        z.writestr('studentVle.csv','code_module,code_presentation,id_student,date,id_site,sum_click\nA,P,1,0,1,2\n')
        z.writestr('assessments.csv','code_module,code_presentation,id_assessment,assessment_type,date\nA,P,10,TMA,6\n')
        z.writestr('studentAssessment.csv','id_assessment,id_student,date_submitted,is_banked,score\n10,1,5,0,90\n10,2,1,0,70\n')
    rows=examples(path).set_index('id_student')
    assert set(rows.index)=={1,4}
    assert rows.loc[1,'day']==3 and rows.loc[1,'label']==0
    assert rows.loc[4,'label']==1
    assert rows.mean_assessment_score.isna().all()
    assert not {'date_submitted','date_unregistration','final_result'} & set(rows.columns)
