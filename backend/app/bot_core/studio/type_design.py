"""Match native type to metric-compatible fonts in the export environment."""
from functools import lru_cache


def office_face(name):
    name = str(name).strip().lower()
    if any(token in name for token in ('mono', 'courier', 'consolas', 'code')):
        return 'Courier New'
    if 'sans' not in name and any(token in name for token in (
            'times', 'serif', 'georgia', 'garamond', 'baskerville', 'playfair', 'bodoni', 'cambria')):
        return 'Times New Roman'
    return 'Arial'


@lru_cache(maxsize=256)
def metric_font(face, size, bold):
    from PIL import ImageFont
    family, windows = {
        'Arial': ('Sans', 'arialbd' if bold else 'arial'),
        'Times New Roman': ('Serif', 'timesbd' if bold else 'times'),
        'Courier New': ('Mono', 'courbd' if bold else 'cour'),
    }[office_face(face)]
    for path in (f'C:/Windows/Fonts/{windows}.ttf',
                 *(f'/usr/share/fonts/truetype/{folder}/Liberation{family}-{"Bold" if bold else "Regular"}.ttf'
                   for folder in ('liberation', 'liberation2'))):
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            pass
    return None


def draw_copy(draw, el, theme, x, y, w, h):
    from studio.compose import STYLE_TEXT
    from studio.render_board import _font, _wrap
    from studio.themes import hex_to_rgb, theme_color
    style = STYLE_TEXT.get(el.get('style'), STYLE_TEXT['body'])
    bold = el.get('bold', style['bold'])
    face = el.get('font') or (theme.title_font if style['bold'] else theme.body_font)
    for size in range(2 * el.get('size', style['size']), 11, -1):
        font = metric_font(face, size, bold) or _font(size, bold)
        lines = _wrap(draw, el['text'], font, w)
        if len(lines)*size*1.18 <= h and all(draw.textlength(line, font=font) <= w for line in lines):
            break
    for line in lines:
        offset = {'center': .5, 'right': 1}.get(el.get('align'), 0) * (w-draw.textlength(line, font=font))
        draw.text((x+offset, y), line, font=font, anchor='lt',
                  fill=hex_to_rgb(theme_color(theme, el.get('color') or style['color'])))
        y += round(size*1.18)


def drawing_box(el, width, height):
    """Preserve sub-percent ticks, borders and details of custom diagrams."""
    from studio.compose import pct
    x = min(width-1, pct(el.get('x'), width))
    y = min(height-1, pct(el.get('y'), height))
    w = min(width-x, max(1, pct(el.get('w'), width, 10)))
    h = min(height-y, max(1, pct(el.get('h'), height, 8)))
    return x, y, w, h
