"""Recognize explicit output formats and compare them with this turn's files."""
import re

_ALIASES = {'word': 'docx', 'ворд': 'docx', 'excel': 'xlsx', 'эксель': 'xlsx',
            'powerpoint': 'pptx', 'markdown': 'md', 'jpeg': 'jpg', 'stp': 'step'}
_FORMATS = r'docx|word|ворд|xlsx|excel|эксель|pptx|powerpoint|pdf|markdown|md|csv|zip|dxf|dwg|glb|step|stp|mpp|png|jpe?g'
_FORMAT = rf'(?:\.?\b(?:{_FORMATS})\b)(?![./]\w|\s+(?:файл\w*|документ\w*)\s+из\b)'
_LIST = rf'{_FORMAT}(?:\s*(?:,|\bи\b|\bили\b|\band\b|\bor\b)\s*{_FORMAT})*'
_WRITE = r'созда\w*|сдела\w*|подготов\w*|собер\w*|состав\w*|оформ\w*|сохран\w*|выгруз\w*|экспорт\w*|сгенерир\w*|запиш\w*|выпуст\w*|create|make|save|export'
_CONVERT = r'перевед\w*|конвертир\w*|convert|translate'
_OUTPUT = re.compile(
    rf'(?<!не )\b(?:{_WRITE}|{_CONVERT})\b[^.!?\n]{{0,150}}?(?:\b(?:в(?:о)?|как|формат\w*|to|as)\s+'
    rf'(?:(?:в\s+)?(?:формате|файле|файл|разметкой|разметке)\s+)*(?:с\s+разметкой\s+)?)'
    rf'(?P<target>{_LIST})|(?<!не )\b(?:{_WRITE})\b\s+(?P<direct>{_LIST})', re.I)
# Existing input paths are irrelevant to intent; remove them without removing
# the output format in “convert manual.pdf to DOCX”. Quoted excerpts are data.
_QUOTED = re.compile(r'«[^»]*»|"[^"\n]*"|```[\s\S]*?```')
_FILE = re.compile(rf'(?<![\w/])(?:[\w-]+\.)+(?:{_FORMATS})\b', re.I)
_NAME = rf'(?:[\w-]+\.)+(?:{_FORMATS})\b'
_NAMED_OUTPUT = re.compile(
    rf'(?<!не )\b(?:{_WRITE})\b\s+(?:(?:файл\w*|files?)\s+)?'
    rf'(?P<names>{_NAME}(?:\s*(?:,|\bи\b|\band\b)\s*{_NAME})*)', re.I)
_TEMP = re.compile(r'(?i)(?:^~\$|(?:^|[._-])(?:tmp|temp|partial|черновик|draft)(?=\.[^.]+$))')


def _output_text(task):
    """Expand only explicit deliverable lists. Keep input lists and examples inert."""
    text = _QUOTED.sub(' ', task.split('\n[Вложения пользователя', 1)[0][:3000])
    header = re.compile(rf'^\s*(?:пожалуйста[, ]+)?(?:{_WRITE})\s*'
                        r'(?:(?:вот |следующие |такие )?(?:файлы|документы|результаты|комплект|files))?\s*:\s*$', re.I)
    item = re.compile(r'^\s*(?:[-*•]|\d{1,2}[.)])\s+(.+)$')
    rows = []
    active = False
    for line in text.splitlines():
        match = item.match(line) if active else None
        if match:
            value = match[1].strip()
            if not re.match(r'(?i)^(?:не\b|без\b|прочитай|проверь|используй|из\s|по\s|открой|пример)', value):
                line = 'Создай ' + value
        elif line.strip():
            active = bool(header.fullmatch(line))
        rows.append(line)
    return '\n'.join(rows)


def repair_progress(groups, names, files):
    """Only newly fulfilled requirements count. A scratch file is not progress."""
    ready = eligible_files(files, names)
    actual = {_base(f) for f in ready}
    return ({('name', n.casefold()) for n in names if n.casefold() in actual}
            | {('format', g) for g in groups if not missing_formats((g,), ready)})


def requested_names(task):
    text = _output_text(task)
    names = []
    for match in _NAMED_OUTPUT.finditer(text):
        if re.search(r'(?i)\b(?:как|зачем|почему)\s+(?:мне\s+)?$', text[:match.start()]):
            continue
        # "Save input.pdf as result.docx" specifies an input first.
        tail = text[match.end():]
        target = re.match(rf'\s+(?:как|as|в|to)\s+({_NAME})', tail, re.I)
        if target:
            names.append(target[1])
        elif not re.match(rf'\s+(?:как|as|в|to|или|or)\s+(?:{_FORMAT}|{_NAME})', tail, re.I):
            names.extend(re.findall(_NAME, match['names'], re.I))
    return tuple(dict.fromkeys(names))


def _base(name):
    return name.replace('\\', '/').rsplit('/', 1)[-1].casefold()


def eligible_files(files, names):
    explicit = {name.casefold() for name in names}
    return [f for f in files if isinstance(f, str) and (_base(f) in explicit or not _TEMP.search(_base(f)))]


