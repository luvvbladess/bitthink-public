"""Resolve a blocked DOI through public OpenAlex locations."""
import asyncio
import json
import os
import re
from urllib.parse import quote, unquote, urlencode, urlsplit

import aiohttp

_DOI = re.compile(r'10\.\d{4,9}/[-._;()/:+a-z0-9]+', re.I)
_CACHE_PDF = re.compile(r'https://content\.openalex\.org/works/W\d+\.pdf')
_PDF_HEADER = 'PDF — извлечённый текст'


def doi_from_url(url: str) -> str:
    try:
        parsed = urlsplit(url)
    except ValueError:
        return ''
    if parsed.scheme not in {'http', 'https'} or not parsed.hostname or parsed.username or parsed.password:
        return ''
    path = unquote(parsed.path)
    if parsed.hostname in {'doi.org', 'dx.doi.org'}:
        candidate = path.lstrip('/')
    else:
        route = re.fullmatch(r'/doi/(?:(?:abs|full|pdf|epdf)/)?(.+)', path, re.I)
        candidate = route[1] if route else ''
    return candidate.casefold() if len(candidate) <= 200 and _DOI.fullmatch(candidate) else ''


async def _openalex(doi: str, key: str) -> dict:
    params = {'select': 'doi,display_name,open_access,best_oa_location,locations,content_urls'}
    if key:
        params['api_key'] = key
    url = 'https://api.openalex.org/works/doi:' + quote(doi, safe='/')
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=4)) as session:
            async with session.get(url, params=params, allow_redirects=False) as reply:
                if reply.status != 200:
                    return {}
                raw = bytearray()
                async for chunk in reply.content.iter_chunked(16_384):
                    raw.extend(chunk)
                    if len(raw) > 200_000:
                        return {}
        document = json.loads(raw)
    except (aiohttp.ClientError, asyncio.TimeoutError, OSError, ValueError):
        return {}
    if not isinstance(document, dict) or str(document.get('doi') or '').casefold() != f'https://doi.org/{doi}':
        return {}
    return document


def _matches(text: str, doi: str, title: str) -> bool:
    if not text.startswith(_PDF_HEADER):
        return False
    opening = text[:7500].casefold()
    if re.search(re.escape(doi) + r'(?![-./a-z0-9])', opening):
        return True
    normalized = ' '.join(re.findall(r'\w+', title.casefold()))
    return len(normalized) >= 24 and normalized in ' '.join(re.findall(r'\w+', opening))


def _public_locations(record: dict, blocked_url: str):
    blocked = urlsplit(blocked_url)
    tried = {(blocked.hostname, blocked.path.rstrip('/'))}
    for location in [record.get('best_oa_location'), *(record.get('locations') or [])]:
        if not isinstance(location, dict) or location.get('is_oa') is not True:
            continue
        url = location.get('pdf_url')
        if not isinstance(url, str):
            continue
        try:
            parsed = urlsplit(url)
        except ValueError:
            continue
        identity = (parsed.hostname, parsed.path.rstrip('/'))
        if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password or identity in tried:
            continue
        tried.add(identity)
        yield url, location.get('version')


async def recover_article(doi, blocked_url, fetch):
    """Return a verified PDF or metadata about the remaining access gap."""
    key = os.getenv('OPENALEX_API_KEY', '').strip()
    record = await _openalex(doi, key)
    if not record:
        return None, ''
    title = str(record.get('display_name') or '')[:500]
    open_access = record.get('open_access') or {}
    cache = str((record.get('content_urls') or {}).get('pdf') or '')
    cache = cache if open_access.get('is_oa') is True and _CACHE_PDF.fullmatch(cache) else ''
    versions = {'publishedVersion': 'Версия издателя', 'acceptedVersion': 'Принятая рукопись',
                'submittedVersion': 'Поданная рукопись'}
    candidates = []
    for url, version in _public_locations(record, blocked_url):
        if len(candidates) >= 3:
            break
        candidates.append((url, url, versions.get(version, 'Открытая копия из каталога OpenAlex')))
    if candidates:
        texts = await asyncio.gather(*(fetch(url) for _, url, _ in candidates))
        for (source, _, label), (_, article) in zip(candidates, texts):
            if _matches(article, doi, title):
                return (source, f'[{label}. DOI: {doi}. Исходная ссылка: {blocked_url}]\n\n{article}'), ''
    if cache and key:
        _, article = await fetch(cache + '?' + urlencode({'api_key': key}))
        if _matches(article, doi, title):
            return (cache, f'[Копия из каталога OpenAlex. DOI: {doi}. Исходная ссылка: {blocked_url}]\n\n{article}'), ''
    note = f'OpenAlex подтвердил библиографическую запись: {title}. DOI: {doi}.'
    if cache and not key:
        note += ' В каталоге есть PDF, для его скачивания требуется ключ OpenAlex.'
    return None, note
