"""Fenced checkpoints and conservative external-action receipts for cloud jobs.

An uncertain action is never replayed automatically. This is not a claim of
exactly-once execution in an external service; a crash requires readback there.
"""
import hashlib
import json
import time
from contextvars import ContextVar
from sqlalchemy import select
from app.db.models import ComputerTask, ComputerEvent
from app.db.engine import SyncSessionLocal
from app.services.computer_context import computer_task_id

task_run_number: ContextVar[int] = ContextVar("task_run_number", default=0)
logical_run: ContextVar[int] = ContextVar("logical_run", default=0)
resumed_journal: ContextVar[list | None] = ContextVar("resumed_journal", default=None)
steering_seen: ContextVar[int] = ContextVar('steering_seen', default=0)


def steering():
    if not computer_task_id.get():return steering_seen.get(), ''
    with SyncSessionLocal() as session:
        row = _task(session)
        events = list(session.scalars(select(ComputerEvent).where(ComputerEvent.task_id == row.id,
            ComputerEvent.kind == 'steering', ComputerEvent.id > steering_seen.get()).order_by(ComputerEvent.id).limit(10)))
        if not events:return steering_seen.get(), ''
        return events[-1].id, '\n\nУточнения пользователя (учти в дальнейшей работе):\n' + '\n'.join(e.detail for e in events)


async def consume_steering():
    import asyncio
    last, note = await asyncio.to_thread(steering)
    steering_seen.set(last)
    return note


def _task(session):
    tid = computer_task_id.get()
    row = session.scalar(select(ComputerTask).where(ComputerTask.id == tid).with_for_update()) if tid else None
    if not row or row.status != "running" or not row.enabled or row.run_number != task_run_number.get():
        raise ValueError("Запуск задачи уже остановлен. Действие не выполнено.")
    return row


def begin(task_id, run_number, resume):
    with SyncSessionLocal() as session:
        previous = session.scalar(select(ComputerEvent).where(ComputerEvent.task_id == task_id, ComputerEvent.kind == "run_scope").order_by(ComputerEvent.id.desc()).limit(1)) if resume else None
        group = json.loads(previous.detail)["logical_run"] if previous else run_number
        checkpoint = session.scalar(select(ComputerEvent).where(ComputerEvent.task_id == task_id, ComputerEvent.kind == "checkpoint").order_by(ComputerEvent.id.desc()).limit(1)) if resume else None
        data = json.loads(checkpoint.detail) if checkpoint else {}
        journal = data.get("journal", []) if data.get("logical_run") == group else []
        session.add(ComputerEvent(task_id=task_id, run_number=run_number, kind="run_scope", detail=json.dumps({"logical_run": group}), created_at=int(time.time())))
        session.commit()
        return group, journal


def save(journal, uid):
    if not computer_task_id.get(): return
    from app.security.redact import labeled_secret_spans, redact_text
    from app.services.connectors import secret_values
    secrets = secret_values(uid)

    def safe(text, limit):
        value = str(text or "")
        return redact_text(value, secrets + labeled_secret_spans(value))[:limit]

    clean = []
    for entry in journal[-12:]:
        # Search and live claims expire. Independently retain tool check receipts.
        keep_result = entry.get("status") == "ok" and not entry.get("search") and not entry.get("live_verification")
        checks = entry.get("validation_checks") or {}
        failures = entry.get("validation_failures") or {}
        if not (keep_result or checks or failures or entry.get('code_written')):
            continue

        item = {key: safe(entry.get(key), limit) for key, limit in (
            ("role", 150), ("task", 1800), ("model", 80), ("product_id", 160), ("product_phase", 80),
        )}
        item.update(round=entry.get("round", 0), status=entry.get("status", "error"),
                    result=safe(entry.get("result"), 6000) if keep_result else "Сохранены результаты проверок.")
        if checks or failures:
            item["validation_checks"] = dict(list(checks.items())[-12:])
            item["validation_failures"] = {
                key: {
                    "tool": safe(value.get("tool"), 40), "cwd": safe(value.get("cwd"), 300),
                    "invocation": [safe(part, 500) for part in value["invocation"][:20]]
                    if isinstance(value.get("invocation"), list) else safe(value.get("invocation"), 500),
                    "exit_code": value.get("exit_code"), "output": safe(value.get("output"), 1200),
                }
                for key, value in list(failures.items())[-12:] if isinstance(value, dict)
            }
            item["validation_failed"] = bool(item["validation_failures"])
        for flag in ("code_written", "code_change_checked"):
            if flag in entry:
                item[flag] = bool(entry[flag])
        clean.append(item)
    payload = json.dumps({"logical_run": logical_run.get(), "journal": clean}, ensure_ascii=False)
    with SyncSessionLocal() as session:
        row = _task(session)
        session.add(ComputerEvent(task_id=row.id, run_number=row.run_number, kind="checkpoint", detail=payload, created_at=int(time.time())))
        session.commit()


def external_action(name, args):
    if name == "http_request": return str(args.get("method", "GET")).upper() not in {"GET", "HEAD", "OPTIONS"}
    # Unknown MCP calls and arbitrary commands may mutate state.
    return name in {"project_result", "project_result_patch", "project_purchase_plan", "project_purchase_offer", "gmail_send", "google_mail_send", "mcp_call", "ssh_exec", "desktop_run_command", "site_login", "google_calendar_create", "google_drive_upload", "google_drive_folder", "google_docs_create", "google_sheets_create", "google_sheets_update"}


def reserve(name, args):
    fingerprint = hashlib.sha256(json.dumps([logical_run.get(), name, args], sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    with SyncSessionLocal() as session:
        row = _task(session)
        receipt = session.scalar(select(ComputerEvent).where(ComputerEvent.task_id == row.id, ComputerEvent.kind == "action_receipt", ComputerEvent.detail.like('%"key": "' + fingerprint + '"%')).order_by(ComputerEvent.id.desc()).limit(1))
        if receipt:
            data = json.loads(receipt.detail)
            if data["state"] == "done": return fingerprint, "Действие уже выполнено в этом запуске задачи; повтор не отправлялся. Сохранённый результат:\n" + data.get("result", "Проверьте результат в сервисе.")
            return fingerprint, "Действие уже запускалось, но его результат не подтверждён. Повтор заблокирован: сначала проверьте состояние во внешнем сервисе и попросите пользователя решить, нужен ли повтор."
        session.add(ComputerEvent(task_id=row.id, run_number=row.run_number, kind="action_receipt", detail=json.dumps({"key": fingerprint, "state": "pending", "tool": name}), created_at=int(time.time())))
        session.commit()
        return fingerprint, None


def complete(key, name, result, uid):
    from app.services.chat_access import redact_for_user
    result = redact_for_user(uid, str(result))[:8000]
    with SyncSessionLocal() as session:
        row = _task(session)
        session.add(ComputerEvent(task_id=row.id, run_number=row.run_number, kind="action_receipt", detail=json.dumps({"key": key, "state": "done", "tool": name, "result": result}, ensure_ascii=False), created_at=int(time.time())))
        session.commit()
