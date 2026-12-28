import asyncio
import pytest
from app.services import app_catalog as apps, chat_access
from app.auth import get_current_user
from app.main import app
from fastapi.testclient import TestClient
from app.core.repository import repo


@pytest.mark.parametrize('app_id',list(apps.APPS))
def test_fixed_routes(app_id):
    data=dict(catalog=app_id,token='1234:abc' if app_id=='telegram' else 'secretkey',account='123',site='test')
    for operation,route in apps.APPS[app_id][2].items():
        import re
        query='&'.join(k+'=abc' for k in re.findall(r'{(\w+)}',route))
        url,_,_,_=apps.prepare(data,operation+'?'+query)
        assert url.startswith('https://'+apps.APPS[app_id][1].format(site='test'))
        assert '{' not in url
    with pytest.raises(ValueError):
        asyncio.run(apps.read(data,'POST','profile'))
    for path in ['https://example.com','/profile?token=x','../other']:
        with pytest.raises(ValueError):
            apps.prepare(data,path)


def test_route_validation():
    with pytest.raises(ValueError):
        apps.prepare(dict(catalog='jira',site='bad.example',account='x',token='test'),'profile')
    with pytest.raises(ValueError):
        apps.prepare(dict(catalog='github',token='test'),'files?owner=x&repo=y&path=%2e%2e/foo')


def test_connect_and_use(monkeypatch):
    import computer_tools
    email='appcatalog@example.org'
    app.dependency_overrides[get_current_user]=lambda:email
    async def read(payload,method,path,probe=False):
        assert payload['token']=='testsecret'
        if probe:
            assert path=='profile'
        else:
            assert path=='repos'
            return 'repo-test'
    monkeypatch.setattr(apps,'read',read)
    try:
        c=TestClient(app)
        r=c.post('/connectors/apps/github',json=dict(token='testsecret'))
        assert r.status_code==200 and 'testsecret' not in r.text
        uid=repo._bot_id(email)
        cid=r.json()['id']
        assert 'repos' in chat_access.public_summary(uid)
        payload,err=chat_access.resolve(uid,'http',{'connector_id':cid})
        assert not err
        assert asyncio.run(computer_tools._http_request(payload,'GET','repos',None))=='repo-test'
        assert c.delete('/connectors/'+str(cid)).status_code==200
        assert not chat_access.resolve(uid,'http',{'connector_id':cid})[0]
    finally:
        app.dependency_overrides.clear()

