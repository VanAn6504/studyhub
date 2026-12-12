"""Bounded question guidance; search hints are never answer evidence."""
import re
import unicodedata


def words(question):
    folded = ''.join(c for c in unicodedata.normalize('NFD', question.lower().replace('đ', 'd'))
                     if not unicodedata.combining(c))
    return ' '.join(re.sub(r'[^a-z0-9 ]', ' ', folded).split())


def exercise_request(question):
    value = words(question)
    return 'bai tap' in value or bool(re.search(
        r'\bhuong dan (?:(?:cho )?(?:minh|toi|em) )?(?:giai|chia|lam|tung buoc|cach)\b', value))


def exercise_has_statement(question):
    # Distinguish a supplied subject/problem from “giải bài tập này giúp mình”.
    # This is not evidence of answerability; retrieval/generation still decide that.
    generic = set('huong dan giai bai tap nay do giup cho minh toi em ban hay vui long '
                  'cach lam tung buoc chi tiet ro rang duoc khong voi sau day the nao'.split())
    return len(set(words(question).split()) - generic) >= 2


def answer_requirements(question):
    value = words(question)
    if re.search(r'\blabel(?:l)?ed (?:dataset|data set|data)\b', value):
        focus = 'term_definition'
    elif (re.search(r'\b(?:cach hoc|loai hoc|hinh thuc hoc|nhom hoc)\b', value)
          and re.search(r'\b(?:spam|ham|hoc may|machine learning|giam sat|nhan|du lieu)\b', value)):
        focus = 'learning_paradigm'
    elif exercise_request(question):
        focus = 'exercise'
    else:
        focus = 'explanation'
    return {'focus': focus}


def retrieval_question(question):
    focus = answer_requirements(question)['focus']
    hints = {
        'term_definition': 'dữ liệu có nhãn cặp đầu vào đầu ra đã biết',
        'learning_paradigm': 'phân nhóm cách học có giám sát không giám sát',
    }
    # Preserve the user's question separately from trusted search vocabulary.
    # Hints aid retrieval only; they are never factual source evidence.
    return question + ('\n' + hints[focus] if focus in hints else '')
