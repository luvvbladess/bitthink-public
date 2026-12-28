"""Static GLB measurements in scene space. AABB separation can disprove contact only."""
import math
import re

import numpy as np


def _vector(node, field, default):
    values = node.get(field, default)
    if not isinstance(values, list) or len(values) != len(default) or not all(
        type(x) in (float, int) and math.isfinite(x) for x in values
    ):
        raise ValueError(f'неверное преобразование узла: {field}')
    return np.asarray(values, dtype=float)


def _local(node):
    if 'matrix' in node:
        matrix = _vector(node, 'matrix', [0]*16).reshape((4, 4), order='F')
        if not np.allclose(matrix[3], [0, 0, 0, 1]) or any(k in node for k in ('rotation','scale','translation')):
            raise ValueError('некорректная матрица узла')
        return matrix
    m = np.eye(4)
    q = _vector(node, 'rotation', [0, 0, 0, 1])
    norm = np.linalg.norm(q)
    if not math.isclose(norm, 1, abs_tol=.001):
        raise ValueError('неверный кватернион поворота')
    x, y, z, w = q / norm
    m[:3,:3] = np.array([
        [1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)],
        [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)],
        [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)],
    ]) * _vector(node, 'scale', [1, 1, 1])
    m[:3,3] = _vector(node, 'translation', [0, 0, 0])
    return m


def measure_scene(doc, arrays, report, wanted=()):
    surfaces = {}
    face_budget = 200000

    nodes = doc.get('nodes', [])
    if not doc.get('scenes'):
        return 'нет выбранной сцены'
    scene = doc.get('scene', 0)
    if type(scene) is not int or not 0 <= scene < len(doc['scenes']):
        raise ValueError('не найдена основная сцена')
    stack = [(i, np.eye(4)) for i in doc['scenes'][scene].get('nodes', [])]
    seen, bounds = set(), []
    budget = 6_000_000
    while stack:
        i, parent = stack.pop()
        if type(i) is not int or not 0 <= i < len(nodes) or i in seen:
            raise ValueError('цикл, повторный родитель или неверный индекс узла')
        seen.add(i)
        if len(seen) > 25000:
            return 'превышен предел измерения узлов'
        node = nodes[i]
        world = parent @ _local(node)
        if not np.isfinite(world).all():
            raise ValueError('нечисловая матрица расположения детали')
        stack.extend((j, world) for j in node.get('children', []))
        if 'mesh' not in node:
            continue
        if 'skin' in node or 'EXT_mesh_gpu_instancing' in node.get('extensions', {}):
            return 'скиннинг или GPU-инстансинг'
        mesh = doc['meshes'][node['mesh']]
        name = node.get('name') or mesh.get('name') or f'node-{i}'
        collect = isinstance(name,str) and name in wanted
        chunks = []
        lo, hi = np.full(3, np.inf), np.full(3, -np.inf)
        for part in mesh['primitives']:
            if id(part) not in arrays or part.get('targets'):
                return 'нужна отдельная проверка сжатой, сложной или большой сетки'
            vertices, ids = arrays[id(part)]
            count = len(vertices) if ids is None else len(ids)
            budget -= count
            if budget < 0:
                return 'превышен предел измерения вершин'
            if collect:
                if part.get('mode',4) != 4 or count % 3:
                    raise ValueError('Для проверки стыка нужны треугольники GLB.')
                face_budget -= count//3
                if face_budget < 0:
                    raise ValueError('Более 200000 граней у проверяемых деталей. Раздели проверку по узлам.')
            for start in range(0, count, 32768):
                batch = slice(start, start+32768)
                pts = vertices[batch] if ids is None else vertices[ids[batch]]
                coords = pts @ world[:3,:3].T + world[:3,3]
                if collect:
                    chunks.append(coords * 1000)
                lo = np.minimum(lo, coords.min(axis=0))
                hi = np.maximum(hi, coords.max(axis=0))
        if np.array_equal(lo, hi):
            raise ValueError(f'Деталь узла {i} сжата в точку. Проверь масштаб и преобразования.')
        if collect:
            triangles = np.concatenate(chunks).reshape(-1,3,3)
            normals = np.cross(triangles[:,1]-triangles[:,0], triangles[:,2]-triangles[:,0])
            valid = np.any(normals != 0, axis=1)
            if not np.any(valid):
                raise ValueError(f'Нет ненулевых граней у детали {name[:80]}')
            surfaces[name] = triangles[valid]
        bounds.append((name, lo*1000, hi*1000))
    if not bounds:
        raise ValueError('в активной сцене нет деталей')
    size = np.max([b[2] for b in bounds],axis=0) - np.min([b[1] for b in bounds],axis=0)
    if not np.isfinite(size).all():
        raise ValueError('не удалось измерить габариты')
    if wanted:
        report['_surfaces'] = surfaces
    report.update(size_mm=size.tolist(), instances=len(bounds), bounds=bounds)
    return ''


