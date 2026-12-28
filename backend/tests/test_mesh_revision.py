import asyncio
import json
import struct
from types import SimpleNamespace
from unittest.mock import AsyncMock

from app.services import file_exchange, mesh_revision


def test_stl_section_paint_exports_materials_and_canvas(monkeypatch):
    from app.services.stl_colors import convert

    monkeypatch.setattr('canvas_intent.target_for_turn', lambda _: '/battery.html')
    convo = SimpleNamespace(owner_id=1, messages=[message('assistant', files=[
        {'name': 'battery.stl', 'url': '/battery.stl'},
        {'name': 'battery-3d.html', 'url': '/battery.html'},
    ]), message('assistant', 'Обработка файла завершилась ошибкой')])
    request = 'Раскрась в модели группы и секции'
    assert mesh_revision.revision_request(1, request, convo) == ('battery.stl', request)
    points = [(x, 0, 0, x + .4, 1, 0, x, 0, 1) for x in range(5)]
    stl = bytes(80) + struct.pack('<I', len(points))
    stl += b''.join(struct.pack('<12fH', 0, 0, 1, *p, 0) for p in points)
    glb, canvas, sections = convert(stl, 5)
    assert sections == 5
    assert mesh_revision.valid_export(glb, require_color=True)
    size = struct.unpack_from('<I', glb, 12)[0]
    doc = json.loads(glb[20:20 + size])
    assert len(doc['materials']) == 5
    assert glb[28 + size:] == b''.join(struct.pack('<9f', *p) for p in points)
    assert b'#3182ce' in canvas and b'#c64f72' in canvas


def message(role, content='', files=()):
    return SimpleNamespace(role=role, content=content, attachment={'files': files} if files else None)


def test_color_must_be_used_by_the_exported_mesh():
    doc = {'meshes': [{'primitives': [{'attributes': {'POSITION': 0}}]}],
           'accessors': [{'count': 3}],
           'materials': [{'pbrMetallicRoughness': {'baseColorFactor': [0.1, 0.4, 0.8, 1]}}]}

    def export():
        payload = json.dumps(doc).encode()
        payload += b' ' * (-len(payload) % 4)
        return (struct.pack('<4sIII4s', b'glTF', 2, 32 + len(payload), len(payload), b'JSON')
                + payload + struct.pack('<I4s', 4, b'BIN\0') + bytes(4))

    assert mesh_revision.valid_export(export())
    assert not mesh_revision.valid_export(export(), require_color=True)
    doc['meshes'][0]['primitives'][0]['material'] = 0
    assert mesh_revision.valid_export(export(), require_color=True)
    assert mesh_revision.material_guidance('Построй 3D-модель аккумулятора')
    assert not mesh_revision.material_guidance('Объясни, как построить 3D-модель')


def test_glb_checks_actual_vertex_data_and_node_references():
    from app.services.mesh_quality import glb_issue
    from app.services.stl_colors import convert

    triangle = struct.pack('<12fH', 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0)
    data, _, _ = convert(bytes(80) + struct.pack('<I', 1) + triangle, 2)
    assert not glb_issue(data)
    assert glb_issue(data[:-4])
    size = struct.unpack_from('<I', data, 12)[0]
    geometry = 28 + size
    assert 'координаты' in glb_issue(data[:geometry] + struct.pack('<f', float('nan')) + data[geometry + 4:])
    assert glb_issue(data.replace(b'"mesh":0', b'"mesh":9', 1))


