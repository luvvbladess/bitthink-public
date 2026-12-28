"""Color the visible sections of an STL without modifying its triangles."""
import asyncio
import base64
from array import array
import json
import math
from pathlib import Path
import re
import struct
from uuid import uuid4

LIMIT = 220_000
PALETTE = ('#3182ce', '#d97732', '#119977', '#8b65c8', '#c64f72', '#667788')


def _triangles(data):
    count = struct.unpack_from('<I', data, 80)[0] if len(data) >= 84 else 0
    if count and len(data) == 84 + 50 * count:
        if count > LIMIT:
            raise ValueError('В STL больше 220 000 треугольников.')
        return [struct.unpack_from('<9f', data, 96 + 50 * i) for i in range(count)]
    if not data.lstrip().startswith(b'solid'):
        raise ValueError('Не удалось прочитать STL.')
    vertices = re.findall(rb'(?im)^\s*vertex[ \t]+([^\r\n]+)', data)
    if not vertices or len(vertices) % 3 or len(vertices) > 3 * LIMIT:
        raise ValueError('Не удалось прочитать треугольники STL или превышен лимит.')
    points = [tuple(map(float, vertex.split())) for vertex in vertices]
    if any(len(point) != 3 for point in points):
        raise ValueError('В STL есть вершины с неверными координатами.')
    return [points[i] + points[i + 1] + points[i + 2] for i in range(0, len(points), 3)]


