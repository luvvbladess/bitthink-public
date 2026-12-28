"""Remove response boilerplate and incomplete links from delivered prose."""
import re

from app.services.prose_transform import transform_prose

_DISCLAIMER = re.compile(
    r'(?im)^[ \t]*(?:\*{1,2})?(?:это\s+(?:ответ\s+нейросети|отвечает\s+нейросеть)|'
    r'(?:я|bit[ -]?think|ии|нейросеть)\s+(?:могу|может)\s+ошибаться|'
    r'ответ\s+сгенерирован\s+(?:нейросетью|ии))'
    r'(?:[\s.,:;–—!-]+(?:поэтому\s+)?(?:стоит\s+)?(?:пере)?проверя?й?те?\w*'
    r'[^\n.?!]{0,80})?[.!]?(?:\*{1,2})?[ \t]*(?=\r?$)'
)
_PLACEHOLDER_LINK = re.compile(
    r'\[([^\]\n]+)\]\(\s*(?:#|(?:https?://)?(?:example\.(?:com|org|net)|(?:url|link)\.here)(?:/[^)\s]*)?|'
    r'\[?(?:url|link|ссылка|вставить ссылку|указать ссылку|todo|tbd)\]?)?\s*\)', re.I
)
_STANDALONE_PLACEHOLDER = re.compile(
    r'(?im)^[ \t]*(?:[-*]\s+)?(?:источник(?:и)?\s*[:–-]\s*)?'
    r'\[(?:вставить ссылку|указать ссылку|ссылка здесь|link here|source needed)\][.!]?[ \t]*(?:\r?\n|$)'
)


_DUMMY = re.compile(r'(?i)\b(ГОСТ(?:\s+Р)?|ISO|СП|СНиП)\s+\[(?:NUMBER|НОМЕР|XXX|TBD)\]|\[(?:URL|LINK|ВСТАВИТЬ URL)\](?!\()')

def has_placeholder_link(text):
    found = False

    def inspect(prose):
        nonlocal found
        found = bool(_DUMMY.search(prose) or _PLACEHOLDER_LINK.search(prose) or _STANDALONE_PLACEHOLDER.search(prose))
        return prose

    transform_prose(text, inspect)
    return found


def clean_reply(text):
    def clean(prose):
        prose = _DISCLAIMER.sub('', prose)
        prose = _STANDALONE_PLACEHOLDER.sub('', prose)
        prose = _PLACEHOLDER_LINK.sub(
            lambda match: '' if match[1].casefold() in {'ссылка', 'источник', 'источники', 'url', 'link'} else match[1], prose)
        return _DUMMY.sub(lambda m: m[1] + ' (номер не подтверждён)' if m[1] else '', prose)
    return transform_prose(text, clean)
