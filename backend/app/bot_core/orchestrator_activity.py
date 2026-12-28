"""User-facing intent labels. These describe work starting, never proof of success."""
from pathlib import PurePosixPath


def filename(value) -> str:
    return PurePosixPath(str(value or '').replace('\\', '/')).name[:80]


def employee_activity(employee: dict) -> tuple[str, str]:
    phase = employee.get('product_phase')
    if phase in {'brief', 'research', 'discover'}:
        return 'plan', 'Изучаю примеры и требования к результату'
    if phase == 'build':
        return 'file', 'Собираю рабочую версию проекта'
    if phase in {'verify', 'test', 'review'}:
        return 'check', 'Проверяю рабочую версию проекта'
    role = str(employee.get('role') or '').lower()
    if any(word in role for word in ('провер', 'вериф', 'ревью', 'тест')):
        return 'check', 'Проверяю материалы и ищу возможные ошибки'
    if any(word in role for word in ('документ', 'docx', 'редактор')):
        return 'file', 'Подготавливаю документ по заданию'
    if any(word in role for word in ('поиск', 'исслед', 'источник')):
        return 'search', 'Подбираю информацию для задачи'
    if any(word in role for word in ('сравн', 'аналит')):
        return 'work', 'Сопоставляю данные и готовлю выводы'
    return 'work', 'Разбираю материалы и готовлю решение'


def tool_activity(name: str, args: dict) -> tuple[str, str] | None:
    if name == 'product_lifecycle':
        return {
            'start': ('plan', 'Сохраняю требования к проекту'),
            'install': ('prepare', 'Подготавливаю инструменты для сборки проекта'),
            'build': ('file', 'Собираю рабочую версию проекта'),
            'test': ('check', 'Запускаю проверки проекта'),
            'smoke': ('check', 'Проверяю запуск и отображение проекта'),
            'package': ('file', 'Упаковываю проект для скачивания'),
        }.get(str(args.get('action')), ('work', 'Проверяю состояние проекта'))
    short = filename(args.get('path') or args.get('filename'))
    detail = f' — {short}' if short else ''
    if name == 'workspace_write':
        ext = PurePosixPath(short).suffix.lower()
        title = {'.docx': 'Собираю документ', '.pdf': 'Подготавливаю PDF', '.xlsx': 'Создаю таблицу',
                 '.pptx': 'Собираю презентацию', '.html': 'Собираю страницу', '.zip': 'Упаковываю файлы',
                 '.py': 'Подготавливаю обработку данных', '.js': 'Подготавливаю код проекта',
                 '.mp4': 'Собираю видео', '.mov': 'Собираю видео', '.mkv': 'Собираю видео', '.webm': 'Собираю видео',
                 '.mp3': 'Готовлю аудио', '.wav': 'Готовлю аудио',
                 '.glb': 'Собираю 3D-модель', '.stl': 'Собираю 3D-модель',
                 '.dwg': 'Подготавливаю чертёж', '.dxf': 'Подготавливаю чертёж',
                 '.csv': 'Готовлю данные', '.json': 'Готовлю данные',
                 '.md': 'Пишу текст'}.get(ext, 'Сохраняю рабочий файл')
        return 'file', title + detail
    if name == 'workspace_export_files':
        paths = args.get('paths')
        if isinstance(paths, list) and len(paths) == 1:
            one = filename(paths[0])
            return 'file', f'Прикрепляю файл — {one}' if one else 'Прикрепляю файл'
        if isinstance(paths, list) and len(paths) > 1:
            n = len(paths)
            word = 'файл' if n % 10 == 1 and n % 100 != 11 else ('файла' if n % 10 in (2, 3, 4) and n % 100 not in (12, 13, 14) else 'файлов')
            return 'file', f'Прикрепляю {n} {word}'
        return 'file', 'Подготавливаю файлы для скачивания'
    if name == 'load_skill':
        skill_name = str(args.get('name') or '').strip()[:40]
        return 'prepare', f'Подключаю навык — {skill_name}' if skill_name else 'Подключаю навык'
    if name in ('workspace_grep', 'workspace_glob'):
        raw_pattern = ' '.join(str(args.get('pattern') or args.get('query') or '').split())[:40]
        if name == 'workspace_grep':
            return 'file', f'Ищу в файлах: {raw_pattern}' if raw_pattern else 'Ищу нужные сведения в файлах'
        return 'file', f'Ищу файлы: {raw_pattern}' if raw_pattern else 'Ищу файлы по заданию'
    actions = {
        'swarm_read': ('work', 'Сверяю промежуточные результаты'),
        'swarm_publish': ('work', 'Передаю результаты для дальнейшей работы'),
        'swarm_send': ('work', 'Согласовываю детали выполнения задачи'),
        'workspace_ls': ('file', 'Смотрю доступные файлы задачи'),
        'workspace_read': ('file', 'Читаю материалы задачи' + detail),
        'workspace_edit': ('file', 'Вношу изменения в файл' + detail),
        'workspace_delete': ('file', 'Удаляю рабочий файл' + detail),
        'workspace_import_file': ('file', 'Переношу вложение в проект'),
        'python_run': ('work', 'Обрабатываю данные для задачи — Выполняю подготовленный сценарий'),
        'pip_install': ('prepare', 'Подготавливаю инструменты — Они нужны для обработки данных и сборки файлов'),
        'list_skills': ('prepare', 'Подбираю инструкции для задачи'),
        'skill_resource': ('prepare', 'Читаю дополнительные инструкции'),
        'save_skill': ('file', 'Сохраняю инструкцию для следующих задач'),
        'delete_skill': ('file', 'Удаляю сохранённую инструкцию'),
        'list_connectors': ('prepare', 'Проверяю доступные подключения'),
        'mcp_discover': ('prepare', 'Проверяю возможности подключённого сервиса'),
        'mcp_call': ('work', 'Выполняю действие в подключённом сервисе'),
        'ssh_exec': ('ssh', 'Выполняю действие на подключённом сервере'),
        'http_request': ('api', 'Обращаюсь к подключённому сервису'),
        'engineering_build': ('file', 'Создаю комплект чертежей'),
    }
    return actions.get(name)
