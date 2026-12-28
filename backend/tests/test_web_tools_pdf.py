import asyncio
import fitz
import pytest
from app.services.page_excerpt import page_excerpt
from app.services.run_protocol import RunRecord
from web_scraper import _read_pdf_response, _fetch_direct, _web_pdf_text


class Response:
    status = 200
    headers = {"Content-Type": "application/octet-stream"}

    def __init__(self, data):
        self.data = data
        self.content = self

    async def iter_chunked(self, n):
        for i in range(0, len(self.data), n):
            yield self.data[i : i + n]

    def get(self, *args, **kwargs):
        return self

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        pass


def document(password=False, blank=False):
    with fitz.open() as pdf:
        pdf.new_page()
        if not blank:
            p = pdf.new_page(width=1100, height=1500)
            for i in range(75):
                p.insert_text(
                    (20, 20 + 15 * i),
                    "Long specification line with explanatory text for this particular model",
                )
            p.insert_text((20, 1300), "SPECIFICATION_END")
            pdf.new_page().insert_text((20, 30), "OTHER_PAGE")
        return (
            pdf.tobytes(
                encryption=fitz.PDF_ENCRYPT_AES_256, owner_pw="owner", user_pw="locked"
            )
            if password
            else pdf.tobytes()
        )


@pytest.mark.parametrize("redirects", [True, False])
def test_direct_pdf(redirects):
    status, text = asyncio.run(
        _fetch_direct(
            Response(document()), "https://example.org/file.pdf", redirects=redirects
        )
    )
    assert status == 200 and "SPECIFICATION_END" in text and "возможен скан" in text
    assert page_excerpt(text, "стр. 3").strip() == "Страница 3:\nOTHER_PAGE"
    assert "SPECIFICATION_END" in page_excerpt(
        text, "страница 2 SPECIFICATION_END", budget=3000
    )
    assert "OTHER_PAGE" not in page_excerpt(text, "страница 2")
    assert page_excerpt(text, "стр. 1").startswith("[Ошибка")
    assert "OTHER_PAGE" in page_excerpt(text, "страницы 2–3")


@pytest.mark.parametrize(
    "data",
    [
        document(True),
        document(blank=True),
        b"%PDF-invalid",
        b"<html>Access denied</html>",
    ], ids=["protected","blank","invalid","html"])
def test_bad_pdf_does_not_count_as_read(data):
    status, text = asyncio.run(_read_pdf_response(Response(data)))
    assert status == -1
    record = RunRecord()
    record.observe_page("URL: https://example.org/a.pdf\n\n" + text)
    assert not record.page_texts


def test_error_query():
    record = RunRecord()
    record.observe_page(
        "URL: https://example.org/a\nЗапрос: ошибка 42\n\nИнструкция по ремонту. Ошибка 42 означает сбой подключения к сети."
    )
    assert record.page_texts
    record.observe_page("URL: https://example.org/a\n\n[Ошибка загрузки] " + "x" * 60)
    assert not record.page_texts


def test_large_pdf():
    assert "частично" in _web_pdf_text(document(), limit=500)


def test_missing_page_does_not_invalidate_other_pages():
    record = RunRecord()
    url = 'https://example.org/file.pdf'
    record.observe_page('URL: '+url+'\n\nСтраница 2:\n'+'valid text '*10)
    record.observe_page('URL: '+url+'\n\n[Ошибка чтения PDF: страница 999 отсутствует в извлечённом тексте.]')
    assert 'valid text' in record.page_texts[url]
