import asyncio
import threading
import time
import uuid
from types import SimpleNamespace

import pytest

from app.billing.call_budget import model_call, reserve, settle, token_counts
from app.billing.plans import our_tokens, plan_for
from app.billing.quota import QuotaError, assert_can_use, billing_pool, billing_scope, billing_user, release_paid_hold
from app.config import get_settings  # noqa: F401
from app.db.engine import SyncSessionLocal
from app.db.models import Subscription, TokenReservation
from conversations import conversation_manager as manager


@pytest.fixture
def user():
    uid = 500_000_000 + uuid.uuid4().int % 100_000_000
    manager.set_subscription_tier(uid, "pro", 30, from_today=True)
    pool_token = billing_pool.set("chat")
    user_token = billing_user.set(None)
    yield uid
    release_paid_hold()
    billing_pool.reset(pool_token)
    billing_user.reset(user_token)


def leave_session(uid, remaining=10_000, pool="chat"):
    limit = plan_for("pro")["session_tokens"]
    manager.debit_plan_tokens(uid, pool, limit - remaining)
    return limit


def fake_client(create, inp=100):
    async def count(**kwargs):
        return SimpleNamespace(input_tokens=inp)
    return SimpleNamespace(responses=SimpleNamespace(create=create, input_tokens=SimpleNamespace(count=count)))


def request():
    return {"model": "gpt-6.2-sol", "input": "hello", "max_output_tokens": 1000}


def test_response_cap_refund_and_single_actual_debit(user):
    limit = leave_session(user)
    calls = []
    async def create(**kwargs):
        calls.append(kwargs)
        return SimpleNamespace(usage=SimpleNamespace(input_tokens=100, output_tokens=50,
            input_tokens_details=SimpleNamespace(cached_tokens=20)))
    asyncio.run(model_call(fake_client(create), request(), model="gpt-6-sol", user_id=user, responses=True))
    # Reserve 100 fresh input tokens at 20 units each, without predicting a hit.
    assert calls[0]["max_output_tokens"] == 400
    actual = (80 + 2 + 50) * 20  # 20 cached tokens billed at one tenth
    sub = manager.get_subscription(user)
    assert sub["session_chat_used"] == limit - 10_000 + actual
    assert sub["chat_tokens_used"] == limit - 10_000 + actual
    assert manager.get_month_usage(user)["gpt-6-sol"]["input"] == 100
    with SyncSessionLocal() as session:
        assert session.query(TokenReservation).filter_by(user_id=user).count() == 0


@pytest.mark.parametrize('provider_model', ['google/gemini-4-neon', 'google/gemini-4-neon-20261118'])
def test_provider_model_is_used_in_spend_breakdown_with_original_wallet_rate(user, provider_model):
    from app.billing.costs import spend_summary

    async def create(**kwargs):
        return SimpleNamespace(usage={'input_tokens': 100, 'output_tokens': 50,
                                      'cost': 0.00105, 'model': provider_model})

    route = 'gpt-6.2-astra'
    neon = 'google/gemini-4-neon'
    asyncio.run(model_call(fake_client(create), {**request(), 'model': neon}, model=route,
                           user_id=user, responses=True))
    summary = spend_summary(manager.get_day_usage(user))
    assert [row['model'] for row in summary['models']] == ['Gemini 4 Neon']
    assert summary['usd'] == round(0.00105, 4)
    assert manager.get_subscription(user)['chat_tokens_used'] == our_tokens(route, 100, 50)


