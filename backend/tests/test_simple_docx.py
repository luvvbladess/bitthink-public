import asyncio
from io import BytesIO
from types import SimpleNamespace
from docx import Document
from app.services import simple_docx

def test_one_call_docx_and_exact_source_revision(monkeypatch):
    import openai_client
    from app.billing.quota import billing_pool
    source={'text':None};calls=[]
    monkeypatch.setattr(simple_docx,'previous',lambda uid:source['text'])
    async def write(messages,**kwargs):
        assert billing_pool.get() == 'computer'
        calls.append((messages,kwargs));return 'Здравствуйте! Предложение направим в пятницу.\n\nАнна',[], '',[]
    monkeypatch.setattr(openai_client,'get_chat_response',write)
    for prompt in ['Сохрани в DOCX короткое письмо клиенту, подпись Анна.','Сделай короче и сохрани в DOCX, срок — пятница.']:
        result=asyncio.run(simple_docx.respond([],prompt,1,None));assert result
        doc=Document(BytesIO(result[1][0]['bytes']));assert doc.core_properties.identifier==simple_docx.MARKER
        assert 'Анна' in '\n'.join(p.text for p in doc.paragraphs)
        source['text']='Original source document'
    assert len(calls)==2 and all(not call[1]['use_tools'] for call in calls)
    assert billing_pool.get() == 'chat'
    assert 'Original source document' in calls[1][0][-1]['content']

def test_complex_or_unrelated_work_uses_existing_pipeline():
    for text in ['Сделай договор в DOCX','Объясни историю','Уточни по выделенному фрагменту: письмо в DOCX','Собери таблицу в DOCX','По шаблону сделай письмо в DOCX','Сделай презентацию в PDF']:
        assert not simple_docx.request(text)


def test_preceding_answer_exports_in_full_without_model(monkeypatch):
    from app.services import chat_access
    from conversations import conversation_manager
    import openai_client

    async def unexpected_model(*args, **kwargs):
        raise AssertionError('Formatting an existing answer must be local')

    task = 'Сохрани предыдущий ответ в формате Word.'
    full_text = 'Первый абзац.\n\n' + 'Образец длинного текста. ' * 850 + '\n\nПоследний абзац.'
    messages = [
        SimpleNamespace(role='assistant', content=full_text, attachment=None),
        SimpleNamespace(role='user', content=task, attachment=None),
    ]
    monkeypatch.setattr(openai_client, 'get_chat_response', unexpected_model)
    monkeypatch.setattr(chat_access, 'redact_for_user', lambda uid, text: text)
    monkeypatch.setattr(conversation_manager, 'conversation_for_turn',
                        lambda uid: SimpleNamespace(messages=messages))

    result = asyncio.run(simple_docx.export_previous(task, 1))
    paragraphs = Document(BytesIO(result[1][0]['bytes'])).paragraphs
    assert paragraphs[0].text == 'Первый абзац.'
    assert paragraphs[-1].text == 'Последний абзац.'
    assert paragraphs[1].text.count('Образец длинного текста.') == 850
    assert asyncio.run(simple_docx.export_previous('Сохрани в Word и добавь заключение', 1)) is None
    messages[0].attachment = {'name': 'report.docx'}
    assert asyncio.run(simple_docx.export_previous(task, 1)) is None


def test_uploaded_text_uses_document_pipeline(monkeypatch):
    import openai_client

    async def unexpected_model(*args, **kwargs):
        raise AssertionError('The short prompt would omit the uploaded source')

    monkeypatch.setattr(openai_client, 'get_chat_response', unexpected_model)
    messages = [{'role': 'system', 'content': 'Пользователь предоставил документ для контекста: measurements.txt'}]
    assert asyncio.run(simple_docx.respond(messages, 'Подготовь раздел ПМИ в DOCX', 1, None)) is None