def contact_names(spec):
    from app.services.mesh_mechanics import solid_names
    names = solid_names(spec or {})
    for key in ('contacts','clearances'):
        rows = (spec or {}).get(key, [])
        if isinstance(rows,list):
            for row in rows:
                if isinstance(row,list):
                    names.update(x for x in row[:2] if isinstance(x,str))
    return names


def check_export(report, spec):
    surfaces = report.pop('_surfaces', {})
    bounds = report.pop('bounds', [])
    if not spec:
        return
    if not bounds:
        raise ValueError('Не удалось проверить сборку: ' + report.get('unmeasured', 'нет геометрии'))
    if not isinstance(spec, dict) or set(spec) - {'size_mm','instances','tolerance_mm','contacts','names','scale','original_size_mm','parts','offsets','clearances','solids','fits','paths'}:
        raise ValueError('Неверные поля проверки GLB')
    tol = spec.get('tolerance_mm', .01)
    if type(tol) not in (float,int) or not 0 <= tol <= 10000:
        raise ValueError('Неверный допуск в мм')
    if 'scale' in spec or 'original_size_mm' in spec:
        ratio = re.fullmatch(r'([1-9][0-9]{0,6})\s*:\s*([1-9][0-9]{0,6})', str(spec.get('scale','')).strip())
        if not ratio or 'original_size_mm' not in spec:
            raise ValueError('Укажи scale как 1:10 и исходные габариты XYZ original_size_mm вместе.')
        original = _vector(spec, 'original_size_mm', [0]*3)
        if np.any(original < 0) or not np.any(original):
            raise ValueError('Неверные исходные размеры')
        numerator, denominator = map(int, ratio.groups())
        scaled = original * (numerator / denominator)
        if not np.isfinite(scaled).all() or np.any(np.abs(scaled - report['size_mm']) > tol):
            actual = [round(x, 5) for x in report['size_mm']]
            raise ValueError(f'Масштаб {numerator}:{denominator} требует XYZ {scaled.tolist()} мм, измерено {actual} мм.')
        report['scale'] = f'{numerator}:{denominator}'
    if 'size_mm' in spec:
        target = _vector(spec, 'size_mm', [0]*3)
        if np.any(np.abs(target - report['size_mm']) > tol):
            actual = [round(x, 5) for x in report['size_mm']]
            raise ValueError(f'Габариты XYZ в мм {actual}, ожидалось {target.tolist()}. Проверь масштаб и оси GLB.')
    if 'instances' in spec and (type(spec['instances']) is not int or spec['instances'] != len(bounds)):
        raise ValueError(f"В сцене {len(bounds)} экземпляров вместо {spec['instances']}")
    by_name = {}
    for name, lo, hi in bounds:
        if isinstance(name, str):
            by_name[name] = (lo, hi) if name not in by_name else None
    def locate(name):
        if not isinstance(name, str) or not by_name.get(name):
            raise ValueError(f'Отсутствует деталь или имя неоднозначно: {str(name)[:80]}')
        return by_name[name]
    parts, offsets = spec.get('parts', {}), spec.get('offsets', [])
    if not isinstance(parts, dict) or not isinstance(offsets, list) or len(parts)+len(offsets)>500:
        raise ValueError('Нужны словарь parts и список offsets, суммарно до 500 проверок.')
    def compare(label, value, target):
        if not np.isfinite(value).all() or np.any(np.abs(value-target) > tol):
            raise ValueError(f'{label}: XYZ {value.round(5).tolist()} мм, ожидалось {target.tolist()} мм.')
    for name in parts:
        lo, hi = locate(name)
        expected = _vector(parts, name, [0]*3)
        if np.any(expected < 0):
            raise ValueError('Размеры деталей должны быть неотрицательными')
        compare(f'Размер {name[:80]}', hi-lo, expected)
    for entry in offsets:
        if not isinstance(entry, dict) or set(entry) != {'from','to','xyz_mm'} or entry['from']==entry['to']:
            raise ValueError('Укажи from, to и xyz_mm для смещения центров габаритов двух деталей.')
        a, b = locate(entry['from']), locate(entry['to'])
        delta = (b[0]-a[0])*0.5 + (b[1]-a[1])*0.5
        compare(f"Смещение {entry['from'][:80]} → {entry['to'][:80]}", delta, _vector(entry,'xyz_mm',[0]*3))
    if parts or offsets:
        report.update(parts_checked=len(parts), offsets_checked=len(offsets))
    names, pairs = spec.get('names', []), spec.get('contacts', [])
    if not isinstance(names, list) or not isinstance(pairs, list) or len(names)+len(pairs)>500:
        raise ValueError('Нужны списки имён и стыков (до 500 суммарно)')
    for name in names:
        locate(name)
    clearances = spec.get('clearances', [])
    if not isinstance(clearances,list) or len(clearances)+len(pairs)+len(names)>500:
        raise ValueError('Нужен список зазоров, до 500 проверок с учётом имён и стыков.')
    from app.services.mesh_surfaces import Surface, within
    trees = {}
    budget = [30000, 300000]
    def tree(name):
        if name not in surfaces:
            raise ValueError('Для проверки стыка нужны измеренные поверхности GLB.')
        if name not in trees:
            trees[name] = Surface(surfaces[name])
        return trees[name]
    for contact, rows in ((True,pairs), (False,clearances)):
        for pair in rows:
            if not isinstance(pair,list) or len(pair)!=(2 if contact else 3) or pair[0]==pair[1]:
                raise ValueError('Нужны два уникальных имени и для зазора минимальное расстояние в мм.')
            a, b = locate(pair[0]), locate(pair[1])
            label = f'{pair[0][:80]} и {pair[1][:80]}'
            gap = np.linalg.norm(np.maximum(0, np.maximum(a[0]-b[1], b[0]-a[1])))
            if contact:
                if gap > tol:
                    raise ValueError(f'Между {label} зазор не менее {gap:.5g} мм. Проверь стык.')
                if not within(tree(pair[0]), tree(pair[1]), tol, budget):
                    raise ValueError(f'Поверхности {label} разнесены более чем на {tol:g} мм. Проверь стык.')
            else:
                minimum = pair[2]
                if type(minimum) not in (int,float) or not tol < minimum <= 1e9:
                    raise ValueError('Минимальный зазор должен превышать допуск в мм.')
                limit = minimum - tol
                if gap < limit and within(tree(pair[0]), tree(pair[1]), math.nextafter(limit,0.), budget):
                    raise ValueError(f'Зазор между поверхностями {label} меньше {minimum:g} мм с учётом допуска.')
    if pairs or clearances:
        report.update(contacts_checked=len(pairs),clearances_checked=len(clearances),
                      contacts='Проверены расстояния между поверхностями сетки. Проникновение тел и площадь контакта не проверены.')

    if any(field in spec for field in ('solids','fits','paths')):
        from app.services.mesh_mechanics import validate
        report['mechanics'] = validate(spec, surfaces, locate)
