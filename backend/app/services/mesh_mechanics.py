"""Named solid checks for a static GLB. Run native booleans in a bounded child."""
import itertools
import json
import math
import os
import subprocess
import sys
from pathlib import Path

import numpy as np


def _numbers(value, count):
    if (not isinstance(value, list) or len(value) != count or
            any(type(x) not in (int,float) or not -1e9 <= x <= 1e9 for x in value)):
        raise ValueError(f'Нужны {count} числовых значений в допустимых пределах.')
    return np.array(value, dtype=float)


def _names(value, low=1):
    if (not isinstance(value,list) or not low <= len(value) <= 24 or
            not all(isinstance(n,str) and 0 < len(n) <= 128 for n in value) or len(set(value)) != len(value)):
        raise ValueError('Укажи уникальные имена узлов сборки (до 24).')
    return value


def solid_names(spec):
    names = set()
    if 'solids' in spec:
        names.update(_names(spec['solids'],2))
    paths = spec.get('paths',[])
    if not isinstance(paths,list) or len(paths)>12:
        raise ValueError('Ожидается список paths до 12 перемещений.')
    for path in paths:
        if not isinstance(path,dict):
            raise ValueError('Неверное описание движения.')
        moving, fixed = _names(path.get('moving')), _names(path.get('fixed'))
        if set(moving) & set(fixed):
            raise ValueError('Раздели подвижные и неподвижные детали.')
        names.update(moving + fixed)
    return names


def fit_ranges(fits):
    if not isinstance(fits,list) or len(fits)>50:
        raise ValueError('Нужен список fits до 50 посадок.')
    results = []
    for fit in fits:
        if not isinstance(fit,dict) or set(fit) != {'hole_mm','shaft_mm','required_mm'}:
            raise ValueError('Для посадки укажи интервалы hole_mm, shaft_mm, required_mm.')
        h,s,r = (_numbers(fit[k],2) for k in ('hole_mm','shaft_mm','required_mm'))
        if min(h[0],s[0]) <= 0 or any(v[0]>v[1] for v in (h,s,r)):
            raise ValueError('Проверь положительные диаметры и порядок границ посадки.')
        lo,hi = h[0]-s[1], h[1]-s[0]
        if lo < r[0]-1e-10 or hi > r[1]+1e-10:
            raise ValueError(f'Посадка №{len(results)+1}: зазор {lo:.8g}…{hi:.8g} мм выходит за {r.tolist()} мм.')
        results.append([round(float(lo),10),round(float(hi),10)])
    return results


def validate(spec, surfaces, locate):
    results = {}
    if 'fits' in spec:
        results['diametral_ranges_mm'] = fit_ranges(spec['fits'])
    names = sorted(solid_names(spec))
    if not names:
        return results
    for name in names:
        locate(name)
        if name not in surfaces:
            raise ValueError('Не найдены поверхности для объёмной проверки.')
    header = {'counts':[(n,len(surfaces[n])) for n in names],
              'paths':spec.get('paths',[]),'solids':spec.get('solids',[])}
    data = json.dumps(header).encode()+b'\n'+b''.join(surfaces[n].astype('<f8',copy=False).tobytes() for n in names)
    try:
        proc = subprocess.run([sys.executable,'-I',str(Path(__file__).resolve())],input=data,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,timeout=22,
                              env={**os.environ,'OPENBLAS_NUM_THREADS':'1','OMP_NUM_THREADS':'1'})
        if proc.returncode:
            raise ValueError('Объёмная проверка не завершена. Проверь замкнутость тел и упрости проверяемые узлы.')
        report = json.loads(proc.stdout)
    except (OSError,subprocess.TimeoutExpired,json.JSONDecodeError):
        raise ValueError('Не удалось завершить объёмную проверку. Раздели сборку на узлы.') from None
    if 'error' in report:
        raise ValueError(report['error'])
    return {**results, **report}


