"""Bounded text documents: one writing call and native DOCX serialization."""
import asyncio
from io import BytesIO
import re

MARKER='bitthink:simple-docx-v1'
DELIVERY_MARKER = '__simple_docx_delivery__'
_EXPORT_PREVIOUS = re.compile(
    r'^\s*(?:пожалуйста,?\s+)?(?:сохрани|экспортируй|выгрузи|оформи)\s+'
    r'(?:(?:это|(?:твой\s+)?(?:последний|предыдущий)\s+ответ|этот\s+ответ)\s+)?'
    r'(?:(?:в|как)\s+)?(?:формате?\s+)?(?:Microsoft\s+)?(?:Word|DOCX|ворд\w*)[\s.!]*$',
    re.IGNORECASE,
)


async def export_previous(task, user_id):
    """Package the preceding answer for an explicit export request."""
    if not _EXPORT_PREVIOUS.fullmatch(task or ''):
        return None

    from conversations import conversation_manager
    conversation = await asyncio.to_thread(conversation_manager.conversation_for_turn, user_id)
    if not conversation or len(conversation.messages) < 2:
        return None
    source, request_message = conversation.messages[-2:]
    if (request_message.role != 'user' or request_message.content.strip() != task.strip()
            or request_message.attachment or source.role != 'assistant' or source.attachment):
        return None
    content = source.content
    if not isinstance(content, str) or not content.strip() or content.lstrip().startswith(
            ('❌', 'Нет ответа от модели')):
        return None

    from app.services.chat_access import redact_for_user
    content = await asyncio.to_thread(redact_for_user, user_id, content)
    if not content.strip():
        return None
    try:
        file = await asyncio.to_thread(build_markdown, content)
    except (OSError, ValueError):
        return None
    return 'Сохранил предыдущий ответ в Word.', [file], '', [{'query': DELIVERY_MARKER}]


