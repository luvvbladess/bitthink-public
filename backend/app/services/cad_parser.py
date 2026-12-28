"""CAD (.dwg / .dxf) parsing, text extraction, and bounded PDF/image rendering."""

from __future__ import annotations

import contextlib
import io
import json
import logging
import os
import re
import shutil
import subprocess
import tempfile
import threading
from collections import Counter
from pathlib import Path
from typing import Any, Optional

logger = logging.getLogger(__name__)

_DWG_MAGIC_RE = re.compile(rb"^AC10\d{2}")
_DWG_RELEASES = {
    b"AC1009": "AutoCAD R11/R12",
    b"AC1012": "AutoCAD R13",
    b"AC1014": "AutoCAD R14",
    b"AC1015": "AutoCAD 2000",
    b"AC1018": "AutoCAD 2004",
    b"AC1021": "AutoCAD 2007",
    b"AC1024": "AutoCAD 2010",
    b"AC1027": "AutoCAD 2013",
    b"AC1032": "AutoCAD 2018+",
}
_INSUNITS = {
    0: "без единиц",
    1: "дюймы",
    2: "футы",
    3: "мили",
    4: "мм",
    5: "см",
    6: "м",
    7: "км",
    10: "ярды",
}
_UNICODE_ESCAPE_RE = re.compile(r"\\U\+([0-9A-Fa-f]{4})")
_MIF_RE = re.compile(r"\\M\+[0-9]([0-9A-Fa-f]{4})")
_MTEXT_STACK_RE = re.compile(r"\\S([^;^#]*)[/#^]([^;]*);")
_MTEXT_CTRL_RE = re.compile(r"\\(?:[fFHWCQTAap][^;]*;|[LlOoKk~])")
_WHITESPACE_RE = re.compile(r"[ \t]+")
_RAW_TEXT_LIMIT = 450


def is_dwg_bytes(data: bytes) -> bool:
    return bool(data and _DWG_MAGIC_RE.match(data[:6]))


def is_dxf_bytes(data: bytes) -> bool:
    if not data:
        return False
    if data.startswith(b"AutoCAD Binary DXF\r\n\x1a\x00"):
        return True
    head = data[:4096].lstrip()
    return b"SECTION" in head and (b"HEADER" in head or b"ENTITIES" in head or b"TABLES" in head)


def dwg_version_label(data: bytes) -> str:
    code = bytes(data[:6])
    name = _DWG_RELEASES.get(code)
    try:
        tag = code.decode("ascii", errors="ignore")
    except Exception:
        tag = "DWG"
    return f"{tag} ({name})" if name else (tag or "DWG")


def _fix_utf8_mojibake(text: str) -> str:
    if not text or not any(ch in text for ch in ("Ð", "Ñ", "Р", "С")):
        return text
    if not any("\u00c0" <= ch <= "\u00ff" for ch in text):
        return text
    for enc in ("cp1252", "latin-1"):
        try:
            candidate = text.encode(enc).decode("utf-8")
            if any("А" <= ch <= "я" or ch in "Ёё" for ch in candidate):
                return candidate
        except (UnicodeEncodeError, UnicodeDecodeError):
            continue
    return text


def _clean_autocad_text(raw: str) -> str:
    """Decode AutoCAD unicode escapes/special glyphs and strip MTEXT formatting codes."""
    if not raw:
        return ""
    text = _fix_utf8_mojibake(str(raw))
    text = _UNICODE_ESCAPE_RE.sub(lambda m: chr(int(m.group(1), 16)), text)
    text = _MIF_RE.sub(lambda m: chr(int(m.group(1), 16)), text)
    text = text.replace("\\P", "\n").replace("\\~", " ")
    text = text.replace("%%c", "Ø").replace("%%C", "Ø")
    text = text.replace("%%d", "°").replace("%%D", "°")
    text = text.replace("%%p", "±").replace("%%P", "±")
    text = text.replace("%%%", "%")
    text = _MTEXT_STACK_RE.sub(lambda m: f"{m.group(1)}/{m.group(2)}".strip("/"), text)
    text = _MTEXT_CTRL_RE.sub("", text)
    text = text.replace("{", "").replace("}", "")
    lines = [_WHITESPACE_RE.sub(" ", line).strip() for line in text.splitlines()]
    cleaned = "\n".join(line for line in lines if line)
    if len(cleaned) > _RAW_TEXT_LIMIT:
        cleaned = cleaned[:_RAW_TEXT_LIMIT].rstrip() + "…"
    return cleaned


