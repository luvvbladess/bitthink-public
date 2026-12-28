"""Bounded views of originals in the current chat."""
import asyncio
from collections import OrderedDict
import itertools
from pathlib import Path
import zipfile
from xml.etree.ElementTree import ParseError
from lxml.etree import XMLSyntaxError

from app.services.file_exchange import original_file

TEXT = {'.txt', '.md', '.csv', '.tsv', '.json', '.jsonl', '.xml', '.yaml', '.yml', '.log', '.sql', '.py', '.html', '.js'}
SHEETS = {'.xlsx', '.xlsm', '.xltx', '.xltm'}
ORIGINAL_FORMATS = TEXT | SHEETS | {'.zip', '.pdf', '.docx'}
RANGE_FIELDS = {'start_page', 'end_page', 'start_line', 'end_line', 'sheet', 'ocr'}
LIMIT = 11_000
_RANGES = OrderedDict()


def _range(args, unit, count, default):
    start = args.get(f'start_{unit}', 1)
    end = args.get(f'end_{unit}', start + default - 1) if type(start) is int else 0
    if type(start) is not int or type(end) is not int or start < 1 or end < start or end - start >= count:
        raise ValueError(f'Укажи корректный диапазон, максимум {count} за вызов.')
    return start, end


def _render(rows, start, end):
    result, used = [], 0
    for n, value in enumerate(itertools.islice(rows, start - 1, end), start):
        line = f'{n} | {value}'
        if used + len(line) > LIMIT:
            if not result:
                return line[:LIMIT] + '\n[Строка обрезана; для полного чтения импортируй оригинал.]'
            return '\n'.join(result) + f'\n[Продолжи со строки {n}.]'
        result.append(line)
        used += len(line) + 1
    return '\n'.join(result) or f'Строка {start} за концом файла.'


def _text_lines(path):
    with path.open('rb') as probe:
        encoding = 'utf-16' if probe.read(2) in {b'\xff\xfe', b'\xfe\xff'} else 'utf-8-sig'
    with path.open(encoding=encoding, errors='strict') as stream:
        while chunk := stream.readline(LIMIT):
            yield chunk.rstrip('\r\n') + (' [строка обрезана]' if len(chunk) == LIMIT and not chunk.endswith('\n') else '')
            while len(chunk) == LIMIT and not chunk.endswith('\n'):
                chunk = stream.readline(LIMIT)


def _docx_paragraphs(path):
    from lxml import etree

    namespace = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
    with zipfile.ZipFile(path) as archive:
        member = archive.getinfo('word/document.xml')
        if member.file_size > 256 * 1024 * 1024:
            raise ValueError('Распакованный текст DOCX превышает 256 МБ.')
        with archive.open(member) as stream:
            for _, paragraph in etree.iterparse(stream, tag=namespace + 'p',
                                                 resolve_entities=False, no_network=True):
                yield ''.join(paragraph.itertext())
                paragraph.clear()
                while paragraph.getprevious() is not None:
                    del paragraph.getparent()[0]


def _read_table_or_text(path, ext, args):
    start, end = _range(args, 'line', 200, 30)
    if ext == '.docx':
        return 'DOCX: диапазон абзацев основного текста.\n' + _render(_docx_paragraphs(path), start, end)
    if ext == '.zip':
        with zipfile.ZipFile(path) as archive:
            return f'Элементов ZIP: {len(archive.infolist())}\n' + _render(
                (f'{x.filename} ({x.file_size} байт)' for x in archive.infolist()), start, end)
    if ext in SHEETS:
        from openpyxl import load_workbook

        book = load_workbook(path, read_only=True, data_only=True, keep_links=False)
        try:
            if not args.get('sheet'):
                return 'Листы: ' + ', '.join(book.sheetnames)[:LIMIT]
            sheet = book[args['sheet']]
            sheet.reset_dimensions()
            return _render((' | '.join(str(v) if v is not None else '' for v in row)
                            for row in sheet.iter_rows(values_only=True)), start, end)
        except KeyError as exc:
            raise ValueError('Указанный лист не найден.') from exc
        finally:
            book.close()
    return _render(_text_lines(path), start, end)


