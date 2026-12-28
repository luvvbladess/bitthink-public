import json
import sys
from pathlib import Path

import pytest

BACKEND_ROOT = Path(__file__).resolve().parents[1]
for candidate in (BACKEND_ROOT, BACKEND_ROOT / "app" / "bot_core"):
    text = str(candidate)
    if text not in sys.path:
        sys.path.insert(0, text)

from app.services import file_exchange, workspace_fs
from app.services.sandbox_client import _parse_deliverables
from turn_scope import export_paths, turn_conversation


def _box(box_type: bytes, payload: bytes) -> bytes:
    size = 8 + len(payload)
    return size.to_bytes(4, "big") + box_type + payload


def _minimal_mp4() -> bytes:
    ftyp = _box(b"ftyp", b"isom" + (0).to_bytes(4, "big") + b"isomiso2mp41")
    moov = _box(b"moov", _box(b"mvhd", b"\x00" * 16))
    mdat = _box(b"mdat", b"\x00" * 32)
    return ftyp + moov + mdat


@pytest.fixture()
def ws_env(tmp_path, monkeypatch):
    monkeypatch.setenv("WORKSPACES_DIR", str(tmp_path))
    uid = 42
    root = workspace_fs.user_root(uid)
    video = root / "Club_H2.mp4"
    data = _minimal_mp4()
    video.write_bytes(data)
    return uid, root, video, data


@pytest.mark.parametrize("glb_check", [None, "", "   ", "{}", "null", "NULL", "none"])
def test_video_export_ignores_empty_glb_check(ws_env, glb_check):
    uid, _root, _video, data = ws_env
    with turn_conversation("conv-test-video"):
        files = file_exchange.validate_exports(uid, ["Club_H2.mp4"], glb_check)
        assert len(files) == 1
        assert files[0] == {"path": "Club_H2.mp4", "name": "Club_H2.mp4", "size": len(data)}
        resp = json.loads(file_exchange.register_exports(files))
        assert resp["status"] == "ok"
        assert export_paths() == ["Club_H2.mp4"]
        raw = workspace_fs.collect_deliverables(uid, 0, export_paths())
        parsed = _parse_deliverables(raw)
        assert len(parsed) == 1
        assert parsed[0]["filename"] == "Club_H2.mp4"
        assert parsed[0]["bytes"] == data


def test_video_export_normalizes_sandbox_and_root_prefixes(ws_env):
    uid, root, _video, data = ws_env
    raw_paths = [
        "/workspace/Club_H2.mp4",
        "./Club_H2.mp4",
        f"{root.resolve().as_posix()}/Club_H2.mp4",
    ]
    files = file_exchange.validate_exports(uid, raw_paths, None)
    assert len(files) == 1
    assert files[0]["path"] == "Club_H2.mp4"
    assert files[0]["size"] == len(data)


def test_video_export_normalizes_relative_workspace_prefix(ws_env):
    uid, _root, _video, data = ws_env
    files = file_exchange.validate_exports(uid, ["workspace/Club_H2.mp4"], "")
    assert len(files) == 1
    assert files[0]["path"] == "Club_H2.mp4"
    assert files[0]["size"] == len(data)


@pytest.mark.parametrize("bad_path", ["/etc/passwd", "../secret.mp4", "/workspace/../secret.mp4"])
def test_video_export_rejects_traversal_and_escape(ws_env, bad_path):
    uid, _root, _video, _data = ws_env
    with pytest.raises(ValueError):
        file_exchange.validate_exports(uid, [bad_path], None)


def test_non_empty_glb_check_still_validated(ws_env):
    uid, _root, _video, _data = ws_env
    with pytest.raises(ValueError, match="Неверный JSON glb_check"):
        file_exchange.validate_exports(uid, ["Club_H2.mp4"], "{bad")
    with pytest.raises(ValueError, match="Для glb_check укажи непустой объект и один GLB"):
        file_exchange.validate_exports(uid, ["Club_H2.mp4"], '{"size_mm":[1,1,1]}')