def _utf8_env() -> dict[str, str]:
    env = dict(os.environ)
    env["LC_ALL"] = "C.UTF-8"
    env["LANG"] = "C.UTF-8"
    return env


def convert_dwg_to_dxf(file_data: bytes, file_name: str = "drawing.dwg", timeout: int = 90) -> Optional[bytes]:
    """Convert binary DWG bytes to DXF using GNU LibreDWG (dwg2dxf)."""
    binary = shutil.which("dwg2dxf")
    if not binary or not file_data:
        return None
    suffix = Path(file_name or "drawing.dwg").suffix.lower()
    if suffix != ".dwg":
        suffix = ".dwg"
    with tempfile.TemporaryDirectory(prefix="dwg2dxf-") as work:
        work_dir = Path(work)
        src = work_dir / f"source{suffix}"
        out = work_dir / "output.dxf"
        src.write_bytes(file_data)
        attempts = [
            [binary, "-m", "-y", "-o", str(out), str(src)],
            [binary, "-y", "-o", str(out), str(src)],
            [binary, "--as", "r2010", "-y", "-o", str(out), str(src)],
            [binary, "--as", "r2007", "-y", "-o", str(out), str(src)],
            [binary, "--as", "r2000", "-y", "-o", str(out), str(src)],
        ]
        for idx, cmd in enumerate(attempts):
            out.unlink(missing_ok=True)
            try:
                proc = subprocess.run(
                    cmd,
                    cwd=work_dir,
                    env=_utf8_env(),
                    stdin=subprocess.DEVNULL,
                    capture_output=True,
                    timeout=timeout,
                    check=False,
                )
            except subprocess.TimeoutExpired:
                logger.warning("dwg2dxf timeout (%ss) on %s (attempt %d)", timeout, file_name, idx + 1)
                continue
            except OSError as exc:
                logger.warning("dwg2dxf execution error on %s: %s", file_name, exc)
                return None
            if out.is_file() and out.stat().st_size > 0:
                payload = out.read_bytes()
                if is_dxf_bytes(payload) or proc.returncode == 0:
                    return payload
    return None


def _collect_json_strings(node: Any, out: list[str], seen: set[str], max_items: int) -> None:
    if len(out) >= max_items:
        return
    if isinstance(node, dict):
        entity_name = str(node.get("entity") or node.get("object") or "")
        for key in ("text", "text_value", "default_value", "tag", "prompt"):
            val = node.get(key)
            if isinstance(val, str):
                cleaned = _clean_autocad_text(val)
                if cleaned and cleaned not in seen:
                    seen.add(cleaned)
                    out.append(cleaned)
                    if len(out) >= max_items:
                        return
        if entity_name in {"LAYER", "BLOCK_HEADER", "LAYOUT"}:
            name_val = node.get("name")
            if isinstance(name_val, str):
                cleaned = _clean_autocad_text(name_val)
                if cleaned and not cleaned.startswith("*") and cleaned not in seen:
                    seen.add(cleaned)
                    out.append(f"[{entity_name}] {cleaned}")
        for value in node.values():
            if isinstance(value, (dict, list)):
                _collect_json_strings(value, out, seen, max_items)
    elif isinstance(node, list):
        for item in node:
            if isinstance(item, (dict, list)):
                _collect_json_strings(item, out, seen, max_items)


