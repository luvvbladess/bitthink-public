"""Replace embedded slide illustrations with reference-based image edits."""
import asyncio
import base64
import logging
import re
from io import BytesIO
from pathlib import PurePosixPath
from zipfile import BadZipFile, ZipFile

from PIL import Image, ImageOps

_LOG = logging.getLogger(__name__)
MAX_DECK_BYTES = 20 * 1024 * 1024
_EDIT = re.compile(r'(?i)\b(?:улучш\w*|доработ\w*|перерис\w*|обнов\w*|детализ\w*|отретуш\w*|enhance|redraw|improve|retouch)\b|фотореалистич')
_ART = re.compile(r'(?i)\b(?:картин\w*|изображен\w*|иллюстрац\w*|фото\w*|images?|illustrations?|photos?)\b')
_SLIDES = re.compile(r'(?i)презентац|слайд|\bpptx\b|powerpoint|\bdeck\b')
_EXPLAIN = re.compile(r'(?i)^\s*(?:объясни|расскажи|почему|как\b|дай\s+(?:совет|план)|explain|how\b)|\bне\s+(?:улучш\w*|перерис\w*|меняй|изменяй)\b')


def image_revision_requested(task: str) -> bool:
    return not _EXPLAIN.search(task) and any(
        _ART.search(clause) and _EDIT.search(clause) for clause in re.split(r'[,;.!?\n]', task)
    )


def _embedded_illustrations(source: bytes) -> dict[str, set[int]]:
    from pptx import Presentation
    from pptx.enum.shapes import MSO_SHAPE_TYPE

    if len(source) > MAX_DECK_BYTES:
        raise ValueError('Для нейроправки нужен PPTX до 20 МБ.')
    with ZipFile(BytesIO(source)) as archive:
        entries = archive.infolist()
        if (len(entries) > 4000 or len({entry.filename for entry in entries}) != len(entries)
                or sum(entry.file_size for entry in entries) > 160 * 1024 * 1024):
            raise ValueError('Архив презентации слишком большой или повреждён.')
    deck = Presentation(BytesIO(source))

    def pictures(shapes):
        for shape in shapes:
            if shape.shape_type == MSO_SHAPE_TYPE.PICTURE:
                yield shape
            elif shape.shape_type == MSO_SHAPE_TYPE.GROUP:
                yield from pictures(shape.shapes)

    parts: dict[str, set[int]] = {}
    for number, slide in enumerate(deck.slides, 1):
        for shape in pictures(slide.shapes):
            relationship = shape._pic.blip_rId
            if not relationship:
                continue
            part = slide.part.related_part(relationship).partname.lstrip('/')
            if part.startswith('ppt/media/'):
                parts.setdefault(part, set()).add(number)
    return parts


def _reference(raw: bytes) -> tuple[bytes, tuple[int, int], str]:
    with Image.open(BytesIO(raw)) as opened:
        size = opened.size
        if min(size) < 120 or max(size) < 240 or size[0] * size[1] > 28_000_000 or opened.format not in {'PNG', 'JPEG'}:
            raise ValueError('Не поддерживается размер или формат иллюстрации.')
        fmt = opened.format
        transparent = opened.mode in {'RGBA', 'LA'} or 'transparency' in opened.info
        image = opened.convert('RGBA' if fmt == 'PNG' and transparent else 'RGB')
        image.thumbnail((1800, 1800), Image.Resampling.LANCZOS)
        buf = BytesIO()
        image.save(buf, 'PNG')
        return buf.getvalue(), size, fmt