def test_mesh_revision_uses_selected_version_and_resolves_continuation(monkeypatch):
    monkeypatch.setattr('canvas_intent.target_for_turn', lambda _: '/older.html')
    original = message('assistant', files=[{'name': 'original.glb', 'url': '/older.glb'},
                                          {'name': 'original-3d.html', 'url': '/older.html'}])
    new = message('assistant', files=[{'name': 'new.glb', 'url': '/new.glb'}])
    task = 'Две опоры висят, поправь модель.'
    conversation = SimpleNamespace(owner_id=1, messages=[original, new, message('user', task),
                                                         message('assistant', 'Нашёл зазор.')])
    assert mesh_revision.revision_request(1, task, conversation) == ('original.glb', task)
    assert mesh_revision.revision_request(1, 'Покрась модель в синий', conversation)[0] == 'original.glb'
    assert mesh_revision.revision_request(1, 'так сделай это', conversation)[1].startswith(task)
    assert mesh_revision.revision_request(2, task, conversation) is None
    assert mesh_revision.revision_request(1, 'Объясни, как поправить модель.', conversation) is None


def test_mesh_revision_retries_missing_export_and_only_returns_new_glb(monkeypatch):
    import openai_client

    monkeypatch.setattr(mesh_revision, 'uuid4', lambda: SimpleNamespace(hex='0123456789ab'))
    monkeypatch.setattr(file_exchange, 'import_attachment', lambda *_: json.dumps({
        'path': 'mesh-edit-0123456789/original.glb', 'sha256': 'old'}))
    worker = AsyncMock(return_value=('Вывод', [], '', []))
    monkeypatch.setattr(openai_client, 'get_chat_response', worker)
    payload = b'{"meshes":[{"primitives":[{"attributes":{"POSITION":0}}]}],"accessors":[{"count":3}]}'
    payload += b' ' * (-len(payload) % 4)
    geometry = b'\0' * 36
    data = (struct.pack('<4sIII4s', b'glTF', 2, 28 + len(payload) + len(geometry), len(payload), b'JSON')
            + payload + struct.pack('<I4s', len(geometry), b'BIN\0') + geometry)
    model = {'filename': 'mesh-edit-0123456789.glb', 'bytes': data}
    collect = AsyncMock(side_effect=[[{**model, 'bytes': b'broken'}], [model]])
    answer = asyncio.run(mesh_revision.execute_revision('original.glb', 'Измени модель', 1, 'gpt-6-sol', collect, AsyncMock()))
    assert answer[1] == [model]
    assert worker.await_count == 2
    assert 'заверши экспорт' in worker.call_args.args[0][0]['content']


def test_model_by_drawing_routes_but_advice_does_not():
    for text in ['Сделай модель по чертежу', 'Построй 3д сборку по эскизу', 'Смоделируй деталь по фото']:
        assert mesh_revision.build_request(text)
    for text in ['Как построить модель по чертежу?', 'Сделай презентацию по 3D-модели',
                 'Создай финансовую модель по фото', 'Сделай фото детали']:
        assert not mesh_revision.build_request(text)


def test_reference_batch_and_previous_turn(monkeypatch, tmp_path):
    from PIL import Image
    from conversations import conversation_manager
    for name in ('front', 'side', 'old'):
        Image.new('RGB', (32, 32), {'front':'black','side':'blue','old':'grey'}[name]).save(tmp_path / (name+'.png'))
    def picture(name):
        return {'type':'image', 'url':name+'.png'}
    convo = SimpleNamespace(owner_id=7, messages=[
        message('user', files=[picture('old')]), message('assistant'),
        message('user', files=[picture('front'),picture('side'),picture('side')]),
        message('assistant'), message('user','Уточни по чертежу')])
    monkeypatch.setattr(conversation_manager, 'conversation_for_turn', lambda uid: convo)
    monkeypatch.setattr(conversation_manager, '_attachment_disk_path', lambda item: tmp_path / item['url'])
    assert mesh_revision._revision_content(7, 'Измени цвет') == 'Измени цвет'
    parts = mesh_revision._revision_content(7, 'Исправь по чертежу')
    assert [part['type'] for part in parts] == ['text','image_url','image_url']
    assert parts[1] != parts[2]
    assert not mesh_revision.reference_parts(conversation_manager, 8, 'по чертежу')
    convo.messages.append(message('user', files=[picture('side')]))
    assert len(mesh_revision.reference_parts(conversation_manager, 7, 'Собери модель')) == 1