def _extract_text_via_dwgread_json(
    file_data: bytes, file_name: str, max_chars: int, timeout: int = 90
) -> Optional[str]:
    binary = shutil.which("dwgread")
    if not binary or not file_data:
        return None
    with tempfile.TemporaryDirectory(prefix="dwgread-") as work:
        work_dir = Path(work)
        src = work_dir / "source.dwg"
        out = work_dir / "output.json"
        src.write_bytes(file_data)
        try:
            subprocess.run(
                [binary, "-O", "JSON", "-o", str(out), str(src)],
                cwd=work_dir,
                env=_utf8_env(),
                stdin=subprocess.DEVNULL,
                capture_output=True,
                timeout=timeout,
                check=False,
            )
        except Exception as exc:
            logger.warning("dwgread fallback failed on %s: %s", file_name, exc)
            return None
        if not out.is_file() or out.stat().st_size == 0:
            return None
        raw_text = out.read_text(encoding="utf-8", errors="replace")
    collected: list[str] = []
    seen: set[str] = set()
    try:
        parsed = json.loads(raw_text)
        _collect_json_strings(parsed, collected, seen, max_items=1200)
    except ValueError:
        for match in re.finditer(r'"(?:text|text_value|default_value|tag)"\s*:\s*"((?:\\.|[^"\\])*)"', raw_text):
            try:
                decoded = json.loads(f'"{match.group(1)}"')
            except ValueError:
                decoded = match.group(1)
            cleaned = _clean_autocad_text(decoded)
            if cleaned and cleaned not in seen:
                seen.add(cleaned)
                collected.append(cleaned)
                if len(collected) >= 1200:
                    break
    if not collected:
        return None
    header = [
        f"## Сводка чертежа: {file_name or 'drawing.dwg'}",
        f"- Формат: {dwg_version_label(file_data)}",
        f"- Извлечено текстовых записей через dwgread: {len(collected)}",
        "",
        "## Тексты и надписи",
    ]
    body = "\n".join(header + [f"- {item}" for item in collected])
    return body[:max_chars]


def _load_dxf_document(dxf_bytes: bytes):
    import ezdxf
    from ezdxf import recover

    with tempfile.TemporaryDirectory(prefix="ezdxf-load-") as work:
        path = Path(work) / "drawing.dxf"
        path.write_bytes(dxf_bytes)
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            for loader in (
                lambda: ezdxf.readfile(path, encoding="utf-8"),
                lambda: ezdxf.readfile(path),
            ):
                try:
                    return loader()
                except Exception:
                    continue
            doc, _auditor = recover.readfile(path, errors="ignore")
            return doc


def _entity_text(entity) -> str:
    kind = entity.dxftype()
    try:
        if kind in {"TEXT", "ATTRIB", "ATTDEF"}:
            return _clean_autocad_text(getattr(entity.dxf, "text", "") or "")
        if kind == "MTEXT":
            plain = entity.plain_text() if hasattr(entity, "plain_text") else getattr(entity, "text", "")
            return _clean_autocad_text(plain or "")
        if kind == "MULTILEADER":
            context = getattr(entity, "context", None)
            mtext = getattr(context, "mtext", None)
            if mtext is not None and getattr(mtext, "default_content", None):
                return _clean_autocad_text(mtext.default_content)
        if kind == "ACAD_TABLE":
            content = getattr(entity, "text_content", None)
            if isinstance(content, str):
                return _clean_autocad_text(content)
    except Exception:
        return ""
    return ""


def _dimension_text(entity) -> str:
    try:
        raw_override = _clean_autocad_text(getattr(entity.dxf, "text", "") or "")
        measurement = None
        if hasattr(entity, "get_measurement"):
            try:
                val = entity.get_measurement()
                if isinstance(val, (int, float)):
                    measurement = round(float(val), 3)
            except Exception:
                measurement = None
        if raw_override and raw_override != "<>":
            if "<>" in raw_override and measurement is not None:
                return raw_override.replace("<>", f"{measurement:g}")
            if measurement is not None and str(round(measurement)) not in raw_override:
                return f"{raw_override} (измер.: {measurement:g})"
            return raw_override
        if measurement is not None:
            return f"{measurement:g}"
    except Exception:
        return ""
    return ""


