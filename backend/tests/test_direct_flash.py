from datetime import datetime, timezone
import pytest
import openrouter_client as oc
from app.services.model_registry import direct_flash_route, DIRECT_FLASH, DIRECT_PEAK, model_spec
from app.billing.answer_usage import receipt_model


def test_flash_tariffs():
    for hour in range(24):
        route = direct_flash_route(datetime(2026,12,14,hour,tzinfo=timezone.utc))
        assert route == (DIRECT_PEAK if hour in (1,2,3,6,7,8,9) else DIRECT_FLASH)
        assert '1214' in receipt_model(route, 'deepseek-flash')
    assert direct_flash_route(datetime(2026,12,13,7,tzinfo=timezone.utc)) == DIRECT_FLASH
    assert model_spec(DIRECT_PEAK).rates() == (.30,1.20,.006)
    assert model_spec(DIRECT_FLASH).rates() == (.15,.60,.003)


def test_worker_scope(monkeypatch):
    monkeypatch.setattr(oc,'DEEPSEEK_API_KEY','fake')
    monkeypatch.setenv('BITTHINK_DIRECT_FLASH','1')
    for kind in ('extract_text','file_operation'):
        assert oc._direct_worker('glm-5.3-flash',kind)
        assert not oc._direct_worker('claude-haiku-5.5',kind)
    for kind in ('classify','build','small_edit',None):
        assert not oc._direct_worker('glm-5.3-flash',kind)
    monkeypatch.setenv('BITTHINK_DIRECT_FLASH','0')
    assert not oc._direct_worker('glm-5.3-flash','extract_text')
    monkeypatch.setenv('BITTHINK_DIRECT_FLASH','1')
    monkeypatch.setattr(oc,'DEEPSEEK_API_KEY','')
    assert not oc._direct_worker('glm-5.3-flash','extract_text')
