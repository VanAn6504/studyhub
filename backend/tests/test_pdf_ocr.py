"""Local OCR safety/format fixtures; no network, provider or database."""
from pathlib import Path
import subprocess

import pytest

from app import pdf_ocr
from app.errors import ApiError

TSV = ('level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tconf\ttext\n'
       '5\t1\t1\t1\t1\t1\t94.0\tHọc máy có giám sát\n'
       '5\t1\t1\t1\t2\t1\t90.0\tLabeled dataset contains known labels.\n')


def setup_engine(monkeypatch, tmp_path, output=TSV):
    pdf = tmp_path / 'fixture.pdf'
    pdf.write_bytes(b'%PDF-fixture')
    calls = []
    monkeypatch.setattr(pdf_ocr.shutil, 'which', lambda name: name)
    def run(argv, timeout=25):
        calls.append(argv)
        if '--list-langs' in argv:
            return 'List of available languages:\neng\nvie\n'
        if argv[0] == 'pdftoppm':
            Path(argv[-1] + '.png').write_bytes(b'fixture raster')
            return ''
        return output
    monkeypatch.setattr(pdf_ocr, '_run', run)
    monkeypatch.setattr(pdf_ocr, '_native_text', lambda *args: '')
    return pdf, calls


def test_bilingual_page_is_a_draft_and_temp_files_are_removed(monkeypatch, tmp_path):
    pdf, calls = setup_engine(monkeypatch, tmp_path)
    value = pdf_ocr.page_draft(pdf, 43)
    assert value['status'] == 'draft' and value['languages'] == ['vie', 'eng']
    assert value['text'] == 'Học máy có giám sát\nLabeled dataset contains known labels.'
    assert value['confidence'] == 92 and not value['truncated']
    render = calls[1]
    assert render[render.index('-f') + 1] == render[render.index('-l') + 1] == '43'
    assert render[render.index('-scale-to') + 1] == '2200'
    assert not Path(render[-1]).parent.exists()


def test_long_ocr_is_explicitly_marked_partial(monkeypatch, tmp_path):
    pdf, _ = setup_engine(monkeypatch, tmp_path, TSV.replace('Học máy có giám sát', 'chữ ' * 1200))
    value = pdf_ocr.page_draft(pdf, 1)
    assert value['truncated'] and len(value['text']) == 3500


def test_ocr_preserves_native_labels_and_code_it_missed(monkeypatch, tmp_path):
    pdf, _ = setup_engine(monkeypatch, tmp_path)
    native='Labeled dataset\nvar total = items.Count;\nHọc máy có giám sát'
    monkeypatch.setattr(pdf_ocr, '_native_text', lambda *args: native)
    draft=pdf_ocr.page_draft(pdf,7)
    assert draft['native_text_preserved']
    assert draft['text'].startswith(native)
    assert draft['text'].count('Học máy có giám sát')==1
    assert 'known labels' in draft['text'] and draft['status']=='draft'


@pytest.mark.parametrize('mode,code', [('missing_binary', 'OCR_UNAVAILABLE'),
                                     ('missing_language', 'OCR_UNAVAILABLE'),
                                     ('empty', 'OCR_NO_TEXT')])
def test_unavailable_or_empty_never_returns_a_fake_clean_draft(monkeypatch, tmp_path, mode, code):
    pdf, _ = setup_engine(monkeypatch, tmp_path, '' if mode == 'empty' else TSV)
    if mode == 'missing_binary':monkeypatch.setattr(pdf_ocr.shutil, 'which', lambda _: None)
    if mode == 'missing_language':monkeypatch.setattr(pdf_ocr, '_run', lambda *a, **k: 'eng\n')
    with pytest.raises(ApiError) as caught:pdf_ocr.page_draft(pdf, 1)
    assert caught.value.code == code


def test_busy_and_timeout_release_resources_without_exposing_source(monkeypatch, tmp_path):
    pdf, _ = setup_engine(monkeypatch, tmp_path)
    assert pdf_ocr._slot.acquire(blocking=False)
    try:
        with pytest.raises(ApiError) as caught:pdf_ocr.page_draft(pdf, 1)
        assert caught.value.code == 'OCR_BUSY'
    finally:pdf_ocr._slot.release()
    monkeypatch.undo()
    monkeypatch.setenv('GEMINI_API_KEY', 'must-not-reach-native-tools')
    def run(argv, **kwargs):
        assert kwargs['shell'] is False and 'GEMINI_API_KEY' not in kwargs['env']
        raise subprocess.TimeoutExpired(argv, kwargs['timeout'])
    monkeypatch.setattr(pdf_ocr.subprocess, 'run', run)
    with pytest.raises(ApiError) as caught:pdf_ocr._run(['fixture', str(pdf)])
    assert caught.value.code == 'OCR_TIMEOUT'
    assert str(pdf) not in caught.value.message
