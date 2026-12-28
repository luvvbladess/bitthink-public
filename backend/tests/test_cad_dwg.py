import asyncio
import io
import os
from pathlib import Path
from types import SimpleNamespace as NS

import ezdxf
import fitz
import pytest

from app.api.documents import DOCUMENT_EXTENSIONS
from app.bot_core import document_parser
from app.services import cad_parser, document_preview, engineering_io, workspace_fs


def _sample_dxf_bytes() -> bytes:
    doc = ezdxf.new("R2010")
    doc.header["$INSUNITS"] = 4
    doc.layers.add("ОБОРУДОВАНИЕ")
    doc.layers.add("ШТАМП")
    msp = doc.modelspace()
    msp.add_line((0, 0), (120, 0), dxfattribs={"layer": "ОБОРУДОВАНИЕ"})
    msp.add_line((120, 0), (120, 60), dxfattribs={"layer": "ОБОРУДОВАНИЕ"})
    msp.add_circle((60, 30), 12, dxfattribs={"layer": "ОБОРУДОВАНИЕ"})
    msp.add_text("Насос НЦ-50", dxfattribs={"layer": "ОБОРУДОВАНИЕ", "height": 5, "insert": (10, 40)})
    msp.add_mtext(r"{\fArial|b1;Ду50\PРу16}", dxfattribs={"layer": "ОБОРУДОВАНИЕ", "insert": (10, 15)})

    block = doc.blocks.new(name="TITLE_BLOCK")
    block.add_attdef("DOC_NO", insert=(0, 0), text="FP50-ТХМ.МЧ.rev.1")
    block.add_attdef("TITLE", insert=(0, 10), text="Узел насосный")

    paper = doc.layouts.new("Лист1")
    ref = paper.add_blockref("TITLE_BLOCK", insert=(0, 0), dxfattribs={"layer": "ШТАМП"})
    ref.add_auto_attribs({"DOC_NO": "FP50-ТХМ.МЧ.rev.1", "TITLE": "Монтажный чертёж"})

    dim = msp.add_linear_dim(base=(0, -15), p1=(0, 0), p2=(120, 0))
    dim.render()

    buf = io.StringIO()
    doc.write(buf)
    return buf.getvalue().encode("utf-8")


def test_clean_autocad_text_decodes_unicode_and_formatting():
    raw = r"{\fArial|b0|c204;\U+041D\U+0430\U+0441\U+043E\U+0441 \pxqc;%%c50\P\C1;Допуск %%p0.1, 45%%d}"
    cleaned = cad_parser._clean_autocad_text(raw)
    assert "Насос" in cleaned
    assert "Ø50" in cleaned
    assert "±0.1" in cleaned
    assert "45°" in cleaned
    assert "\n" in cleaned
    assert "\\fArial" not in cleaned


def test_cad_extensions_and_sniffing():
    assert ".dwg" in DOCUMENT_EXTENSIONS
    assert ".dxf" in DOCUMENT_EXTENSIONS
    assert ".dwg" in engineering_io.ALLOWED_SUFFIXES
    assert document_parser.sniff_document_kind(b"AC1021\x00\x00\x00\x00", "unknown.bin") == "dwg"
    assert document_parser.sniff_document_kind(b"", "plan.DWG") == "dwg"
    assert document_parser.sniff_document_kind(b"", "plan.dxf") == "dxf"


def test_extract_cad_text_and_render_preview_from_dxf():
    dxf_bytes = _sample_dxf_bytes()
    summary = cad_parser.extract_cad_text(dxf_bytes, "pump.dxf")
    assert "ОБОРУДОВАНИЕ" in summary
    assert "ШТАМП" in summary
    assert "Насос НЦ-50" in summary
    assert "Ду50" in summary
    assert "DOC_NO=FP50-ТХМ.МЧ.rev.1" in summary
    assert "120" in summary

    extracted = asyncio.run(document_parser.extract_text_from_file(dxf_bytes, "pump.dxf"))
    assert extracted is not None and "Насос НЦ-50" in extracted

    document_preview._cache.clear()
    meta = document_preview.preview(dxf_bytes, "pump.dxf")
    assert meta["pages"] >= 1
    png = document_preview.preview(dxf_bytes, "pump.dxf", page=1)
    assert png.startswith(b"\x89PNG")


def test_dwg_extraction_and_engineering_import_with_mocked_converter(monkeypatch, tmp_path):
    dxf_bytes = _sample_dxf_bytes()
    fake_dwg = b"AC1021\x00\x00\x00\x00" + b"\x00" * 64
    monkeypatch.setattr(cad_parser, "convert_dwg_to_dxf", lambda data, name="drawing.dwg", timeout=90: dxf_bytes)

    text = asyncio.run(document_parser.extract_text_from_file(fake_dwg, "FP50-ТХМ.МЧ.rev.1.dwg"))
    assert text is not None
    assert "AC1021 (AutoCAD 2007)" in text
    assert "Монтажный чертёж" in text

    monkeypatch.setenv("WORKSPACES_DIR", str(tmp_path / "ws"))
    upload_dwg = tmp_path / "FP50-test.dwg"
    upload_dwg.write_bytes(fake_dwg)

    import conversations

    fake_conv = NS(messages=[NS(attachment={"name": "FP50-test.dwg"})])
    monkeypatch.setattr(conversations.conversation_manager, "conversation_for_turn", lambda uid: fake_conv)
    monkeypatch.setattr(conversations.conversation_manager, "_attachment_disk_path", lambda entry: upload_dwg)

    with workspace_fs.scoped_workspace("0" * 32):
        inv = engineering_io.import_chat_file(42, "FP50-test.dwg")
        assert inv["status"] == "ok"
        assert inv["source_count"] == 1
        src = inv["sources"][0]
        assert src["needs_visual_read"] is True
        page_res = engineering_io.inspect_page(42, src["path"], page=1)
        assert page_res.image_data_url.startswith("data:image/png;base64,")
        with fitz.open(stream=cad_parser.render_cad_to_pdf(fake_dwg, "FP50-test.dwg"), filetype="pdf") as pdf:
            assert pdf.page_count >= 1


def test_reclaim_stale_space_frees_old_venv_and_preserves_active(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACES_DIR", str(tmp_path / "ws"))
    monkeypatch.setattr(workspace_fs, "QUOTA_BYTES", 1024)
    monkeypatch.setattr(workspace_fs, "_RECLAIM_HEADROOM_BYTES", 128)

    old_scope = "a" * 32
    cur_scope = "b" * 32
    with workspace_fs.scoped_workspace(old_scope):
        root_old = workspace_fs.user_root(77)
        venv_file = root_old / ".venv" / "lib" / "big.bin"
        venv_file.parent.mkdir(parents=True, exist_ok=True)
        venv_file.write_bytes(b"x" * 2048)
        os.utime(root_old, (1000, 1000))

    with workspace_fs.scoped_workspace(cur_scope):
        root_cur = workspace_fs.user_root(77)
        keep_file = root_cur / ".venv" / "keep.txt"
        keep_file.parent.mkdir(parents=True, exist_ok=True)
        keep_file.write_text("keep", encoding="utf-8")

        result = workspace_fs.write(77, "notes.txt", "ok")
        assert "Записал notes.txt" in result
        assert not (root_old / ".venv").exists()
        assert keep_file.exists()
