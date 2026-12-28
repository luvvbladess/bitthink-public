"""Pair each standalone 3D preview with its exported model."""
import base64
from functools import lru_cache
import html
import json
from pathlib import Path
import struct


@lru_cache(maxsize=1)
def _viewer():
    return Path(__file__).with_name('glb_viewer.bundle.js').read_text(encoding='utf-8')


def render(name, data):
    from app.services.mesh_quality import glb_issue

    if glb_issue(data):
        return None
    size = struct.unpack_from('<I', data, 12)[0]
    model = json.loads(data[20:20 + size])
    if {'KHR_draco_mesh_compression', 'KHR_texture_basisu'} & set(model.get('extensionsRequired', [])):
        return None
    if any('uri' in item and not item['uri'].startswith('data:')
           for key in ('buffers', 'images') for item in model.get(key, [])):
        return None
    title = html.escape(Path(name).stem)
    encoded = base64.b64encode(data).decode('ascii')
    return f'''<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src blob: data:; connect-src blob: data:">
<title>{title}</title>
<style>
body{{margin:0;height:100dvh;display:grid;grid-template-rows:minmax(0,1fr) auto;background:#0d1315;color:#e5edf0;font:14px system-ui}}
#stage{{min-height:0;overflow:hidden}}
canvas{{display:block;touch-action:none;cursor:grab}}
footer{{display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:9px 14px;background:#172024}}
button{{background:#253339;border:1px solid #495d65;border-radius:7px;color:inherit;padding:5px 10px}}
input{{flex:1;min-width:100px;accent-color:#21a3c7}}
</style></head>
<body><main id="stage"></main><footer><span id="status" role="status">Открываю модель…</span>
<input id="parts" aria-label="Количество видимых частей" type="range" min="1" disabled>
<button id="reset" type="button">Сбросить вид</button></footer>
<script id="model" type="text/plain">{encoded}</script><script>{_viewer()}</script></body></html>'''.encode()


def bind(files):
    by_name = {str(item.get('filename') or item.get('name') or '').casefold(): i
               for i, item in enumerate(files)}
    result = list(files)
    for item in files:
        name = str(item.get('filename') or item.get('name') or '')
        if not name.lower().endswith('.glb'):
            continue
        canvas_name = name[:-4] + '-3d.html'
        try:
            page = render(name, item.get('bytes'))
        except (OSError, ValueError, TypeError, KeyError):
            continue
        if not page:
            continue
        canvas = {'filename': canvas_name, 'bytes': page, 'mime_type': 'text/html', 'canvas': True}
        index = by_name.get(canvas_name.casefold())
        if index is None:
            result.append(canvas)
        else:
            result[index] = canvas
    return result
