"""Outcome loader refuses artifacts from an unrelated target before deserialization."""
import json
import pytest
from app.model_runtime import load_artifact,ArtifactUnavailable


def test_submission_artifact_is_rejected_before_deserialization(tmp_path):
    (tmp_path/'manifest.json').write_text(json.dumps({'target':'not_submitted_by_end_of_due_day'}))
    with pytest.raises(ArtifactUnavailable):
        load_artifact(tmp_path,daily=True)


def test_stopped_submission_cli_cannot_train_or_create_artifact(tmp_path):
    import subprocess
    import sys
    from pathlib import Path
    root=Path(__file__).resolve().parents[2]
    output=tmp_path/'must-not-be-created'
    result=subprocess.run([sys.executable,str(root/'ml/train_submission.py'),str(output)],
                          cwd=root,capture_output=True,timeout=30)
    assert result.returncode!=0
    assert not output.exists()
