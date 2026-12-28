import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.config import get_settings  # ensures bot_core is on sys.path
from app.services import server_search as ss
import web_scraper as ws
import marketplace_verification as mv


def test_wants_ru_location_and_wb_basket():
    assert ss._wants_ru_location("купить телефон") is True
    assert ss._wants_ru_location("https://www.ozon.ru/product/123/") is True
    assert ss._wants_ru_location("https://www.wildberries.ru/catalog/123/detail.aspx") is True
    assert ss._wants_ru_location("https://market.yandex.ru/card/a/123") is True
    assert ss._wants_ru_location("Python asyncio tutorial") is False

    assert ws._wb_basket_num(100) == "01"
    assert ws._wb_basket_num(2590) == "16"
    assert ws._wb_basket_num(2190) == "15"
    assert ws._wb_basket_num(5000) == "25"


def test_read_marketplace_via_openai_caches_and_cleans(monkeypatch):
    monkeypatch.setenv("OPENAI_SEARCH_FALLBACK", "1")
    monkeypatch.setattr(ss, "_resolve_openai_api_key", lambda: "sk-test-key")

    fake_resp = SimpleNamespace(
        output_text=(
            "1) Точное название: Смартфон Xiaomi 15 12/256 ГБ.\n"
            "2) Цена: 83 877 ₽ с картой, 97 250 ₽ без карты, пошлина ~12 595 ₽.\n"
            "3) Описание и характеристики: 6.36 AMOLED, Snapdragon 8 Elite, 5400 мАч.\n"
            "4) Отзывы: рейтинг 4.9 (99 отзывов). Плюсы: компактный. Минусы: цена.\ue200cite\ue201"
        )
    )
    calls = []

    async def fake_model_call(client, payload, **kwargs):
        calls.append(payload)
        return fake_resp

    with patch("app.billing.call_budget.model_call", new=fake_model_call):
        async def run():
            url = "https://www.ozon.ru/product/xiaomi-15-99999999/"
            first = await ss.read_marketplace_via_openai(url)
            second = await ss.read_marketplace_via_openai(url + "?utm_source=test")
            return first, second

        first, second = asyncio.run(run())

    assert "83 877 ₽" in first
    assert "\ue200" not in first
    assert first == second
    assert len(calls) == 1
    assert calls[0]["tools"][0]["user_location"] == {"type": "approximate", "country": "RU"}


def test_fetch_wildberries_cdn_parses_card_and_reviews():
    card_payload = {
        "imt_id": 1562645213,
        "imt_name": "Смартфон Xiaomi 15 12/256",
        "selling": {"brand_name": "Xiaomi"},
        "description": "Компактный флагман с экраном 6.36 AMOLED.",
        "options": [{"name": "Экран", "value": "6.36 AMOLED"}, {"name": "Память", "value": "12/256 ГБ"}],
    }
    fb_payload = {
        "valuation": "4.9",
        "feedbackCount": 42,
        "feedbacks": [
            {"productValuation": 5, "pros": "Отличная камера", "cons": "Нет зарядки", "text": "Очень доволен покупкой"},
        ],
    }

    class FakeResp:
        def __init__(self, status, data):
            self.status = status
            self._data = data

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def json(self, content_type=None):
            return self._data

    class FakeSession:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def get(self, url, **kwargs):
            if "card.json" in url:
                return FakeResp(200, card_payload)
            if "feedbacks2.wb.ru" in url:
                return FakeResp(200, fb_payload)
            return FakeResp(404, {})

    with patch.object(ws.aiohttp, "ClientSession", FakeSession):
        text = asyncio.run(ws._fetch_wildberries_cdn("https://www.wildberries.ru/catalog/259066510/detail.aspx"))

    assert "Название: Смартфон Xiaomi 15 12/256" in text
    assert "Бренд: Xiaomi" in text
    assert "https://basket-16.wbbasket.ru/vol2590/part259066/259066510/images/big/1.webp" in text
    assert "Экран: 6.36 AMOLED" in text
    assert "4.9 (42 шт.)" in text
    assert "ТЕКСТЫ ОТЗЫВОВ (1):" in text
    assert "Плюсы: Отличная камера" in text


def test_guard_answer_links_accepts_openai_search_and_wb_cdn():
    card = "https://www.ozon.ru/product/headphones-123/"
    journal = [
        {"live_verification": True, "status": "ok", "requested_url": card, "verified_url": card,
         "search": [{"reader": "openai_search", "read_status": "ok", "query": card}]}
    ]
    out = mv.guard_answer_links(f"[Товар]({card})", journal)
    assert f"[Товар]({card})" in out
    assert "не подтверждена" not in out

    wb_card = "https://www.wildberries.ru/catalog/259066510/detail.aspx"
    wb_journal = [
        {"live_verification": True, "status": "ok", "requested_url": wb_card, "verified_url": wb_card,
         "search": [{"reader": "wb_cdn", "read_status": "ok", "query": wb_card}]}
    ]
    wb_out = mv.guard_answer_links(f"[WB]({wb_card})", wb_journal)
    assert f"[WB]({wb_card})" in wb_out
