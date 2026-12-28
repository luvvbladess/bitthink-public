"""Select CAD instructions for single-agent turns without promoting user text to system."""
import re

from app.services.mesh_revision import build_request, _MESH, _EDIT, _TEXT_ONLY, _EXCLUDE, MATERIAL_RULES
from app.services.mesh_quality import BUILD_RULES

_RESUME = re.compile(r'(?i)\s*(?:повтори|продолжай|доделай|ещ[её] раз|попробуй снова|продолжи)[.!\s]*')
_RESIZE = re.compile(r'(?i)\b(?:масштаб\w*|уменьши|увеличь|измени размер\w*|масштабируй)\b')


def geometry_context(messages):
    turns = []
    for row in reversed(messages):
        if row.get('role') != 'user':
            continue
        value = row.get('content')
        if isinstance(value, list):
            value = ' '.join(str(item.get('text','')) for item in value
                             if isinstance(item, dict) and item.get('type') in ('text','input_text'))
        turns.append(value if isinstance(value, str) else '')
        if len(turns) == 5:
            break
    for i, task in enumerate(turns):
        if _RESUME.fullmatch(task):
            continue
        if _TEXT_ONLY.search(task) or _EXCLUDE.search(task) or re.search(r'(?i)\bпромпт\w*\b\s+для',task):
            return ''
        if build_request(task) or (_EDIT.search(task) and _MESH.search(task)):
            return BUILD_RULES + '\n' + MATERIAL_RULES
        if (_RESIZE.search(task) or _EDIT.search(task)) and i+1 < len(turns) and build_request(turns[i+1]):
            return BUILD_RULES + '\n' + MATERIAL_RULES
        break
    return ''
