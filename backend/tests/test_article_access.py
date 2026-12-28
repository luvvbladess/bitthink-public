import asyncio
from unittest.mock import AsyncMock

from app.services import article_access
import web_scraper


DOI = '10.3155/1047-3289.60.7.875'
URL = f'https://www.tandfonline.com/doi/pdf/{DOI}'
CACHE = 'https://content.openalex.org/works/W2051155370.pdf'


def test_doi_links_use_the_exact_identifier():
    assert article_access.doi_from_url(URL + '?needAccess=true') == DOI
    assert article_access.doi_from_url('https://doi.org/10.7554%2FeLife.32822') == '10.7554/elife.32822'
    assert not article_access.doi_from_url(f'https://example.com/search?q={DOI}')
    assert web_scraper._query_from_url(URL) == (f'"{DOI}"', DOI)


def test_blocked_pdf_is_recovered_from_matching_open_copy(monkeypatch):
    archive = 'https://repository.example/article.pdf'
    wrong = 'https://repository.example/unrelated.pdf'
    monkeypatch.delenv('OPENALEX_API_KEY', raising=False)
    lookup = AsyncMock(return_value={
        'display_name': 'An article with a sufficiently distinctive title',
        'locations': [
            {'is_oa': True, 'pdf_url': URL + '?needAccess=true'},
            {'is_oa': False, 'pdf_url': 'https://closed.example/article.pdf'},
            {'is_oa': True, 'pdf_url': wrong, 'version': 'publishedVersion'},
            {'is_oa': True, 'pdf_url': archive, 'version': 'acceptedVersion'},
        ],
    })
    monkeypatch.setattr(article_access, '_openalex', lookup)
    download = AsyncMock(side_effect=[
        (URL, ''), (wrong, 'PDF — извлечённый текст\nAnother work'),
        (archive, f'PDF — извлечённый текст\nDOI: {DOI}\nТаблица 2'),
    ])
    monkeypatch.setattr(web_scraper, 'fetch_component_document', download)
    index = AsyncMock(side_effect=AssertionError('Verified PDF is available'))
    monkeypatch.setattr(web_scraper, '_recover_from_search', index)
    resolved, body = asyncio.run(web_scraper._fetch_url_content_transport(URL))
    assert resolved == archive and 'Принятая рукопись' in body and 'Таблица 2' in body
    assert [call.args[0] for call in download.await_args_list] == [URL, wrong, archive]


def test_cached_pdf_key_is_never_returned_to_the_model(monkeypatch):
    monkeypatch.setenv('OPENALEX_API_KEY', 'fixture-secret')
    monkeypatch.setattr(article_access, '_openalex', AsyncMock(return_value={
        'display_name': 'Article title', 'open_access': {'is_oa': True}, 'content_urls': {'pdf': CACHE}
    }))
    download = AsyncMock(return_value=('https://storage.example/file.pdf?key=signed-secret',
                                      f'PDF — извлечённый текст\nDOI {DOI}'))
    result, _ = asyncio.run(article_access.recover_article(DOI, URL, download))
    assert result[0] == CACHE
    assert 'secret' not in str(result)
    download.assert_awaited_once_with(CACHE + '?api_key=fixture-secret')


def test_missing_key_labels_metadata_and_snippets_as_incomplete(monkeypatch):
    monkeypatch.delenv('OPENALEX_API_KEY', raising=False)
    monkeypatch.setattr(article_access, '_openalex', AsyncMock(return_value={
        'display_name': 'Article title', 'open_access': {'is_oa': True}, 'content_urls': {'pdf': CACHE}
    }))
    monkeypatch.setattr(web_scraper, 'fetch_component_document', AsyncMock(return_value=(URL, '')))
    monkeypatch.setattr(web_scraper, '_recover_from_search', AsyncMock(return_value='Фрагмент из поиска'))
    resolved, body = asyncio.run(web_scraper._fetch_url_content_transport(URL))
    assert resolved == URL and body.startswith('[Ошибка чтения:')
    assert 'требуется ключ OpenAlex' in body and 'Фрагмент из поиска' in body


def test_blocked_page_prefers_matching_public_archive(monkeypatch):
    url = 'https://example.com/article'
    snapshot = f'https://web.archive.org/web/20261120000239/{url}'
    assert web_scraper._archive_date(snapshot, url) == '2026-11-20'
    assert not web_scraper._archive_date(snapshot, 'https://example.com/another-article')
    assert not web_scraper._archive_date(snapshot.replace('web.archive.org', 'other.example'), url)

    monkeypatch.setattr(web_scraper, '_fetch_direct', AsyncMock(return_value=(403, '')))
    monkeypatch.setattr(web_scraper, '_fetch_via_ru_proxy', AsyncMock(return_value=(-1, '')))
    archive = (snapshot, '[Копия из веб-архива, снимок от 2026-11-20]\n\nТекст страницы')
    monkeypatch.setattr(web_scraper, '_recover_archived_page', AsyncMock(return_value=archive))
    index = AsyncMock(side_effect=AssertionError('Archived page is available'))
    monkeypatch.setattr(web_scraper, '_recover_from_search', index)
    assert asyncio.run(web_scraper._fetch_url_content_local(url)) == archive