def _indexed_glb(indices=(0,1,2), invalid=False):
    points = [(0.,0.,0.), (1.,0.,0.), (0.,1.,0.)]*32
    if invalid:
        points[47] = (float('nan'),0.,0.)
    vertices = b''.join(struct.pack('<3f',*p) for p in points)
    binary = vertices + bytes(indices)
    doc={'asset':{'version':'2.0'}, 'nodes':[{'mesh':0}], 'scenes':[{'nodes':[0]}],
         'meshes':[{'primitives':[{'attributes':{'POSITION':0},'indices':1}]}],
         'buffers':[{'byteLength':len(binary)}],
         'bufferViews':[{'buffer':0,'byteLength':len(vertices)},
                        {'buffer':0,'byteOffset':len(vertices),'byteLength':len(indices)}],
         'accessors':[{'bufferView':0,'count':len(points),'componentType':5126,'type':'VEC3'},
                      {'bufferView':1,'count':len(indices),'componentType':5121,'type':'SCALAR'}]}
    payload=json.dumps(doc).encode()
    payload+=b' '*(-len(payload)%4)
    binary+=bytes(-len(binary)%4)
    return struct.pack('<4sIII4s',b'glTF',2,28+len(payload)+len(binary),len(payload),b'JSON')+payload+struct.pack('<I4s',len(binary),b'BIN\0')+binary


def test_preflight_before_registering_files(tmp_path, monkeypatch):
    import pytest
    from app.services.mesh_quality import glb_issue
    assert not glb_issue(_indexed_glb())
    assert 'координаты' in glb_issue(_indexed_glb(invalid=True))
    assert 'нулевой' in glb_issue(_indexed_glb((1,1,2)))
    assert 'треугольник' in glb_issue(_indexed_glb((1,2)))
    monkeypatch.setattr('app.services.workspace_fs.resolve_in_jail',lambda uid,name: tmp_path/name)
    calls=[]
    monkeypatch.setattr('turn_scope.request_file_export',calls.append)
    (tmp_path/'a.glb').write_bytes(_indexed_glb())
    (tmp_path/'b.glb').write_bytes(_indexed_glb((0,1,96)))
    with pytest.raises(ValueError,match='отсутствующую вершину'):
        file_exchange.export_files(7,['a.glb','b.glb'])
    assert not calls
    (tmp_path/'b.glb').write_bytes(_indexed_glb())
    file_exchange.export_files(7,['a.glb','b.glb'])
    assert calls==['a.glb','b.glb']


def test_stl_report_uses_actual_vertices(tmp_path, monkeypatch):
    import pytest
    monkeypatch.setattr('app.services.workspace_fs.resolve_in_jail',lambda uid,name: tmp_path/name)
    path=tmp_path/'bracket.stl'
    data=bytes(80)+struct.pack('<I12fH',1,0,0,1,-10,0,0,110,0,0,0,75,6,0)
    path.write_bytes(data)
    report=file_exchange.validate_exports(7,[path.name])[0]['stl_check']
    assert report['size_xyz']==[120,75,6]
    assert report['units']=='unspecified'
    path.write_bytes(data[:-1])
    with pytest.raises(ValueError,match='числом граней'):
        file_exchange.validate_exports(7,[path.name])


