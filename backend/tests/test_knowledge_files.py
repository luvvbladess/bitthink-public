import base64
import io
import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.services import knowledge_files as files, project_memory as memory, project_evidence
from test_project_memory import owner


def test_sync_and_isolation(owner):
    _, uid, _ = owner
    client = TestClient(app)
    a, b = [memory.create(uid, title)['id'] for title in ('Первый','Второй')]
    path = f'/projects/{a}/knowledge'
    data = dict(folder='root', name='src/demo.py', content=base64.b64encode(b'def oldFunction(): pass').decode())
    first = client.post(path, json=data).json()
    assert first['revision'] == 1
    assert client.post(path+'/preview', json=[dict(name=data['name'],folder='root')]).json()==[1]
    assert client.post(path, json=data).json() == first
    assert memory.search(uid,a,'oldFunction')[0]['id'] == first['id']
    assert not memory.search(uid,b,'oldFunction')
    with pytest.raises(ValueError):
        files.check_project(uid+1,a)
    data['content'] = base64.b64encode(b'def newFunction(): pass').decode()
    assert client.post(path, json=data).status_code == 409
    updated = client.post(path, json=dict(data, revision=1)).json()
    assert updated['revision'] == 2 and updated['id'] == first['id']
    assert not memory.search(uid,a,'oldFunction')
    assert memory.search(uid,a,'newFunction')[0]['citation_url'].endswith('/2/0')
    memory.remove(uid,a,first['id'])
    assert client.post(path, json=dict(data, revision=2)).status_code != 200
    assert client.post(path, json=data).json()['id'] != first['id']


def test_pdf_page(owner):
    import fitz
    _,uid,_ = owner
    pid = memory.create(uid,'PDF')['id']
    with fitz.open() as pdf:
        for text in ['One','Needle42']:
            pdf.new_page().insert_text((20,40),text)
        body = files.extract('test.pdf',pdf.tobytes())
    memory.save(uid,pid,'test.pdf',body,'file')
    hit = memory.search(uid,pid,'Needle42')[0]
    assert project_evidence.read(uid,pid,hit['id'],1,hit['offset'])['page'] == 2


def test_office():
    from docx import Document
    from openpyxl import Workbook
    doc = Document()
    doc.add_table(rows=1, cols=1).cell(0,0).text = 'Тест'
    buf = io.BytesIO()
    doc.save(buf)
    assert 'Тест' in files.extract('file.docx',buf.getvalue())
    wb = Workbook()
    wb.active.append(['Стол',0])
    buf = io.BytesIO()
    wb.save(buf)
    assert 'строка 1 | Стол\t0' in files.extract('list.xlsx',buf.getvalue())


def test_drive(owner,monkeypatch):
    from types import SimpleNamespace
    import google_tools
    _,uid,_ = owner
    pid = memory.create(uid,'Диск')['id']
    monkeypatch.setattr(files.connectors,'get_secret',lambda u,c:(SimpleNamespace(type='google'),{}) if u==uid and c==1 else None)
    calls = []
    async def api(payload, method, url, **kwargs):
        calls.append(url)
        return b'ABCTest' if kwargs.get('raw') else {'name':'doc','mimeType':'application/vnd.google-apps.document','version':'8'}
    monkeypatch.setattr(google_tools,'api',api)
    path = f'/projects/{pid}/knowledge'
    client = TestClient(app)
    assert client.post(path,json=dict(connector=2,file_id='fid')).status_code == 400
    assert not calls
    assert client.post(path,json=dict(connector=1,file_id='fid')).json()['version']=='8'
    assert client.post(path,json=dict(connector=1,file_id='fid',version='8')).json()['unchanged']
    assert len(calls)==3 and calls[1].endswith('/export')
    assert memory.search(uid,pid,'ABCTest')[0]['source_url'].endswith('=fid')


@pytest.mark.parametrize('name',['.env','../demo.py','a/.git/x.txt','app.exe','node_modules/a.ts'])
def test_private(name):
    with pytest.raises(ValueError):
        files.extract(name,b'test')