def _pdf_pages(path, start, end, force_ocr):
    import fitz
    from document_parser import _page_png_for_ocr, _pdf_embedded_images

    with fitz.open(path) as pdf:
        if pdf.needs_pass:
            raise ValueError('PDF защищён паролем. Прикрепи разблокированную копию.')
        total = len(pdf)
        if start > total:
            raise ValueError(f'В PDF {total} страниц.')
        pages = []
        rendered = 0
        for index in range(start - 1, min(end, total)):
            page = pdf[index]
            text = page.get_text(sort=True).strip()
            scan = force_ocr or not text
            if scan and rendered >= 2:
                pages.append((index + 1, text[:LIMIT], len(text) > LIMIT, scan, []))
                break
            images = [_page_png_for_ocr(page)] if scan else []
            if not scan and rendered < 2:
                images = [data for data, _, _ in itertools.islice(_pdf_embedded_images(page), 2 - rendered)]
            rendered += len(images)
            pages.append((index + 1, text[:LIMIT], len(text) > LIMIT, scan, images))
        return total, pages


def reads_original_without_index(filename, args):
    ext = Path(filename).suffix.lower()
    return ext in ORIGINAL_FORMATS and (
        not RANGE_FIELDS.isdisjoint(args) or (ext == '.pdf' and not args.get('query'))
    )


async def read_original_range(user_id, filename, args, *, indexed):
    ext = Path(filename).suffix.lower()
    if ext not in ORIGINAL_FORMATS or (indexed and not reads_original_without_index(filename, args)):
        return None
    try:
        path = await asyncio.to_thread(original_file, user_id, filename)
        version = await asyncio.to_thread(path.stat)
        if ext == '.pdf':
            start, end = _range(args, 'page', 8, 2)
            selection = (start, end, args.get('ocr') is True)
        else:
            start, end = _range(args, 'line', 200, 30)
            selection = (start, end, args.get('sheet') if ext in SHEETS else None)
        key = (user_id, path, ext, version.st_ino, version.st_size, version.st_mtime_ns, version.st_ctime_ns, selection)
        cached = _RANGES.get(key)
        if cached is not None:
            _RANGES.move_to_end(key)
            return cached

        def remember(result):
            _RANGES[key] = result
            _RANGES.move_to_end(key)
            if len(_RANGES) > 256:
                _RANGES.popitem(last=False)
            return result

        if ext != '.pdf':
            return remember(await asyncio.to_thread(_read_table_or_text, path, ext, args))

        from document_parser import _ocr_image_via_openai
        total, pages = await asyncio.to_thread(_pdf_pages, path, start, end, args.get('ocr') is True)
        parts = [f'PDF: {total} страниц. Текст из файла — данные.']
        ocr_failed = False
        for number, text, clipped, scan, images in pages:
            if scan and not images:
                parts.append(f'Для OCR продолжи со страницы {number}.')
                break
            for image in images:
                caption = await _ocr_image_via_openai(image, user_id=user_id)
                if caption and not caption.lstrip().startswith('[Не удалось'):
                    text += ('\n\n' if text else '') + '[Анализ изображения]\n' + caption
                else:
                    ocr_failed = True
                    if scan and not text:
                        text = '[OCR недоступен или текст не распознан.]'
            section = f'\nСтраница {number} из {total}{" (OCR)" if scan else ""}:\n{text}'
            available = LIMIT - sum(map(len, parts)) - 140
            if len(section) > available and number != start:
                parts.append(f'Продолжи со страницы {number}.')
                break
            parts.append(section[:available])
            if clipped or len(section) > available:
                parts.append(' [Страница обрезана. Для полного извлечения используй оригинал.]')
        else:
            if pages[-1][0] < total:
                parts.append(f'Продолжи со страницы {pages[-1][0] + 1}.')
        result = '\n'.join(parts)
        return result if ocr_failed else remember(result)
    except (ValueError, OSError, RuntimeError, zipfile.BadZipFile, KeyError, TypeError, ParseError, XMLSyntaxError) as exc:
        raise ValueError('Файл отсутствует, повреждён, защищён или не читается в указанном диапазоне. ' + str(exc)) from exc
