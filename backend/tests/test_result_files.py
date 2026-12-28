import io
from urllib.parse import parse_qsl, urlencode, urlsplit
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook

from app.api import conversations
from app.auth import get_current_user
from app.bot_core.db_conversations import DatabaseConversationManager
from app.config import get_settings
from app.db.engine import SyncSessionLocal
from app.db.project_models import Project, ProjectChat


def test_result_history_preserves_original_and_resolves_renamed_revision(tmp_path, monkeypatch):
    monkeypatch.setattr(get_settings(), 'UPLOAD_DIR', tmp_path)
    owner = 1_815_000_000 + uuid4().int % 1_000_000
    manager = DatabaseConversationManager()
    conv = manager.create_conversation(owner, title='Отчёт')
    current_account = ['owner']
    project_id = uuid4().hex
    with SyncSessionLocal() as session:
        session.add(Project(id=project_id, user_id=owner, name='Проект Склад', created_at=1))
        session.flush()
        session.add(ProjectChat(conversation_id=conv.id, project_id=project_id))
        session.commit()

    async def ensure_user(account):
        return owner if account == 'owner' else owner + 1
    monkeypatch.setattr(conversations.repo, 'ensure_user', ensure_user)

    def make_result(name, columns):
        workbook = Workbook()
        workbook.active.append(columns)
        filename = uuid4().hex + '.xlsx'
        workbook.save(tmp_path / filename)
        return manager.add_message(owner, 'assistant', 'Готово', conv_id=conv.id, attachment={
            'name': name, 'url': '/uploads/' + filename, 'status': 'done', 'type': 'generated',
        })

    request = manager.add_message(owner, 'user', 'Собери таблицу', conv_id=conv.id)
    original = make_result('Отчёт.xlsx', ['Имя', 'Дата', 'Сумма'])
    manager.add_message(owner, 'user', f'Правка результата #{original.db_id}: "Отчёт.xlsx"\n\nУдали последний столбец.', conv_id=conv.id)
    revised = make_result('Без суммы.xlsx', ['Имя', 'Дата'])
    manager.add_message(owner, 'user', 'Новая таблица', conv_id=conv.id)
    other = make_result('Отчёт.xlsx', ['Чужая задача'])

    app = FastAPI()
    app.include_router(conversations.router, prefix='/conversations')
    app.dependency_overrides[get_current_user] = lambda: current_account[0]
    client = TestClient(app)
    endpoint = f'/conversations/{conv.id}/files/result-versions'
    versions = client.get(endpoint, params={'name': 'Отчёт.xlsx', 'message_id': original.db_id}).json()
    assert [(row['version'], row['message_id']) for row in versions] == [(2, revised.db_id), (1, original.db_id)]
    assert len(client.get(endpoint, params={'name': 'Отчёт.xlsx', 'message_id': other.db_id}).json()) == 1
    for index, count in enumerate([2, 3]):
        response = client.get(versions[index]['download_url'])
        assert response.status_code == 200
        workbook = load_workbook(io.BytesIO(response.content))
        assert workbook.active.max_column == count

    parts = urlsplit(versions[0]['download_url'])
    forged = {**dict(parse_qsl(parts.query)), 'message_id': original.db_id}
    assert client.get(parts.path + '?' + urlencode(forged)).status_code == 403
    current_account[0] = 'stranger'
    assert client.get(endpoint, params={'name': 'Отчёт.xlsx'}).status_code == 404
    current_account[0] = 'owner'
    result = client.get('/conversations/library?results_only=true&limit=10').json()
    entries = {row['message_id']: row for row in result if row.get('conversation_id') == conv.id}
    assert set(entries) == {revised.db_id, other.db_id}
    assert entries[revised.db_id]['request_id'] == request.db_id
    assert entries[revised.db_id]['project_name'] == 'Проект Склад'