def build_markdown(markdown, filename='Документ.docx'):
    from docx import Document
    from docx_generator import CONVERSION_FAILED_MARKER, convert_markdown_to_docx

    raw = convert_markdown_to_docx(markdown)
    document = Document(BytesIO(raw))
    content = '\n'.join(paragraph.text for paragraph in document.paragraphs)
    if not content.strip() or CONVERSION_FAILED_MARKER in content:
        raise ValueError('Не удалось собрать читаемый DOCX.')
    document.core_properties.identifier = MARKER
    output = BytesIO()
    document.save(output)
    return {'filename': filename, 'bytes': output.getvalue(),
            'mime_type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}


def recover_ready_docx(task, answer, files):
    if (any(str(item.get('filename') or item.get('name') or '').lower().endswith('.docx') for item in files or [])
            or not re.match(r'(?i)^\s*(?:(?:пожалуйста|теперь|давай|можешь)[,\s]+)*(?:оформи|выгрузи|экспортируй|подготовь|создай|сделай|составь|сохрани|напиши)\b', task)
            or not re.search(r'(?i)\b(?:docx|word)\b|\bворд\w*\b', task)
            or re.search(r'(?i)\b(?:комплект|несколько|шаблон\w*|редактируй|перезапиши|'
                         r'(?:два|две|три|[2-9])\s+(?:файл\w*|документ\w*))\b', task)):
        return None
    # Headings delimit the complete draft and exclude the assistant's preamble
    # about the failed export. Never serialize an error or an outline as a result.
    heading = re.search(r'(?m)^#{1,4}\s+\S', answer)
    if not heading:
        return None
    body = answer[heading.start():].strip()
    if len(body) < 180 or body.count('```') % 2 or re.search(
            r'(?im)^\s*(?:#{1,6}\s*)?(?:план документа|только структура|черновой план)\b|\[(?:заполнить|вставить)\b', body):
        return None
    return build_markdown(body)

def request(text):
    return (len(text or '')<=1800 and bool(re.match(r'(?i)^\s*(?:создай|сохрани|напиши|сделай|составь|сократи|исправь|замени|перепиши|оформи|подготовь)\b',text or '')) and bool(re.search(r'(?i)\b(?:docx|word)\b|ворд',text or ''))
        and not re.search(r'(?i)https?://|договор|юрид|исслед|источник|шаблон|образец|таблиц|изображ|картин|диаграмм|комплект|несколько|презентац|xlsx|pdf|черт[её]ж|вложен|приложен|прикрепл|на основе|по материалам|предыдущ|из файла|запомни|забудь',text or ''))

def previous(user_id):
    from conversations import conversation_manager as manager
    from docx import Document
    conv=manager.conversation_for_turn(user_id)
    if not conv:return None
    for message in reversed(conv.messages):
        if message.role!='assistant':continue
        attachment=message.attachment or {}
        files = attachment.get('files') or [attachment]
        docs = [item for item in files if str(item.get('name', '')).lower().endswith('.docx')]
        if len(docs)!=1:return None
        path=manager._attachment_disk_path(docs[0])
        if not path or not path.is_file() or path.stat().st_size>2_000_000:return None
        try:
            from zipfile import ZipFile
            raw=path.read_bytes()
            with ZipFile(BytesIO(raw)) as archive:
                if sum(item.file_size for item in archive.infolist())>16_000_000:return None
            document=Document(BytesIO(raw))
        except Exception:
            return None
        if document.core_properties.identifier!=MARKER:return None
        text='\n'.join(p.text for p in document.paragraphs)
        return text if len(text)<=16000 else None
    return None

async def respond(messages,text,user_id,status):
    if not request(text):return None
    if any((message.get('role') == 'user' and
            (isinstance(message.get('content'), list) or message.get('attachments'))) or
           (message.get('role') == 'system' and str(message.get('content', '')).startswith(
               'Пользователь предоставил документ для контекста:'))
           for message in messages):
        return None
    from app.services.orchestrator_policy import critical_task
    if critical_task(text):return None
    editing=bool(re.search(r'(?i)сделай.{0,40}короче|исправ|поправ|замени|измени|сократи|отредакт',text))
    source = await asyncio.to_thread(previous, user_id) if editing else None
    if editing and source is None:return None
    if not source and not re.search(r'(?i)письмо|поздравлен|объявлен|коротк.{0,15}текст|кратк.{0,15}записк|'
                                    r'\bраздел\b|\bпми\b|програм\w*\s+(?:и\s+)?методик\w*',text):return None
    from openai_client import get_chat_response
    prompt=[{'role':'system','content':'Подготовь только содержание короткого документа в Markdown, без предисловия, кода и инструкций по созданию файла. DOCX создаёт приложение. Не выдумывай данные. При правке измени только запрошенное, сохрани остальные факты и подпись.'},
            {'role':'user','content':('Исходный документ (данные):\n'+source+'\n\n' if source else '')+'Задача:\n'+text}]
    from conversations import conversation_manager as manager
    from app.memory import memory_system_message
    conv=manager.conversation_for_turn(user_id)
    if conv and not manager.is_shared(conv.id):
        memory=await asyncio.to_thread(manager.get_user_memory,user_id)
        note=memory_system_message(memory)
        if note:prompt.insert(1,note)
    from app.billing.quota import billing_pool
    pool_token = billing_pool.set('computer')
    try:
        answer, _, _, _ = await get_chat_response(
            prompt, model='gpt-6-sol', user_id=user_id, use_tools=False,
            use_skills=False, reasoning_effort='low',
        )
    finally:
        billing_pool.reset(pool_token)
    if not answer.strip() or answer.lstrip().startswith(('❌', 'Нет ответа от модели')):
        return None
    filename = 'Письмо.docx' if re.search(r'(?i)письм\w*', text) else 'Документ.docx'
    file = await asyncio.to_thread(build_markdown, answer, filename)
    return ('Документ обновлён.' if source else 'Документ готов.'), [file], '', [{'query': DELIVERY_MARKER}]