def _sorted_layouts(doc) -> list[Any]:
    # PaperSpace layouts carry title blocks, BOMs, and sheet notes first.
    paper = [ly for ly in doc.layouts if ly.name.lower() != "model"]
    paper.sort(key=lambda ly: getattr(ly.dxf, "taborder", 0))
    model = [ly for ly in doc.layouts if ly.name.lower() == "model"]
    return paper + model


def extract_cad_text(file_data: bytes, file_name: str = "", max_chars: int = 180_000) -> str:
    """Extract structured engineering inventory and text from a DWG or DXF file."""
    is_dwg = is_dwg_bytes(file_data) or Path(file_name or "").suffix.lower() == ".dwg"
    source_format = dwg_version_label(file_data) if is_dwg else "DXF"
    dxf_bytes = file_data

    if is_dwg:
        dxf_bytes = convert_dwg_to_dxf(file_data, file_name or "drawing.dwg")
        if not dxf_bytes:
            fallback = _extract_text_via_dwgread_json(file_data, file_name or "drawing.dwg", max_chars)
            if fallback:
                return fallback
            if not shutil.which("dwg2dxf") and not shutil.which("dwgread"):
                return (
                    f"Файл DWG ({source_format}, {len(file_data)} байт): "
                    "конвертер LibreDWG (`dwg2dxf`) не установлен на сервере."
                )
            return (
                f"Файл DWG ({source_format}, {len(file_data)} байт): "
                "не удалось декодировать бинарную структуру DWG."
            )

    try:
        doc = _load_dxf_document(dxf_bytes)
    except Exception as exc:
        if is_dwg:
            fallback = _extract_text_via_dwgread_json(file_data, file_name or "drawing.dwg", max_chars)
            if fallback:
                return fallback
        return f"Не удалось прочитать CAD-файл {file_name or ''}: {type(exc).__name__}"

    dxfversion = getattr(doc, "dxfversion", "?")
    units_code = 0
    try:
        units_code = int(doc.header.get("$INSUNITS", 0) or 0)
    except Exception:
        units_code = 0
    units_label = _INSUNITS.get(units_code, f"код {units_code}")

    msp = doc.modelspace()
    extents_str = "не определены"
    try:
        extmin = doc.header.get("$EXTMIN")
        extmax = doc.header.get("$EXTMAX")
        if extmin is not None and extmax is not None and (extmax[0] > extmin[0] or extmax[1] > extmin[1]):
            w = extmax[0] - extmin[0]
            h = extmax[1] - extmin[1]
            extents_str = f"X [{extmin[0]:.1f} .. {extmax[0]:.1f}], Y [{extmin[1]:.1f} .. {extmax[1]:.1f}] ({w:.1f} × {h:.1f})"
        elif len(msp) <= 2000:
            from ezdxf import bbox

            box = bbox.extents(msp, fast=True)
            if box.has_data:
                extents_str = f"X [{box.extmin.x:.1f} .. {box.extmax.x:.1f}], Y [{box.extmin.y:.1f} .. {box.extmax.y:.1f}] ({box.size.x:.1f} × {box.size.y:.1f})"
    except Exception:
        extents_str = "не определены"

    entity_counts: Counter[str] = Counter()
    layer_counts: Counter[str] = Counter()
    block_counts: Counter[str] = Counter()
    layout_summary: list[str] = []
    attrib_blocks: list[str] = []
    seen_attrib_blocks: set[str] = set()
    dimensions: list[str] = []
    seen_dims: set[str] = set()
    texts_by_group: dict[tuple[str, str], list[str]] = {}
    seen_texts: set[str] = set()

    for ly in _sorted_layouts(doc):
        ly_count = 0
        for entity in ly:
            ly_count += 1
            kind = entity.dxftype()
            entity_counts[kind] += 1
            layer = _fix_utf8_mojibake(str(getattr(entity.dxf, "layer", "0") or "0"))
            layer_counts[layer] += 1

            if kind == "INSERT":
                bname = _fix_utf8_mojibake(str(getattr(entity.dxf, "name", "") or ""))
                if bname and not bname.startswith("*"):
                    block_counts[bname] += 1
                attribs = getattr(entity, "attribs", None) or []
                pairs = []
                for attr in attribs:
                    tag = _clean_autocad_text(getattr(attr.dxf, "tag", "") or "")
                    val = _clean_autocad_text(getattr(attr.dxf, "text", "") or "")
                    if val:
                        pairs.append(f"{tag}={val}" if tag else val)
                if pairs and len(attrib_blocks) < 250:
                    entry = f"[{ly.name} · {bname or 'BLOCK'}] " + "; ".join(pairs)
                    if entry not in seen_attrib_blocks:
                        seen_attrib_blocks.add(entry)
                        attrib_blocks.append(entry)
            elif kind == "DIMENSION":
                dtext = _dimension_text(entity)
                if dtext and dtext not in seen_dims and len(dimensions) < 250:
                    seen_dims.add(dtext)
                    dimensions.append(dtext)
            else:
                txt = _entity_text(entity)
                if txt and txt not in seen_texts:
                    seen_texts.add(txt)
                    texts_by_group.setdefault((ly.name, layer), []).append(txt)
        layout_summary.append(f"{ly.name} ({ly_count} объектов)")

    # Also inspect named block definitions for static title-block / legend TEXT/MTEXT.
    for block in doc.blocks:
        bname = getattr(block, "name", "") or ""
        if bname.startswith("*"):
            continue
        for entity in block:
            if entity.dxftype() in {"TEXT", "MTEXT"}:
                txt = _entity_text(entity)
                if txt and txt not in seen_texts:
                    seen_texts.add(txt)
                    texts_by_group.setdefault((f"Блок {bname}", str(getattr(entity.dxf, "layer", "0") or "0")), []).append(txt)

    total_entities = sum(entity_counts.values())
    top_types = ", ".join(f"{k}: {v}" for k, v in entity_counts.most_common(12)) or "нет"

    sections: list[str] = [
        f"## Сводка чертежа: {file_name or 'drawing'}",
        f"- Формат: {source_format} (DXF {dxfversion})",
        f"- Единицы чертежа ($INSUNITS): {units_label}",
        f"- Габариты ModelSpace: {extents_str}",
        f"- Всего объектов во всех пространствах: {total_entities} ({top_types})",
        f"- Листы / пространства: {', '.join(layout_summary) or 'Model'}",
        "",
        "## Слои (топ по числу объектов)",
    ]
    for layer, count in layer_counts.most_common(60):
        sections.append(f"- {layer}: {count}")

    if block_counts:
        sections.append("")
        sections.append("## Блоки (вставки)")
        for bname, count in block_counts.most_common(60):
            sections.append(f"- {bname}: {count}")

    if attrib_blocks:
        sections.append("")
        sections.append("## Атрибуты блоков (штамп, маркировка, позиции)")
        sections.extend(f"- {item}" for item in attrib_blocks)

    if dimensions:
        sections.append("")
        sections.append("## Размеры (DIMENSION)")
        sections.append(", ".join(dimensions))

    if texts_by_group:
        sections.append("")
        sections.append("## Тексты и надписи")
        for (ly_name, layer), items in texts_by_group.items():
            sections.append(f"### {ly_name} / слой {layer}")
            for item in items:
                sections.append(f"- {item}")

    output = "\n".join(sections)
    if len(output) > max_chars:
        output = output[:max_chars].rstrip() + "\n\n[…часть текстовых записей обрезана по лимиту…]"
    return output


