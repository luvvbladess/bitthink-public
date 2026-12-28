"""Intent and local layout for a set of image references."""
from io import BytesIO
from math import ceil, sqrt
import re


def variant_count(text):
    explicit = re.search(r'(?i)\b(?:сгенерируй|сделай|создай|нарисуй|выдай|пришли|хочу|нужно|нужны|сразу)'
                         r'\s+(?:(?:сразу|мне)\s+)*(\d{1,3}|два|две|три|четыре)\s+'
                         r'(?:разных\s+)?(?:вариант\w*|картин\w*|изображени\w*|фотографи\w*|фото)\b', text)
    if explicit:
        value = explicit[1].lower()
        return int(value) if value.isdigit() else {'два': 2, 'две': 2, 'три': 3, 'четыре': 4}[value]
    multiple = re.search(r'(?i)\b(?:сгенерируй|сделай|создай|нарисуй|выдай|пришли|сразу)\s+'
                         r'(?:(?:сразу|мне)\s+)*(несколько|пару)\s+(?:вариант\w*|картин\w*|изображени\w*|фото)\b', text)
    return (2 if multiple[1].lower() == 'пару' else 3) if multiple else 1


def selected_variant(text):
    match = re.search(r'(?i)\bвариант\w*(?:\s*№)?\s*[-– ]?\s*(\d{1,2})\b', text)
    if match:
        return int(match[1])
    match = re.search(r'(?i)\b(перв|втор|трет|четв[её]рт)\w*\s+вариант\w*\b', text)
    if match:
        return {'перв': 1, 'втор': 2, 'трет': 3, 'четверт': 4, 'четвёрт': 4}[match[1].lower()]
    return None


def intent(text):
    if re.match(r'(?i)^\s*(?:как|что такое|объясни|расскажи|почему|умеешь ли)\b', text):
        return None
    if re.search(r'(?i)\b(?:сделай|создай|подготовь|собери)\s+(?:презентац|сайт|документ|слайд)\w*|\b(?:без|не делай)\s+коллаж\w*', text):
        return None
    if re.search(r'(?i)\b(?:фотосетк\w*|сетку из фото|(?:фото|снимки|оригиналы)\s+сеткой)\b', text):
        return 'grid'
    if re.search(r'(?i)\b(?:фотоколлаж\w*|коллаж\w*)\b', text):
        if re.search(r'(?i)\b(?:без (?:перерисовки|генерации)|как есть|разложи\s+\w+\s+сеткой)\b', text):
            return 'grid'
        return 'collage'
    if (re.search(r'(?i)\b(?:объедини|совмести|соедини|смешай|скомбинируй|объединить|совместить)\b', text)
            and re.search(r'(?i)\b(?:фото\w*|референс\w*|сним\w*|изображени\w*|картин\w*|кадр\w*)\b', text)):
        return 'blend'
    if re.search(r'(?i)\b(?:в одну (?:композицию|картинку)|на одном (?:фото|изображении)|из (?:этих|всех) (?:фото|референсов|снимков|изображений))\b', text):
        return 'blend'
    return None


def collage(sources, text):
    from PIL import Image, ImageOps

    columns = (len(sources) if re.search(r'(?i)горизонтальн|в один ряд', text) else
               1 if re.search(r'(?i)вертикальн|в столбик', text) else ceil(sqrt(len(sources))))
    rows = ceil(len(sources) / columns)
    tile = min(1024, 3500 // max(columns, rows))
    gap = max(8, tile // 35)
    background = '#12191c' if re.search(r'(?i)т[её]мн\w*\s+фон|ч[её]рн\w*\s+фон', text) else '#f6f7f7'
    canvas = Image.new('RGB', (columns * tile + (columns + 1) * gap,
                              rows * tile + (rows + 1) * gap), background)
    for index, source in enumerate(sources):
        with Image.open(BytesIO(source)) as frame:
            if frame.width * frame.height > 30_000_000:
                raise ValueError('Для коллажа нужен снимок до 30 мегапикселей.')
            photo = ImageOps.exif_transpose(frame).convert('RGBA')
            photo.thumbnail((tile, tile), Image.Resampling.LANCZOS)
        row, column = divmod(index, columns)
        row_count = min(columns, len(sources) - row * columns)
        x = gap + column * (tile + gap) + (columns - row_count) * (tile + gap) // 2
        y = gap + row * (tile + gap)
        canvas.paste(photo, (x + (tile - photo.width) // 2, y + (tile - photo.height) // 2), photo)
    output = BytesIO()
    canvas.save(output, 'PNG', optimize=True)
    return output.getvalue()
