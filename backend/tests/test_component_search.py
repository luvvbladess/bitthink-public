import asyncio


def test_hardware_protocol_lookup_keeps_public_identifier_and_reads_each_search(monkeypatch):
    import search_engine
    import web_scraper

    text = ('BMS SP17S005P17S120A. Команда управления транзисторами, приведи байты команды '
            'для отключения заряда. Внутренний проект «Орион».')
    queries = search_engine.hardware_protocol_queries(text)
    assert queries == ('SP17S005P17S120A BMS protocol', 'SP17S005 BMS UART communication protocol MOSFET')
    assert not search_engine.hardware_protocol_queries('Что такое UART?')
    assert not search_engine.hardware_protocol_queries('Подготовь обзор BMS SP17S005P17S120A')

    exact = 'https://example.com/model.pdf'
    family = 'https://example.org/protocol.pdf'
    async def search(query, **_):
        url = exact if query == queries[0] else family
        return [{'url': url, 'title': 'Technical specification'}]

    async def fetch(url):
        return url, 'UART communication protocol MOSFET command and frame for ' + url

    monkeypatch.setattr(search_engine, 'search_web', search)
    monkeypatch.setattr(web_scraper, 'fetch_component_document', fetch)
    context, sources = asyncio.run(search_engine.hardware_protocol_context(queries))
    assert exact in context
    read_urls = {row['summary'] for row in sources if row['evidence_state'] == 'read'}
    assert exact in read_urls
    assert len(read_urls) == 3
    assert any('jbd-bms-universal-protocol' in url for url in read_urls)
    context, sources = asyncio.run(search_engine.hardware_protocol_context(('one', 'two')))
    assert family in context and sources[0]['evidence_state'] == 'read'


def test_component_comparison_uses_separate_searches_and_readable_pdf(monkeypatch):
    import search_engine
    import web_scraper

    queries = []

    async def search(query, **kwargs):
        queries.append(query)
        if query == '"W25Q02RWSFJMG" datasheet':
            return [{'url': 'https://example.com/blocked.pdf'}]
        suffix = 'rw' if 'W25Q02RW' in query else 'jv'
        return [{'url': f'https://example.com/{suffix}.pdf'}]

    async def fetch(url, *, follow_datasheet=""):
        return url, '' if 'blocked' in url else 'PDF — извлечённый текст. ' + ('W25Q02RW' if 'rw.pdf' in url else 'W25Q32JV') + ' SPI commands and supply voltage.'

    monkeypatch.setattr(search_engine, 'search_web', search)
    monkeypatch.setattr(web_scraper, 'fetch_component_document', fetch)
    parts = search_engine.component_part_numbers('Отличается ли работа с микросхемой W25Q02RWSFJMG и W25Q32JV через SPI?')
    assert parts == ['W25Q02RWSFJMG', 'W25Q32JV']
    context, sources = asyncio.run(search_engine.component_web_context(parts))
    assert queries[:2] == ['"W25Q02RWSFJMG" datasheet', '"W25Q32JV" datasheet']
    assert set(queries) == {'"W25Q02RWSFJMG" datasheet', '"W25Q02RW" datasheet', '"W25Q32JV" datasheet'}
    assert {source['summary'] for source in sources} == {'https://example.com/rw.pdf', 'https://example.com/jv.pdf'}
    assert all(part in context for part in parts)


def test_web_pdf_extracts_page_text():
    import fitz
    from web_scraper import _web_pdf_text

    with fitz.open() as pdf:
        pdf.new_page()
        pdf.new_page().insert_text((30, 30), 'JEDEC ID and address mode')
        text = _web_pdf_text(pdf.tobytes())
    assert 'Страница 2' in text and 'JEDEC ID and address mode' in text


def test_grounded_search_reads_backup_and_labels_unopened_results(monkeypatch):
    import search_engine
    import web_scraper

    urls = ["https://example.com/blocked", "https://example.org/article"]
    rows = [{"url": url, "title": url, "snippet": "search snippet"} for url in urls]
    reads = []

    async def fetch(url):
        reads.append(url)
        if url == urls[0]:
            return url, ""
        return url, "The supply voltage is 1.8 V and the SPI clock is 104 MHz."

    monkeypatch.setattr(web_scraper, "fetch_component_document", fetch)
    context, sources = asyncio.run(search_engine._read_search_results("SPI voltage", rows, 1))
    assert reads == urls
    assert "1.8 V" in context
    assert [source["evidence_state"] for source in sources] == ["snippet", "read"]

    reads.clear()
    asyncio.run(search_engine._read_search_results("SPI voltage", rows, 0))
    assert reads == []


