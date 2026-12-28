"""Immutable assistant files scoped to a single conversation."""
import json
import re
from urllib.parse import urlencode

from app.config import get_settings



def result_path(url):
    if not url.startswith('/uploads/'):
        return None
    root = get_settings().UPLOAD_DIR.resolve()
    path = (root / url.removeprefix('/uploads/')).resolve()
    return path if path.is_relative_to(root) and path.is_file() else None


def assistant_results(conv):
    request_id = None
    names_by_version = {}
    requests_by_group = {}
    revision_of = None
    for message in conv.messages:
        if message.role == 'user' and message.content.strip() and message.content != (message.attachment or {}).get('name'):
            request_id = message.db_id
            revision_of = None
            marker = re.match(r'^Правка результата #(\d+): ([^\n]{1,512})\n', message.content)
            if marker:
                try:
                    target_name = json.loads(marker[2])
                except ValueError:
                    target_name = None
                if isinstance(target_name, str):
                    revision_of = names_by_version.get((int(marker[1]), target_name))
        if message.role != 'assistant' or not message.db_id:
            continue
        attachment = message.attachment or {}
        if attachment.get("interim"):
            continue
        items = attachment.get('files') or [attachment]
        items = [item for item in items if isinstance(item, dict) and item.get("url")]
        names = set()
        for item in items:
            if not isinstance(item, dict) or item.get('status', 'done') != 'done':
                continue
            name = str(item.get('name') or '').strip()
            url = str(item.get('url') or '')
            if name and name not in names and url.startswith('/uploads/'):
                names.add(name)
                group = revision_of if revision_of and (len(items) == 1 or name == revision_of[1]) else (message.db_id, name)
                if group is revision_of:
                    revision_of = None
                names_by_version[(message.db_id, name)] = group
                names_by_version[(message.db_id, group[1])] = group
                origin = requests_by_group.setdefault(group, request_id)
                yield {**item, 'name': name, 'group': group, 'message_id': message.db_id,
                       'request_id': origin, 'uploaded_at': message.timestamp}


def result_link(conv_id, name, message_id):
    from app.api.editor import sign_link
    token = sign_link(str(message_id), f'result:{conv_id}:{name}')
    query = urlencode({'name': name, 'message_id': message_id, 't': token})
    return f'/conversations/{conv_id}/files/result-download?{query}'


def result_versions(conv, name, message_id=None):
    items = list(assistant_results(conv))
    picked = next((item for item in reversed(items) if name in (item['name'], item['group'][1])
                   and (message_id is None or item['message_id'] == message_id)), None)
    if picked is None:
        return []
    rows = [item for item in items if item['group'] == picked['group']]
    return [
        {'message_id': item['message_id'], 'uploaded_at': item['uploaded_at'],
         'version': version, 'name': item['name'], 'size': int(item.get('size') or 0),
         'image_url': item['url'] if item.get('type') == 'image' or re.search(r'\.(png|jpeg|jpg|webp)$', item['name'], re.I) else None,
         'download_url': result_link(conv.id, item['name'], item['message_id'])}
        for version, item in reversed(list(enumerate(rows, 1))) if result_path(item['url'])
    ]