def test_world_space_export_checks(tmp_path, monkeypatch):
    import pytest
    monkeypatch.setattr('app.services.workspace_fs.resolve_in_jail',lambda uid,name: tmp_path/name)
    source = _indexed_glb()
    offset = 20 + struct.unpack_from('<I',source,12)[0]
    doc = json.loads(source[20:offset])
    # Only the three indexed vertices count. Add an unused outlier.
    binary = bytearray(source[offset:])
    struct.pack_into('<f',binary,8+36,123456.)
    doc['nodes'] = [
        {'children':[1,2], 'translation':[2,3,4], 'scale':[.001]*3,
         'rotation':[0,0,2**-.5,2**-.5]},
        {'mesh':0,'name':'base','scale':[2,1,1]},
        {'mesh':0,'name':'top','matrix':[1,0,0,0,0,1,0,0,0,0,1,0,2,0,0,1]},
    ]
    def check(spec=None):
        data=json.dumps(doc).encode()
        data+=b' '*(-len(data)%4)
        head=struct.pack('<4sIII4s',b'glTF',2,20+len(data)+len(binary),len(data),b'JSON')
        (tmp_path/'assembly.glb').write_bytes(head+data+binary)
        return file_exchange.validate_exports(7,['assembly.glb'],json.dumps(spec) if spec else None)[0]['glb_measurement']
    pair={'contacts':[['base','top']]}
    report=check(dict(pair,size_mm=[1,3,0],instances=2,names=['top']))
    assert report['instances']==2
    assert report['size_mm']==pytest.approx([1,3,0],abs=1e-6)
    assert 'bounds' not in report
    assert report['contacts_checked']==1 and '_surfaces' not in report
    json.dumps(report)
    with pytest.raises(ValueError,match='Зазор'):
        check({'clearances':[['base','top',0.5]]})
    # The translated triangles have overlapping boxes but disjoint surfaces.
    doc['nodes'][2]['matrix'][12:14]=[1.6,.8]
    with pytest.raises(ValueError,match='Поверхности'):
        check(pair)
    assert check({'clearances':[['base','top',.5]]})['clearances_checked']==1
    with pytest.raises(ValueError,match='Зазор'):
        check({'clearances':[['base','top',.6]]})
    doc['nodes'][2]['matrix'][12:14]=[2,0]
    scaled = dict(scale='1:10', original_size_mm=[10,30,0], parts={'base':[1,2,0]},
                  offsets=[{'from':'base','to':'top','xyz_mm':[0,1.5,0]}])
    assert check(scaled)['offsets_checked'] == 1
    with pytest.raises(ValueError,match='Масштаб'):
        check(dict(scaled, scale='1:100'))
    with pytest.raises(ValueError,match='Размер base'):
        check(dict(scaled, parts={'base':[2,1,0]}))
    with pytest.raises(ValueError,match='Смещение'):
        check(dict(scaled, offsets=[{'from':'top','to':'base','xyz_mm':[0,1.5,0]}]))
    with pytest.raises(ValueError,match='scale'):
        check(dict(scaled, scale='1:0'))
    with pytest.raises(ValueError,match='масштаб'):
        check({'size_mm':[1000,3000,0]})
    with pytest.raises(ValueError,match='экземпляров'):
        check({'instances':3})
    with pytest.raises(ValueError,match='Отсутствует'):
        check({'names':['support']})
    doc['nodes'][2]['matrix'][12]=3.9
    with pytest.raises(ValueError,match='1.9 мм'):
        check(pair)
    assert check()['instances']==2
    assert check(dict(pair,tolerance_mm=2))['instances']==2
    doc['nodes'][0]['children'].append(0)
    with pytest.raises(ValueError,match='цикл'):
        check()

def test_agent_geometry_context():
    from app.services.mesh_context import geometry_context
    def rules(*tasks):
        return geometry_context([dict(role='user',content=t) for t in tasks])
    first = 'Построй 3D модель судна'
    assert 'original_size_mm' in rules(first, 'Сделай судно в масштабе 1:10', 'Повтори')
    assert 'offsets' in rules([{'type':'text','text':first}])
    assert not rules(first, 'Объясни масштаб', 'Повтори')
    assert not rules(first, 'Создай презентацию', 'Повтори')
    assert not rules('Составь промпт для создания 3D модели')