def test_search_passes_rendered_page_to_model_context(monkeypatch):
    import search_engine
    import web_scraper

    url = "https://example.org/javascript-article"

    async def direct(target):
        return target, ""

    async def rendered(target):
        assert target == url
        return "The rendered article identifies the supported SPI clock as 104 MHz."

    monkeypatch.setattr(web_scraper, "fetch_component_document", direct)
    monkeypatch.setattr(web_scraper, "fetch_rendered_search_page", rendered)
    context, sources = asyncio.run(search_engine._read_search_results(
        "SPI clock", [{"url": url, "snippet": "Article"}], 1,
    ))
    assert "104 MHz" in context and "через Jina Reader" in context
    assert sources[0]["evidence_state"] == "read"


def test_search_dedupes_anchors_and_refills_only_missing_page(monkeypatch):
    import search_engine
    import web_scraper

    urls = ['https://example.com/guide', 'https://example.org/unreadable',
            'https://example.net/reference', 'https://example.edu/unused']
    reads = []

    async def fetch(url):
        reads.append(url)
        return url, '' if url == urls[1] else 'Supply voltage is 1.8 V.'

    monkeypatch.setattr(web_scraper, 'fetch_component_document', fetch)
    rows = [{'url': url} for url in [urls[0] + '#one', urls[0] + '#two', *urls[1:]]]
    context, sources = asyncio.run(search_engine._read_search_results('Voltage', rows, 2))
    assert set(reads) == set(urls[:3]) and len(reads) == 3
    assert context.count(urls[0]) == 1
    assert sum(source['evidence_state'] == 'read' for source in sources) == 2

def test_datasheet_reader_follows_relevant_pdf_link(monkeypatch):
    import web_scraper
    from app.services import page_shot

    index = "https://example.org/part"
    download = "https://example.org/download/W25Q02RW.html"
    pdf = "https://example.org/docs/W25Q02RW.pdf"
    calls = []

    async def fetch(session, url, *, redirects):
        calls.append(url)
        if url == index:
            return 200, '<a href="/other.pdf">Other component</a><a href="/download/W25Q02RW.html">Datasheet</a>'
        if url == download:
            return 200, '<iframe src="/docs/W25Q02RW.pdf"></iframe>'
        return 200, "PDF — извлечённый текст\nW25Q02RW SPI instruction table"

    monkeypatch.setattr(page_shot, "public_http_url", lambda url: url)
    monkeypatch.setattr(web_scraper, "_fetch_direct", fetch)
    resolved, body = asyncio.run(web_scraper.fetch_component_document(index, follow_datasheet="W25Q02RW"))
    assert calls == [index, download, pdf]
    assert resolved == pdf and "SPI instruction table" in body


def test_research_follows_missing_shopping_evidence_once(monkeypatch):
    import search_engine
    import web_scraper

    first = "https://first.example/item"
    second = "https://second.example/item"
    queries = []

    async def search(query, **kwargs):
        queries.append(query)
        return [{"url": first}, {"url": second}] if len(queries) == 2 else [{"url": first}]

    async def fetch(url):
        return url, 'Данные товара: {"price": 5990, "availability": "https://schema.org/InStock"}'

    monkeypatch.setattr(search_engine, "search_web", search)
    monkeypatch.setattr(web_scraper, "fetch_component_document", fetch)
    context, sources = asyncio.run(search_engine.build_grounded_web_context("Где купить Logitech G435?"))
    assert len(queries) == 2 and queries[1].endswith("цена в наличии")
    assert [row["summary"] for row in sources] == [first, second]
    assert all(row["offer_observed"] for row in sources)
    assert "Дополнительные источники" in context


def test_rendered_page_keeps_title_only_with_readable_body():
    from web_scraper import _rendered_page_text

    header = "Title: Official timetable\nURL Source: https://example.org/\n"
    marker = "Markdown Content:\n"
    body = "Departures and weekday service run at the times given in the table below. " * 3
    assert _rendered_page_text(header + marker + body).startswith("Official timetable\n\n")
    assert not _rendered_page_text(header + marker + "Menu")
    assert not _rendered_page_text(header + "Warning: Target URL returned error 403\n" + marker + body)