_FONT_LOCK = threading.Lock()
_FONTS_READY = False


def _ensure_ezdxf_fonts() -> None:
    global _FONTS_READY
    if _FONTS_READY:
        return
    with _FONT_LOCK:
        if _FONTS_READY:
            return
        try:
            from ezdxf.fonts import fonts

            fonts.build_system_font_cache()
            fonts.load()
        except Exception:
            logger.debug("ezdxf font cache warm-up skipped", exc_info=True)
        _FONTS_READY = True


def render_cad_to_pdf(file_data: bytes, file_name: str = "", max_layouts: int = 10) -> Optional[bytes]:
    """Render PaperSpace sheets (preferred) and ModelSpace of DWG/DXF to a vector PDF."""
    is_dwg = is_dwg_bytes(file_data) or Path(file_name or "").suffix.lower() == ".dwg"
    dxf_bytes = convert_dwg_to_dxf(file_data, file_name or "drawing.dwg") if is_dwg else file_data
    if not dxf_bytes:
        return None
    try:
        doc = _load_dxf_document(dxf_bytes)
    except Exception as exc:
        logger.warning("Failed to load CAD for preview (%s): %s", file_name, exc)
        return None

    try:
        import fitz
        from ezdxf.addons.drawing import Frontend, RenderContext, config, layout as drawing_layout, pymupdf
    except Exception as exc:
        logger.warning("CAD preview dependencies unavailable: %s", exc)
        return None

    _ensure_ezdxf_fonts()

    class _SafeFrontend(Frontend):
        def draw_mtext_entity(self, mtext, properties):
            try:
                super().draw_mtext_entity(mtext, properties)
            except Exception:
                try:
                    self.draw_simple_mtext(mtext, properties)
                except Exception:
                    pass

        def draw_entity(self, entity, properties):
            try:
                super().draw_entity(entity, properties)
            except Exception:
                pass

    valid_blocks = set(doc.blocks.block_names())

    def _keep_entity(entity) -> bool:
        dxftype = entity.dxftype()
        if dxftype == "INSERT" and getattr(entity.dxf, "name", "") not in valid_blocks:
            return False
        if dxftype in {"ACAD_PROXY_ENTITY", "VIEWPORT"}:
            return False
        return True

    color_policy = getattr(config.ColorPolicy, "COLOR_SWAP_BW", config.ColorPolicy.BLACK)
    cfg = config.Configuration(
        background_policy=config.BackgroundPolicy.WHITE,
        color_policy=color_policy,
        hatch_policy=config.HatchPolicy.IGNORE,
        line_policy=config.LinePolicy.SOLID,
        max_flattening_distance=2.0,
    )
    context = RenderContext(doc)

    # Prefer non-empty PaperSpace layouts; include ModelSpace as well for full geometry preview.
    ordered = _sorted_layouts(doc)
    paper_candidates = [ly for ly in ordered if ly.name.lower() != "model" and len(ly) > 0]
    model_candidates = [ly for ly in ordered if ly.name.lower() == "model" and len(ly) > 0]
    candidates = paper_candidates[:max_layouts]
    if len(candidates) < max_layouts and model_candidates:
        if not paper_candidates or len(paper_candidates) <= 3:
            candidates.extend(model_candidates[:1])

    merged = fitz.open()
    try:
        for ly in candidates:
            try:
                backend = pymupdf.PyMuPdfBackend()
                with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                    _SafeFrontend(context, backend, config=cfg).draw_layout(ly, filter_func=_keep_entity)
                page = None
                if ly.name.lower() != "model":
                    try:
                        page = drawing_layout.Page.from_dxf_layout(ly)
                    except Exception:
                        page = None
                if page is None or getattr(page, "width", 0) <= 0 or getattr(page, "height", 0) <= 0:
                    page = drawing_layout.Page(
                        297,
                        210,
                        drawing_layout.Units.mm,
                        margins=drawing_layout.Margins.all(6),
                    )
                pdf_bytes = backend.get_pdf_bytes(page)
                if not pdf_bytes:
                    continue
                with fitz.open(stream=pdf_bytes, filetype="pdf") as sheet_pdf:
                    if sheet_pdf.page_count > 0:
                        merged.insert_pdf(sheet_pdf)
            except Exception as exc:
                logger.warning("Failed to render layout %s in %s: %s", ly.name, file_name, exc)
                continue
        if merged.page_count == 0:
            return None
        return merged.tobytes(deflate=True)
    finally:
        merged.close()
