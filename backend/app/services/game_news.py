"""Read publisher announcements for supported Steam games, alongside normal web search."""
import asyncio
from datetime import datetime, timezone
import json
import re

import aiohttp


def steam_game(query):
    games = [(570, r'\b(?:дот[ауые]|дотой|dota)\s*2?\b'),
             (1422450, r'\b(?:deadlock|дедлок\w*)\b')]
    found = [app for app, pattern in games if re.search(pattern, query, re.I)]
    return found[0] if len(found) == 1 else None


def announcement_text(payload, app):
    news = payload['appnews']
    if news['appid'] != app:
        return ''
    rows = []
    for item in sorted(news['newsitems'], key=lambda x: x['date'], reverse=True):
        if item.get('feedname') != 'steam_community_announcements':
            continue
        title = item['title']
        body = re.sub(r'(?is)\[img\].*?\[/img\]|\[[^\]]{1,512}\]', '', item['contents']).strip()
        if not re.search(r'(?i)\b(?:new(?:est)? (?:\w+ ){0,2}hero(?:es)?|hero release|introducing)\b', title + ' ' + body[:900]):
            continue
        date = datetime.fromtimestamp(item['date'], timezone.utc).date()
        rows.append(f'{date} UTC — {title[:180]}\n{body[:2000]}')
        if len(rows) == 2:
            break
    return '\n\n'.join(rows)


async def publisher_news(query):
    app = steam_game(query)
    if not app:
        return None
    url = f'https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid={app}&count=30&feeds=steam_community_announcements'
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=4)) as session:
            async with session.get(url, allow_redirects=False) as response:
                if response.status != 200:
                    return None
                raw = bytearray()
                async for chunk in response.content.iter_chunked(65536):
                    raw.extend(chunk)
                    if len(raw) > 2_000_000:
                        return None
        text = announcement_text(json.loads(raw), app)
        return (url, text) if text else None
    except (aiohttp.ClientError, asyncio.TimeoutError, ValueError, TypeError, KeyError, OverflowError, OSError, AttributeError):
        return None