def _poses(path):
    steps = path.get('steps',24)
    if type(steps) != int or not 2 <= steps <= 120:
        raise ValueError('Укажи от 2 до 120 шагов движения.')
    kind = path.get('kind')
    fields = {'kind','moving','fixed','steps'}
    if kind in ('slide','insert') and set(path) <= fields | {'delta_mm'}:
        delta = _numbers(path.get('delta_mm'),3)
        if not np.any(delta):
            raise ValueError('Нулевой ход.')
        for i in range(steps+1):
            t = i/steps if kind=='slide' else 1-i/steps
            yield np.column_stack((np.eye(3),t*delta))
    elif kind=='rotate' and set(path) <= fields | {'axis','pivot_mm','degrees'}:
        axis = _numbers(path.get('axis'),3)
        pivot = _numbers(path.get('pivot_mm'),3)
        angle = _numbers([path.get('degrees')],1)[0]
        if np.linalg.norm(axis)<1e-12 or not 0 < abs(angle) <= 360:
            raise ValueError('Проверь ось и угол поворота.')
        x,y,z = axis/np.linalg.norm(axis)
        k = np.array([[0,-z,y],[z,0,-x],[-y,x,0]])
        for i in range(steps+1):
            a = math.radians(angle*i/steps)
            rot = np.eye(3)+math.sin(a)*k+(1-math.cos(a))*(k@k)
            yield np.column_stack((rot,pivot-rot@pivot))
    else:
        raise ValueError('Укажи slide/insert с delta_mm либо rotate с axis, pivot_mm и degrees.')


def _run(job,stream):
    import manifold3d as m
    bodies = {}
    for name,count in job['counts']:
        points = np.frombuffer(stream.read(count*72),dtype='<f8').reshape(-1,3)
        verts,ids = np.unique(points,axis=0,return_inverse=True)
        try:
            body = m.Manifold(m.Mesh64(verts,ids.reshape(-1,3).astype(np.uint64)))
        except m.ManifoldError:
            raise ValueError(f'{name}: нужна замкнутая ориентированная сетка без разрывов.') from None
        if body.status()!=m.Error.NoError or body.is_empty() or not math.isfinite(body.volume()) or body.volume()<=0:
            raise ValueError(f'{name}: нужна замкнутая ориентированная сетка с положительным объёмом.')
        bodies[name] = body
    comparisons = 0

    def check(a,b,first,where,initial=False):
        nonlocal comparisons
        comparisons += 1
        if comparisons > 4096:
            raise ValueError('Более 4096 сравнений. Раздели проверку на узлы.')
        second = bodies[b]
        u,v = first.bounding_box(), second.bounding_box()
        if any(u[i+3]<v[i] or v[i+3]<u[i] for i in range(3)):
            return
        if initial:
            raise ValueError(f'{where}: для начала вставки разведи габариты {a} и {b}.')
        common = first ^ second
        if common.status()!=m.Error.NoError or not math.isfinite(common.volume()):
            raise ValueError(f'Не удалось пересечь {a} и {b}.')
        if abs(common.volume()) > 1e-8:
            raise ValueError(f'{where}: пересечение {a} и {b}, объём {common.volume():.7g} мм³.')

    for a,b in itertools.combinations(job['solids'],2):
        check(a,b,bodies[a],'Сборка')
    samples = []
    for index,path in enumerate(job['paths'],1):
        for i,transform in enumerate(_poses(path)):
            for a in path['moving']:
                first = bodies[a].transform(transform)
                for b in path['fixed']:
                    check(a,b,first,f'Путь №{index}, шаг {i}/{path.get("steps",24)}',
                          path['kind']=='insert' and i==0)
        samples.append(i+1)
    return {'solid_pairs_tested':comparisons,'path_samples':samples,
            'scope':'Проверены указанные тела и дискретные положения. Между шагами столкновения не исключены.'}


if __name__ == '__main__':
    if sys.platform.startswith('linux'):
        import resource
        resource.setrlimit(resource.RLIMIT_CPU,(16,17))
        resource.setrlimit(resource.RLIMIT_AS,(2048*1024**2,2048*1024**2))
    try:
        print(json.dumps(_run(json.loads(sys.stdin.buffer.readline()),sys.stdin.buffer)))
    except ValueError as exc:
        print(json.dumps({'error':str(exc)[:500]}))