def convert(data, count):
    triangles = _triangles(data)
    if any(not math.isfinite(x) or abs(x) > 1e30 for t in triangles for x in t):
        raise ValueError('В STL есть некорректные координаты.')
    low = [min(min(t[i::3]) for t in triangles) for i in range(3)]
    high = [max(max(t[i::3]) for t in triangles) for i in range(3)]
    axis = max(range(3), key=lambda i: high[i] - low[i])
    span = high[axis] - low[axis]
    if not span:
        raise ValueError('В STL нет геометрии с ненулевым размером.')
    groups = [array('f') for _ in range(count)]
    for t in triangles:
        center = sum(t[axis::3]) / 3
        index = min(count - 1, int((center - low[axis]) * count / span))
        groups[index].extend(t)

    colors = [PALETTE[i % len(PALETTE)] for i in range(count)]
    doc = {'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': [0]}],
           'nodes': [{'mesh': 0}], 'meshes': [{'primitives': []}],
           'bufferViews': [], 'accessors': [], 'materials': []}
    binary = bytearray()
    preview = []
    for color, group in zip(colors, groups):
        if not group:
            continue
        i = len(doc['accessors'])
        payload = group.tobytes()
        doc['bufferViews'].append({'buffer': 0, 'byteOffset': len(binary), 'byteLength': len(payload), 'target': 34962})
        binary.extend(payload)
        doc['accessors'].append({'bufferView': i, 'componentType': 5126, 'count': len(group) // 3,
                                 'type': 'VEC3', 'min': [min(group[k::3]) for k in range(3)],
                                 'max': [max(group[k::3]) for k in range(3)]})
        rgb = [int(color[k:k+2], 16) / 255 for k in (1, 3, 5)]
        linear = [v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in rgb]
        doc['materials'].append({'doubleSided': True, 'pbrMetallicRoughness': {
            'baseColorFactor': [*linear, 1], 'metallicFactor': 0, 'roughnessFactor': .8}})
        doc['meshes'][0]['primitives'].append({'attributes': {'POSITION': i}, 'material': i})
        stride = max(1, len(group) // 9 // 6500)
        sample = array('f', (value for j in range(0, len(group), stride * 9) for value in group[j:j+9]))
        preview.append([color, base64.b64encode(sample.tobytes()).decode('ascii')])
    doc['buffers'] = [{'byteLength': len(binary)}]
    meta = json.dumps(doc, separators=(',', ':')).encode()
    meta += b' ' * (-len(meta) % 4)
    glb = (struct.pack('<4sIII4s', b'glTF', 2, 28 + len(meta) + len(binary), len(meta), b'JSON')
           + meta + struct.pack('<I4s', len(binary), b'BIN\0') + binary)
    html = _VIEW.replace('__MESH__', json.dumps(preview)).replace('__CENTER__', json.dumps(
        [(a + b) * .5 for a, b in zip(low, high)])).replace('__SPAN__', str(span))
    return glb, html.encode(), len(preview)


async def color_revision(source, task, user_id, status):
    from app.services.file_exchange import original_file
    from app.services.mesh_revision import valid_export
    await status('Раскрашиваю секции STL и собираю холст')
    match = re.search(r'\b(\d{1,2})\s+(?:продольн\w*\s+)?секци\w*', task, re.I)
    count = int(match[1]) if match else 5
    if not 2 <= count <= 20:
        return 'Для окраски STL укажи от 2 до 20 визуальных секций.', [], '', []
    try:
        path = await asyncio.to_thread(original_file, user_id, source)
        def render():
            with path.open('rb') as handle:
                data = handle.read(35_000_001)
            if len(data) > 35_000_000:
                raise ValueError('STL больше 35 МБ.')
            return convert(data, count)
        glb, preview, painted = await asyncio.to_thread(render)
        if not valid_export(glb, require_color=True):
            raise ValueError('Проверка цветного GLB не прошла.')
    except (OSError, ValueError, OverflowError) as exc:
        return f'Не удалось раскрасить STL. {exc}', [], '', []
    stem = 'colored-' + Path(source).stem[:60] + '-' + uuid4().hex[:8]
    return (f'Готово. Выделил цветами {painted} визуальных секций вдоль модели. '
            'Границы цветов условные. Для точной окраски электрических групп нужна схема соединений.',
            [{'filename': stem + '.glb', 'bytes': glb},
             {'filename': stem + '-3d.html', 'bytes': preview}], '', [])


_VIEW = """<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Цветные секции 3D-модели</title><style>
body{margin:0;background:#101719;color:#e5edef;font:15px system-ui} canvas{width:100%;height:calc(100dvh - 52px);display:block;touch-action:none;cursor:grab}
footer{display:flex;align-items:center;gap:8px;padding:8px}button{color:inherit;background:#223139;border:1px solid #455963;border-radius:6px;padding:5px 12px}
</style><canvas aria-label="Цветные секции 3D-модели"></canvas><footer>
<button id="minus" aria-label="Уменьшить">−</button><button id="plus" aria-label="Увеличить">+</button><button id="reset">Сбросить вид</button>
<span>Перетащите модель для поворота</span></footer><script>
const groups=__MESH__, center=__CENTER__, span=__SPAN__;
const canvas=document.querySelector('canvas'), ctx=canvas.getContext('2d');
const mesh=groups.map(([color, bytes])=>[color,new Float32Array(Uint8Array.from(atob(bytes), c=>c.charCodeAt(0)).buffer)]);
let yaw=.55,pitch=.45,zoom=1,active=null,pending=false;
function draw(){
  pending=false; const w=canvas.clientWidth,h=canvas.clientHeight,d=Math.min(devicePixelRatio,2);
  canvas.width=w*d;canvas.height=h*d;ctx.scale(d,d);
  const a=Math.cos(yaw),b=Math.sin(yaw),c=Math.cos(pitch),s=Math.sin(pitch),k=Math.min(w,h)*.7*zoom/span;
  const project=(x,y,z)=>{x-=center[0];y-=center[1];z-=center[2];const depth=x*b+z*a;
    return [w/2+(x*a-z*b)*k,h/2-(y*c-depth*s)*k,y*s+depth*c];};
  const faces=[];
  for(const [color,points] of mesh)for(let i=0;i<points.length;i+=9){
    const p=project(...points.subarray(i,i+3)),q=project(...points.subarray(i+3,i+6)),r=project(...points.subarray(i+6,i+9));
    faces.push([p[2]+q[2]+r[2],p,q,r,color]);}
  faces.sort((x,y)=>x[0]-y[0]);
  for(const [,p,q,r,color] of faces){ctx.beginPath();ctx.moveTo(p[0],p[1]);ctx.lineTo(q[0],q[1]);ctx.lineTo(r[0],r[1]);ctx.closePath();
    ctx.fillStyle=color;ctx.fill();ctx.strokeStyle='#0003';ctx.lineWidth=.65;ctx.stroke();}
}
function render(){if(!pending){pending=true;requestAnimationFrame(draw);}}
canvas.onpointerdown=e=>{active=[e.clientX,e.clientY];canvas.setPointerCapture(e.pointerId);};
canvas.onpointermove=e=>{if(active){yaw+=(e.clientX-active[0])*.012;pitch+=(e.clientY-active[1])*.012;active=[e.clientX,e.clientY];render();}};
canvas.onlostpointercapture=()=>active=null;
function scale(n){zoom=Math.max(.3,Math.min(4,zoom*n));render();}
document.querySelector('#plus').onclick=()=>scale(1.2);
document.querySelector('#minus').onclick=()=>scale(1/1.2);
document.querySelector('#reset').onclick=()=>{yaw=.55;pitch=.45;zoom=1;render();};
new ResizeObserver(render).observe(canvas);render();
</script></html>"""
