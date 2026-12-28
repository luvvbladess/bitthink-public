import json

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.models import ComputerEvent, ComputerTask, User
from app.services import computer_tasks as queue, workspace_fs as fs


@pytest.fixture
def account(tmp_path, monkeypatch):
    from app.db.base import Base

    engine = create_engine('sqlite:///' + str(tmp_path / 'tasks.db'))
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(queue, 'SyncSessionLocal', sessions)
    email = 'parallel@example.com'
    with sessions.begin() as session:
        session.add(User(email=email, bot_user_id=97, role='user', password_hash='test'))
    return email


def test_same_account_claims_three_tasks_then_waits(account):
    ids = {queue.create_task(account, f'Задача {i}')['id'] for i in range(4)}
    running = [queue.claim() for _ in range(3)]
    assert len({row['id'] for row in running}) == 3
    assert queue.claim() is None
    queue.finish(running[0]['id'], run_number=running[0]['run_number'], release=False)
    assert queue.claim() is None
    queue.release_worker_lease(running[0]['id'], running[0]['run_number'])
    assert queue.claim()['id'] in ids - {row['id'] for row in running}


def test_legacy_shared_workspace_does_not_run_two_tasks_at_once(account):
    first = queue.create_task(account, 'Старая задача A')
    second = queue.create_task(account, 'Старая задача B')
    isolated = queue.create_task(account, 'Новая отдельная задача')
    with queue.SyncSessionLocal.begin() as session:
        for row in session.query(ComputerEvent).filter(ComputerEvent.task_id.in_([first['id'], second['id']])):
            row.detail = json.dumps({'selected_model': 'director'})
    claimed = [queue.claim()['id'], queue.claim()['id']]
    assert isolated['id'] in claimed
    assert len({first['id'], second['id']} & set(claimed)) == 1
    assert queue.claim() is None


def test_same_filename_and_exports_are_isolated_but_storage_quota_is_shared(tmp_path, monkeypatch):
    monkeypatch.setenv('WORKSPACES_DIR', str(tmp_path))
    first, second = '1' * 32, '2' * 32
    for scope, text in [(first, 'Первый'), (second, 'Второй')]:
        assert fs.dispatch(97, 'write', {'path': 'answer.txt', 'content': text, 'workspace_scope': scope}).startswith('Записал')
    for scope, expected in [(first, 'Первый'), (second, 'Второй')]:
        with fs.scoped_workspace(scope):
            assert fs.resolve_in_jail(97, 'answer.txt').read_text(encoding='utf-8') == expected
            files = json.loads(fs.collect_deliverables(97, 0, ['answer.txt']))
            assert [item['name'] for item in files] == ['answer.txt']
    assert not fs.resolve_in_jail(97, 'answer.txt').exists()
    assert fs.workspace_size(97) == len('ПервыйВторой'.encode())
    with pytest.raises(ValueError):
        fs.dispatch(97, 'read', {'path': 'answer.txt', 'workspace_scope': '../outside'})