def output_gap(groups, names, files):
    """Unknown inventories cannot justify replaying a write. Bundles require separate inspection."""
    from app.services.workspace_fs import BUNDLE_NAME
    if files is None or BUNDLE_NAME in files:
        return ''
    ready = eligible_files(files, names)
    actual = {_base(f) for f in ready}
    absent = [name for name in names if name.casefold() not in actual]
    missing = missing_formats(groups, [*ready, *absent])
    parts = []
    if missing:
        parts.append('в формате ' + format_names(missing))
    if absent:
        parts.append('с именем ' + ', '.join(absent))
    return ' и '.join(parts)


_SECOND_OUTPUT = re.compile(rf'^\s*(?:,\s*|\bи\s+)(?:черт[её]ж|спецификаци|отч[её]т|таблиц|презентаци|ведомост|документ)\w*\s+(?:в|как)\s+(?P<formats>{_LIST})', re.I)


def requested_formats(task: str) -> tuple[frozenset[str], ...]:
    text = _output_text(task)
    groups = []
    for name in requested_names(task):
        extension = name.rsplit('.', 1)[1].casefold()
        group = frozenset({_ALIASES.get(extension, extension)})
        if group not in groups:
            groups.append(group)
    text = _FILE.sub(' исходный_файл ', text)
    for match in _OUTPUT.finditer(text):
        value = match['direct'] or match['target']
        end = match.end()
        while further := _SECOND_OUTPUT.match(text[end:]):
            value += ' и ' + further['formats']
            end += further.end()
        for required in re.split(r'\s*(?:,|\bи\b|\band\b)\s*', value, flags=re.I):
            kinds = re.findall(rf'\b(?:{_FORMATS})\b', required.casefold())
            options = frozenset(_ALIASES.get(item, item) for item in kinds)
            if options and options not in groups:
                groups.append(options)
    return tuple(groups)


def missing_formats(groups, files) -> tuple[frozenset[str], ...]:
    extensions = {name.rsplit('.', 1)[1].casefold() for name in files or () if isinstance(name, str) and '.' in name}
    found = {_ALIASES.get(extension, extension) for extension in extensions}
    return tuple(group for group in groups if group.isdisjoint(found))


def missing_loose_formats(groups, files) -> tuple[frozenset[str], ...]:
    # The sandbox can substitute its standard archive for large sets of office
    # outputs. An archive name alone cannot establish that a member is missing.
    from app.services.workspace_fs import BUNDLE_NAME

    if files is None or BUNDLE_NAME in files:
        return ()
    return missing_formats(groups, files)


def format_names(groups) -> str:
    return ', '.join(' или '.join(kind.upper() for kind in sorted(group)) for group in groups)


def keep_requested(chosen, candidates, groups, names=()):
    if not groups:
        return chosen
    candidates = eligible_files(candidates, names)
    result = [name for name in (chosen or candidates) if name in candidates]
    if not result and candidates:
        result = list(candidates)
    for name in names:
        found = next((f for f in candidates if _base(f) == name.casefold()), None)
        if found and found not in result:
            result.append(found)
    for group in missing_formats(groups, result):
        found = next((name for name in candidates if not missing_formats((group,), [name])), None)
        if found:
            result.append(found)
    return result


def plausible_document(name, data):
    """Cheap structural check for workspace exports. No extraction to disk."""
    import io
    import zipfile
    ext = name.rsplit('.', 1)[-1].casefold()
    if ext in ('stp','step'):
        # STEP Part 21. Require an actual shape, not just a header or units.
        return bool(data and b'ISO-10303-21;' in data[:1024].upper()
                    and b'END-ISO-10303-21;' in data[-4096:].upper()
                    and re.search(rb'#\d+\s*=\s*(?:\(\s*)?(?:\w*SHAPE_REPRESENTATION|MANIFOLD_SOLID_BREP|FACETED_BREP|ADVANCED_FACE|SHELL_BASED_SURFACE_MODEL|GEOMETRIC_CURVE_SET|TESSELLATED_SHAPE_REPRESENTATION)\s*\(',data,re.I))
    if ext in ('png','jpg','jpeg'):
        from PIL import Image
        try:
            with Image.open(io.BytesIO(data)) as img:
                if img.format != ('PNG' if ext == 'png' else 'JPEG'):
                    return False
                img.verify()
            return True
        except (ValueError, SyntaxError, OSError, Image.DecompressionBombError):
            return False
    if ext in ('md', 'csv'):
        return bool(data.strip())
    if ext == 'pdf':
        return b'%PDF-' in data[:1024] and b'%%EOF' in data[-4096:]
    main = {'docx': 'word/document.xml', 'pptx': 'ppt/presentation.xml',
            'xlsx': 'xl/workbook.xml'}.get(ext)
    if not main:
        return True
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            if not all(archive.getinfo(part).file_size for part in ('[Content_Types].xml', main)):
                return False
            if ext == 'docx':
                if archive.getinfo(main).file_size > 64*1024*1024:
                    return False
                xml = archive.read(main)
                return bool(re.search(rb'<(?:\w+:)?(?:t\b[^>]*>\s*[^<\s]|drawing\b|pict\b|object\b|altChunk\b|tbl\b)',xml))
            pattern = r'ppt/slides/slide\d+\.xml' if ext == 'pptx' else r'xl/(?:work|chart)sheets/sheet\d+\.xml'
            return any(item.file_size and re.fullmatch(pattern, item.filename) for item in archive.infolist())
    except (KeyError, ValueError, RuntimeError, OSError, zipfile.BadZipFile):
        return False