def _replacement(data_url: str, original: bytes, size: tuple[int, int], fmt: str) -> bytes:
    prefix, _, data = data_url.partition(',')
    if prefix not in {'data:image/png;base64', 'data:image/jpeg;base64', 'data:image/webp;base64'} or len(data) > 28_000_000:
        raise ValueError('Генератор не вернул изображение.')
    with Image.open(BytesIO(base64.b64decode(data, validate=True))) as rendered:
        if min(rendered.size) < 120 or rendered.width * rendered.height > 28_000_000:
            raise ValueError('Размер результата не подходит.')
        with Image.open(BytesIO(original)) as source:
            reference = source.convert('RGB' if fmt == 'JPEG' else 'RGBA')
            # Keep the original framing and fill only any margins left by the generator's fixed aspect ratio.
            fitted = ImageOps.contain(rendered.convert(reference.mode), size, Image.Resampling.LANCZOS)
            result = reference.copy()
            result.paste(fitted, ((size[0] - fitted.width) // 2, (size[1] - fitted.height) // 2))
            if result.tobytes() == reference.tobytes():
                raise ValueError('Иллюстрация осталась прежней.')
            buf = BytesIO()
            result.save(buf, fmt, quality=94, optimize=True)
            return buf.getvalue()


async def revise_deck(source: bytes, task: str, user_id: int, report):
    """Return a new PPTX and counts. Keep each slide, text box and layout intact."""
    from app.billing.quota import QuotaError, assert_can_generate_image, refund_images
    from openai_client import edit_image

    try:
        parts = await asyncio.to_thread(_embedded_illustrations, source)
    except (BadZipFile, KeyError, ValueError, OSError) as exc:
        raise ValueError('Не удалось открыть PPTX для правки иллюстраций.') from exc
    replacements = {}
    semaphore = asyncio.Semaphore(3)

    async def edit_part(part, raw):
        async with semaphore:
            try:
                reference, size, fmt = await asyncio.to_thread(_reference, raw)
            except (OSError, ValueError):
                return
            try:
                await asyncio.to_thread(assert_can_generate_image, user_id)
            except QuotaError:
                return
            success = False
            try:
                prompt = (
                    'Запрошенная область правки — весь кадр. Доработай саму иллюстрацию по исходному изображению. Повышай детализацию, '
                    'чистоту текстур и качество света. Фотореализм используй, если он задан или это '
                    'фотографическая сцена. Сохрани композицию, объекты, ракурс и читаемые подписи. '
                    'Не выдумывай маркировку, цифры и элементы технических схем. Не обрезай кадр. '
                    'Верни только обновлённую иллюстрацию без рамки или слайда. Просьба пользователя:\n'
                    + task[:4000]
                )
                url, _ = await edit_image(reference, prompt, size='auto', quality='high')
                if url:
                    replacements[part] = await asyncio.to_thread(_replacement, url, raw, size, fmt)
                    success = True
                    await report(f'Улучшено иллюстраций: {len(replacements)}')
            except (ValueError, OSError):
                _LOG.warning('Could not validate a revised PowerPoint illustration')
            finally:
                if not success:
                    await asyncio.to_thread(refund_images, user_id, 1)

    await report('Читаю иллюстрации презентации')
    with ZipFile(BytesIO(source)) as original:
        eligible = [part for part in parts if part.lower().endswith(('.png', '.jpeg', '.jpg'))
                    and original.getinfo(part).file_size <= 12 * 1024 * 1024]
        await asyncio.gather(*(edit_part(part, original.read(part)) for part in eligible[:12]))
        if not replacements:
            return None, 0, len(parts)
        output = BytesIO()
        with ZipFile(output, 'w') as archive:
            for entry in original.infolist():
                if entry.filename in replacements:
                    archive.writestr(entry, replacements[entry.filename])
                else:
                    archive.writestr(entry, original.read(entry))
    result = output.getvalue()
    await asyncio.to_thread(_embedded_illustrations, result)
    return result, len(replacements), len(parts)


async def respond_to_pptx_image_revision(task, user_id, report):
    if not image_revision_requested(task):
        return None
    from conversations import conversation_manager

    conversation = await asyncio.to_thread(conversation_manager.conversation_for_turn, user_id)
    messages = getattr(conversation, 'messages', ())
    # Prefer the newest message that actually contains a deck, preferring this turn's attachment.
    mentions_deck = bool(_SLIDES.search(task))
    for message in reversed(messages if mentions_deck else messages[-3:]):
        attachment = (message.get('attachment') if isinstance(message, dict) else getattr(message, 'attachment', None)) or {}
        candidates = [attachment, *(attachment.get('files') or [])]
        decks = {entry['url']: entry for entry in candidates if isinstance(entry, dict)
                 and str(entry.get('name', '')).lower().endswith('.pptx')
                 and str(entry.get('url', '')).startswith('/uploads/')}
        if not decks:
            if attachment and not mentions_deck:
                return None
            continue
        named = [entry for entry in decks.values() if entry['name'].casefold() in task.casefold()]
        if len(named or decks) != 1:
            return 'Укажите, в какой из приложенных презентаций улучшить картинки.', [], '', []
        entry = named[0] if named else next(iter(decks.values()))
        path = conversation_manager._attachment_disk_path(entry)
        if not path or not path.is_file() or path.stat().st_size > MAX_DECK_BYTES:
            return 'Прикрепите доступный исходник PPTX до 20 МБ.', [], '', []
        try:
            data, changed, total = await revise_deck(await asyncio.to_thread(path.read_bytes), task, user_id, report)
        except ValueError as exc:
            return str(exc), [], '', []
        if data is None:
            return 'Генератор не смог обновить иллюстрации. Оригинальная презентация сохранена. Проверьте формат картинок и остаток лимита.', [], '', []
        name = PurePosixPath(entry['name'].replace('\\', '/')).stem[:160] + ' — улучшенные иллюстрации.pptx'
        text = f'Улучшено иллюстраций: {changed} из {total}. Текст и расположение элементов на слайдах сохранены.'
        if changed != total:
            text += ' Остальные иллюстрации сохранены в исходном виде.'
        return text, [{'filename': name, 'bytes': data,
                       'mime_type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation'}], '', []
    if mentions_deck:
        return 'Прикрепите исходную презентацию в формате PPTX, чтобы я мог улучшить иллюстрации внутри слайдов.', [], '', []
    return None