def test_surface_geometry():
    import numpy as np
    import pytest
    from app.services.mesh_surfaces import Surface, distance_squared, within
    plane = np.array([[[0.,0,0],[4,0,0],[0,4,0]]])
    piercing = np.array([[[1.,1,-1],[1,1,1],[5,5,0]]])
    assert distance_squared(plane,piercing)==0
    inner = np.array([[[1.,1,2],[2,1,2],[1,2,2]]])
    assert distance_squared(plane,inner)==pytest.approx(4)
    a = np.array([[[-1.,0,0],[1,0,0],[0,-1,0]]])
    b = np.array([[[0.,-1,2],[0,1,2],[0,0,4]]])
    assert distance_squared(a,b)==pytest.approx(4)
    assert within(Surface(np.repeat(plane,100,axis=0)),Surface(piercing),.001,[1000,10000])
    with pytest.raises(ValueError,match='предел'):
        within(Surface(plane),Surface(piercing),.001,[100,0])

def test_mechanics_export(tmp_path, monkeypatch):
    import pytest
    import manifold3d as m
    import numpy as np
    monkeypatch.setattr('app.services.workspace_fs.resolve_in_jail',lambda uid,name: tmp_path/name)
    mesh=m.Manifold.cube().to_mesh()
    points=mesh.vert_properties[mesh.tri_verts].astype('<f4')
    binary=points.tobytes()
    doc={'asset':{'version':'2.0'},'buffers':[{'byteLength':len(binary)}],
         'bufferViews':[{'buffer':0,'byteLength':len(binary)}],
         'accessors':[{'bufferView':0,'count':points.size//3,'componentType':5126,'type':'VEC3'}],
         'meshes':[{'primitives':[{'attributes':{'POSITION':0}}]}],
         'nodes':[dict(name=n,mesh=0,translation=[x*.001,0,0],scale=[.001]*3)
                  for n,x in [('slider',-2),('stop',0)]],
         'scenes':[{'nodes':[0,1]}]}
    def run(**spec):
        data=json.dumps(doc).encode()
        data+=b' '*(-len(data)%4)
        head=struct.pack('<4sIII4s',b'glTF',2,28+len(data)+len(binary),len(data),b'JSON')
        (tmp_path/'part.glb').write_bytes(head+data+struct.pack('<I4s',len(binary),b'BIN\0')+binary)
        item=file_exchange.validate_exports(7,['part.glb'],json.dumps(spec))[0]
        json.dumps(item)
        return item['glb_measurement']['mechanics']
    solids=['slider','stop']
    assert run(solids=solids)['solid_pairs_tested']==1
    motion=dict(moving=['slider'],fixed=['stop'],steps=8)
    for kind in ('slide','insert'):
        with pytest.raises(ValueError,match='пересечение'):
            run(paths=[dict(motion,kind=kind,delta_mm=[4,0,0])])
    assert run(paths=[dict(motion,kind='insert',delta_mm=[0,5,0])])['path_samples']==[9]
    with pytest.raises(ValueError,match='пересечение'):
        run(paths=[dict(motion,kind='rotate',axis=[0,0,1],pivot_mm=[-.5,.5,.5],degrees=360)])
    doc['nodes'][0]['translation'][0]=-.001
    assert run(solids=solids)['solid_pairs_tested']==1
    doc['nodes'][0].update(translation=[.00025]*3,scale=[.0005]*3)
    with pytest.raises(ValueError,match='0.125'):
        run(solids=solids)
    doc['accessors'][0]['count']-=3
    with pytest.raises(ValueError,match='замкнутая'):
        run(solids=solids)


def test_fit_ranges():
    import pytest
    from app.services.mesh_mechanics import fit_ranges
    fit=dict(hole_mm=[10,10.02],shaft_mm=[9.97,9.99],required_mm=[.01,.05])
    assert fit_ranges([fit])==[[.01,.05]]
    with pytest.raises(ValueError,match='зазор'):
        fit_ranges([dict(fit,shaft_mm=[10,10.03])])
    assert fit_ranges([dict(fit,shaft_mm=[10.03,10.04],required_mm=[-.04,-.01])])==[[-.04,-.01]]
