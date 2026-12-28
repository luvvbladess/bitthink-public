import asyncio
from unittest.mock import AsyncMock
from app.config import get_settings
from app.services import scientist_pair as pair
from app.billing.costs import model_cost_usd
from app.billing.plans import billed_multiplier
from app.services.model_registry import ASTRA_63, ASTRA_62, model_spec


def test_astra_price():
    assert model_spec(ASTRA_63).provider=='openai'
    assert model_spec(ASTRA_62).api_id=='google/gemini-4-neon'
    assert model_cost_usd(ASTRA_63,100000,1000)==.84 or abs(model_cost_usd(ASTRA_63,100000,1000)-.84)<1e-8
    assert model_spec(ASTRA_63).rates(272001)==(16,80,.8)
    assert billed_multiplier(ASTRA_63,272001)==160


def test_pair(monkeypatch):
    draft=('12 mm',[{'name':'file'}],'hidden',[{'link':'source'}])
    primary=AsyncMock(return_value=draft)
    messages=[dict(role='user',content='1250 mm 1:10')]
    review=AsyncMock(return_value='decimal')
    revise=AsyncMock(return_value='125 mm')
    monkeypatch.setattr(pair,'review',review)
    monkeypatch.setattr(pair,'reconcile',revise)
    result=asyncio.run(pair.run(primary,messages,user_id=7))
    assert result==('125 mm',*draft[1:])
    primary.assert_awaited_once_with(messages,model=ASTRA_63,user_id=7)
    review.assert_awaited_once_with('1250 mm 1:10','12 mm',7)
    review.side_effect=TimeoutError()
    assert asyncio.run(pair.run(primary,messages,user_id=7))==draft


def test_fallback():
    primary=AsyncMock(side_effect=[pair.FirstCallUnavailable(),('done',[],'',[])])
    assert asyncio.run(pair.run(primary,[],allowed_tools=frozenset()))[0]=='done'
    assert primary.await_args.kwargs==dict(model=ASTRA_62,allowed_tools=frozenset())