def test_parallel_calls_cannot_reserve_the_same_remainder(user):
    leave_session(user)
    results = []
    def attempt():
        try:
            results.append(reserve(user, "chat", "gpt-6-sol", 100, 1000))
        except QuotaError:
            results.append(None)
    threads = [threading.Thread(target=attempt) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sum(result is not None for result in results) == 1
    hold, cap = next(result for result in results if result is not None)
    assert cap == 375
    settle(user, hold, 0)


def test_each_tool_hop_rechecks_remaining_budget(user):
    leave_session(user)
    calls = []
    async def create(**kwargs):
        calls.append(kwargs)
        return SimpleNamespace(usage=SimpleNamespace(input_tokens=100, output_tokens=350))
    async def run():
        client = fake_client(create)
        await model_call(client, request(), model="gpt-6-sol", user_id=user, responses=True)
        with pytest.raises(QuotaError):
            await model_call(client, request(), model="gpt-6-sol", user_id=user, responses=True)
    asyncio.run(run())
    assert len(calls) == 1


def test_provider_error_and_cancellation_refund_only_their_reservation(user):
    leave_session(user)
    before = manager.get_subscription(user)["chat_tokens_used"]
    async def fail(**kwargs):
        raise RuntimeError("provider unavailable")
    with pytest.raises(RuntimeError):
        asyncio.run(model_call(fake_client(fail), request(), model="gpt-6-sol", user_id=user, responses=True))
    assert manager.get_subscription(user)["chat_tokens_used"] == before
    async def run_cancel():
        started = asyncio.Event()
        async def create(**kwargs):
            started.set()
            await asyncio.Future()
        task = asyncio.create_task(model_call(fake_client(create), request(), model="gpt-6-sol", user_id=user, responses=True))
        await started.wait()
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    asyncio.run(run_cancel())
    assert manager.get_subscription(user)["chat_tokens_used"] == before


def test_abandoned_hold_is_recovered_before_precheck(user):
    leave_session(user)
    before = manager.get_subscription(user)["chat_tokens_used"]
    hold, _ = reserve(user, "chat", "gpt-6-sol", 100, 1000)
    with SyncSessionLocal() as session:
        row = session.get(TokenReservation, hold)
        row.expires_at = int(time.time()) - 1
        session.commit()
    assert manager.get_subscription(user)["chat_tokens_used"] == before


def test_old_hold_does_not_refund_new_session_or_reissued_subscription(user):
    leave_session(user)
    hold, _ = reserve(user, "chat", "gpt-6-sol", 100, 1000)
    with SyncSessionLocal() as session:
        sub = session.query(Subscription).filter_by(user_id=user).one()
        sub.session_started_at += 1
        sub.session_chat_used = 300
        session.commit()
    settle(user, hold, 0)
    assert manager.get_subscription(user)["session_chat_used"] == 300
    hold, _ = reserve(user, "chat", "gpt-6-sol", 100, 1000)
    manager.set_subscription_tier(user, "pro", 10, from_today=True)
    manager.debit_plan_tokens(user, "chat", 999)
    settle(user, hold, 0)
    assert manager.get_subscription(user)["chat_tokens_used"] == 999


def test_computer_keeps_attribution_and_missing_usage_does_not_reopen_shared_wallet(user):
    limit = leave_session(user, pool="computer")
    token = billing_pool.set("computer")
    async def create(**kwargs):
        return SimpleNamespace(usage=None)
    try:
        asyncio.run(model_call(fake_client(create), request(), model="gpt-6-sol", user_id=user, responses=True))
    finally:
        billing_pool.reset(token)
    sub = manager.get_subscription(user)
    assert sub["session_computer_used"] == limit
    assert sub["chat_tokens_used"] == 0


def test_child_tasks_refund_shared_initial_hold_only_once(user):
    manager.debit_plan_tokens(user, "chat", 500)
    assert_can_use(user)
    async def run():
        async def release():
            release_paid_hold()
        await asyncio.gather(release(), release())
    asyncio.run(run())
    assert manager.get_subscription(user)["chat_tokens_used"] == 500


def test_nested_attribution_is_restored_after_turn(user):
    @billing_scope
    async def nested(user_id=None):
        return billing_user.get()
    @billing_scope
    async def turn(user_id):
        assert await nested() == user_id
        assert await nested(123) == 123
        assert billing_user.get() == user_id
    asyncio.run(turn(user))
    assert billing_user.get() is None


def test_automatic_cache_creation_never_charges_more_than_fresh_input(user):
    limit = leave_session(user)
    async def create(**kwargs):
        return SimpleNamespace(usage=SimpleNamespace(input_tokens=100, output_tokens=50,
            input_tokens_details=SimpleNamespace(cached_tokens=0, cache_creation_input_tokens=20)))
    asyncio.run(model_call(fake_client(create), request(), model="gpt-6-sol", user_id=user, responses=True))
    actual = (100 + 50) * 20  # No automatic write surcharge
    assert manager.get_subscription(user)["session_chat_used"] == limit - 10_000 + actual
    assert token_counts({"prompt_tokens": 100, "completion_tokens": 50, "prompt_cache_hit_tokens": 20}) == (100, 50, 20, 0)


def test_open_hold_does_not_move_the_shown_remainder(user):
    from app.billing.call_budget import settled_for_display
    from app.billing.quota import usage_view

    limit = plan_for("pro")["session_tokens"]
    leave_session(user, remaining=limit // 2)
    before = usage_view(manager.get_subscription(user))["windows"]["shared"]["session"]["remaining"]
    hold, _ = reserve(user, "chat", "gpt-6-sol", 100, 1000)
    raw = usage_view(manager.get_subscription(user))["windows"]["shared"]["session"]["remaining"]
    shown = usage_view(settled_for_display(user, manager.get_subscription(user)))["windows"]["shared"]["session"]["remaining"]
    assert raw < shown == before
    settle(user, hold, 1000)
    after = usage_view(settled_for_display(user, manager.get_subscription(user)))["windows"]["shared"]["session"]["remaining"]
    assert after == before - 1000
    with SyncSessionLocal() as session:
        assert session.query(TokenReservation).filter_by(user_id=user).count() == 0


def test_reservation_migration_creates_and_reuses_runtime_table():
    from importlib.util import module_from_spec, spec_from_file_location
    from pathlib import Path
    from sqlalchemy import create_engine, inspect
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    path = Path(__file__).resolve().parents[1] / "alembic/versions/017_token_reservations.py"
    spec = spec_from_file_location("reservation_migration", path)
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    engine = create_engine("sqlite:///:memory:")
    with engine.begin() as connection, Operations.context(MigrationContext.configure(engine.connect())):
        module.upgrade()
        assert inspect(engine).has_table("token_reservations")
        assert "subscription_expires_at" in {col["name"] for col in inspect(engine).get_columns("token_reservations")}
        module.upgrade()  # Startup may already have created the table.
        module.downgrade()
        assert not inspect(engine).has_table("token_reservations")


def test_model_call_retries_inside_same_wallet_hold(user):
    limit = leave_session(user)
    calls = []

    async def fail(**kwargs):
        calls.append(("direct", kwargs["max_output_tokens"]))
        raise ConnectionError("upstream")

    async def fallback(error, request):
        assert isinstance(error, ConnectionError)
        calls.append(("reserve", request["max_output_tokens"]))
        return SimpleNamespace(usage=SimpleNamespace(input_tokens=100, output_tokens=50))

    asyncio.run(model_call(fake_client(fail), request(), model="gpt-6-sol", user_id=user,
                           responses=True, fallback_create=fallback))
    assert calls == [("direct", 400), ("reserve", 400)]
    actual = our_tokens("gpt-6-sol", 100, 50)
    assert manager.get_subscription(user)["session_chat_used"] == limit - 10_000 + actual


def test_openrouter_same_model_retry_only_for_provider_error(monkeypatch):
    import httpx
    from openai import RateLimitError
    import openai_client
    import openrouter_client

    async def create(**kwargs):
        assert kwargs == {"model": "openai/gpt-6.1-sol", "input": [], "store": False,
                          "extra_body": {"provider": {"require_parameters": True, "data_collection": "deny"}}}
        return "fallback"

    monkeypatch.setattr(openrouter_client, "_client_or_none",
                        lambda: SimpleNamespace(responses=SimpleNamespace(create=create)))
    request = {"model": "gpt-6.1-sol", "input": [], "truncation": "auto"}
    upstream = RateLimitError("limited", response=httpx.Response(429, request=httpx.Request("POST", "https://example.org")), body=None)
    assert asyncio.run(openai_client._openrouter_retry(upstream, request)) == "fallback"
    with pytest.raises(QuotaError):
        asyncio.run(openai_client._openrouter_retry(QuotaError("local limit"), request))


def test_rejected_first_request_does_not_start_five_hour_window(user, caplog):
    from logging import INFO

    with caplog.at_level(INFO), pytest.raises(QuotaError):
        reserve(user, "chat", "gpt-6-sol", 1_000_000, 1_000)
    view = manager.get_subscription(user)
    assert view["session_started_at"] == 0
    assert view["chat_tokens_used"] == 0
    assert "tier=pro window=session reason=context" in caplog.text


def test_maintenance_call_tracks_cost_without_debiting_admin_or_opening_wallet(user):
    from app.billing.call_budget import MAINTENANCE_USAGE_ID
    from app.db.models import UsageRecord

    user_token = billing_user.set(user)
    try:
        async def create(**kwargs):
            return SimpleNamespace(usage=SimpleNamespace(input_tokens=100, output_tokens=50, cost=0.06))
        asyncio.run(model_call(fake_client(create), request(), model="gpt-6-sol",
                               user_id=MAINTENANCE_USAGE_ID, responses=True))
    finally:
        billing_user.reset(user_token)
    assert manager.get_subscription(user)["chat_tokens_used"] == 0
    assert manager.get_day_usage(user) == {}
    with SyncSessionLocal() as session:
        assert session.query(Subscription).filter_by(user_id=MAINTENANCE_USAGE_ID).count() == 0
        rows = session.query(UsageRecord).filter_by(user_id=MAINTENANCE_USAGE_ID, model="gpt-6-sol").all()
        assert sum(row.estimated_usd for row in rows) == pytest.approx(0.06)


def test_exact_input_fits_near_limit_without_assuming_a_cache_hit(user):
    limit = leave_session(user, remaining=2400)
    async def create(**kwargs):
        assert kwargs["max_output_tokens"] == 20
        with pytest.raises(QuotaError):
            reserve(user, "computer", "gpt-6-sol", 100, 20, automatic_cache=True)
        return SimpleNamespace(usage=SimpleNamespace(input_tokens=100, output_tokens=20))
    asyncio.run(model_call(fake_client(create), request(),model="gpt-6-sol",user_id=user,responses=True))
    assert manager.get_subscription(user)["session_chat_used"] == limit


def test_explicit_write_reserves_premium_and_settles_actual_write(user):
    limit = leave_session(user)
    async def create(**kwargs):
        assert kwargs["max_output_tokens"] == 375
        return SimpleNamespace(usage=SimpleNamespace(input_tokens=100, output_tokens=50,
            input_tokens_details=SimpleNamespace(cache_creation_input_tokens=20)))
    req = dict(request(),extra_body={"cache_control":{"type":"ephemeral"}})
    asyncio.run(model_call(fake_client(create),req,model="gpt-6-sol",user_id=user,responses=True))
    actual = (80 + 25 + 50) * 20  # Explicit writes cost 125% of fresh input
    assert manager.get_subscription(user)["session_chat_used"] == limit - 10_000 + actual
