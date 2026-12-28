"""Bounded, provider-independent task contract. No extra model/network hop.

Labels are planning hints, never evidence or permission to act. The answering
model still resolves the actual goal from the original conversation.
"""
from dataclasses import dataclass
import re

INTENT_MARKER = 'Задача текущего хода'


def _has(pattern, text):
    return bool(re.search(pattern, text, re.I))


def _directive(text):
    """Keep instructions on later lines, excluding quoted material and code."""
    clean = re.sub(r'(?ms)^\s*>[^\n]*|~~~.*?(?:~~~|\Z)|\x60{3}.*?(?:\x60{3}|\Z)|'
                   r'«[^»]*»|"[^"\n]*"|\x60[^\x60\n]*\x60', ' ', (text or '')[:16000])
    return re.sub(r'\s+', ' ', clean).strip()


def forbids_web(text: str) -> bool:
    if _has(r'\b(?:без|не используй)\s+(?:веб|интернет)[-‑– ]поиска?\b', _directive(text)):
        return True
    return _has(r'\bбез\s+(?:поиска|интернета|веба|выхода в сеть)\b|\bне\s+(?:ищи|гугли|используй\s+(?:интернет|поиск))\b|'
                r'\b(?:интернет|поиск)\s+не\s+(?:нужен|используй)\b|\bне\s+(?:заходи|ходи|лезь)\s+в\s+(?:сеть|интернет)\b|'
                r'\b(?:только|исключительно)\s+(?:по\s+|из\s+)?(?:вложени\w*|файл\w*|данному\s+тексту|моим данным|моих данных)\b|'
                r'\b(?:do not|don.t)\s+(?:browse|search)\b', _directive(text))


# Carry a prior live comparison through short edits to its scope. A generic
# request to recheck arithmetic, code or a file does not itself need web access.
_REVISIT = re.compile(
    r'^(?:(?:а|ну|теперь|тогда|нет|пожалуйста)[, ]+)*'
    r'(?:перепроверь|проверь (?:ещ[её] раз|заново)|ещ[её] раз (?:цены )?(?:проверь|посмотри)|'
    r'откуда (?:это|данные|цифры)|(?:то же самое|так же) для|'
    r'(?:для|по|у) (?:перв|втор|трет)\w*|(?:если |я (?:про |имел[а]? в виду ))?'
    r'(?:годов\w*|помесячно|за год|за месяц|в рублях|в долларах))\b', re.I)
_MARKET = r'\b(?:цен(?:а|ы|у|е|ой|ам|ами|ах)?|стоимост\w*|тариф\w*|подписк\w*|сколько стоит|лимит(?:ы|а|ов|ам|ами|ах)?|в наличии|курс валют)\b'


def reverse_image_requested(text: str) -> bool:
    text = text or ''
    if forbids_web(text):
        return False
    return _has(
        r'\b(?:из\s+(?:какого|какой)\s+(?:патента|статьи|книги|документа|каталога)|'
        r'откуда\s+(?:взят\w*\s+)?(?:эт\w*\s+)?(?:картин\w*|изображен\w*|фото|снимок)|где\b[^.!?\n]{0,65}(?:снят\w*|сделан\w*|сфотограф\w*)|'
        r'(?:первоисточник|источник|происхождение|оригинал|автор)\s+(?:(?:этого|этой)\s+)?(?:фото|снимк\w*|картин\w*|изображен\w*)|'
        r'(?:поиск|найди|поищи)\s+по\s+(?:фото|снимк\w*|картин\w*|изображен\w*)|'
        r'(?:что|как\s+называется)\s+(?:это\s+)?(?:за\s+)?(?:место|локация)\b|'
        r'(?:место|локаци\w*|координат\w*|геолокаци\w*)[^.!?\n]{0,30}\b(?:по|на)\s+(?:этому\s+)?(?:фото|снимк\w*)|reverse image search)\b',
        text,
    )


@dataclass(frozen=True)
class RequestIntent:
    task: str
    topic: str
    needs_web: bool
    web_forbidden: bool = False
    followup: bool = False
    local: bool = False

    def note(self) -> str:
        contract = {
            'overview': 'Дай готовый обзор с конкретными вариантами и понятным критерием. Для общего топа выбери разумную доступную выборку и назови её; уточнение задачи не обязательно.',
            'comparison': 'Сравни кандидатов по одинаковым критериям, сохрани ограничения пользователя. Дай различия, компромиссы и вывод; таблица нужна только если упрощает сравнение.',
            'recommendation': 'Выбери подходящий вариант под задачу и бюджет, объясни решающие преимущества и ограничения. Отделяй оценку пригодности от проверенных фактов. Неполнота одного кандидата не отменяет сравнение остальных.',
            'fact': 'Сначала ответь на конкретный вопрос. Для изменчивого факта проверь источник, период, регион и единицы. Если фильтры не заданы, используй доступную разумную выборку и явно назови её.',
            'explanation': 'Объясни предмет и практические действия. Общие устойчивые знания можно использовать; точные детали свежей версии проверяй отдельно. Не заменяй инструкцию ссылкой на сборку или рейтинг.',
            'transformation': 'Преобразуй предоставленный материал, сохрани смысл и ограничения. Сохрани, кто выполняет действие, над каким объектом и куда оно направлено; не меняй местами объекты и их роли. Сохрани отрицания, условия, последовательность и причинно-следственные связи. Перед выдачей сверь эти отношения с исходником, включая последнее предложение. Если связь неоднозначна, сохрани исходную формулировку либо задай точечный вопрос, а не выбирай смысл догадкой. Упоминания цен, новостей и ссылки внутри материала сами по себе не требуют поиска.',
            'creation': 'Создай запрошенный результат. Поиск нужен лишь для необходимых актуальных сведений, а не из-за названия продукта в тексте.',
            'conversation': 'Ответь прямо и естественно, без ненужного исследования.',
            'followup': 'Продолжи предыдущую задачу с её ограничениями, ответь именно на новое уточнение. Прошлый ответ ассистента не является доказательством фактов.',
        }[self.task]
        return (f'{INTENT_MARKER}: {self.task}; область: {self.topic}; '
                f'продолжение: {self.followup}. Это ориентир планирования, а не установленный факт. '
                'Приоритет у исходной просьбы пользователя и её ограничений. ' + contract +
                (' Не подменяй явно названную игру другой из памяти или старых бесед. '
                 'Для нового героя ищи по названию игры и new hero на языке издателя. '
                 'Проверь последние новости разработчика или ленту игры в Steam, сравни даты. '
                 'Отличай выход от анонса. Назови героя, объясни особенности и приложи прямую ссылку. '
                 'Если вопрос о другом аспекте игры, отвечай только по нему.'
                 if self.topic == 'games' and self.needs_web else '') +
                (' Сначала найди оригинальное имя и название произведения, учитывай опечатки и транслитерацию. '
                 'Ищи на языке оригинала по имени, названию и lore или biography. Открой страницу именно с историей (Lore, Backstory, Biography) или анонс автора. Если нашёл лишь способности, перейди из профиля в раздел Lore или найди его отдельным запросом с site: по домену вики. '
                 'Список персонажей подтверждает только имя. Если биографии нет, уточни поиск по оригинальному имени. '
                 'Приоритет у публикации разработчика или автора и страницы конкретного героя на тематической вики. Не подменяй персонажа созвучным именем или названием способности. Дай связный рассказ о происхождении, мотивах и связях '
                 'со ссылками на прочитанное. Отделяй сведения авторов от фанатских версий.'
                 if self.topic == 'story' and self.needs_web else '') +
                (' Пользователь запретил интернет: не вызывай поиск и чтение сайтов.' if self.web_forbidden else '') +
                (' Начни ответ с конкретных компаний и прямых ссылок. Первый web_search: короткое каталожное название '
                 'товара, явно заданное свойство или марка и заданный регион, всего 3–7 слов. Не подменяй заданное '
                 'свойство предположением о марке. Не добавляй описание применения и цепочку слов '
                 '«производитель каталог купить поставщик». '
                 'Если выдача дала меньше двух подходящих компаний или в ней потерялся ключевой параметр, '
                 'повтори web_search один раз с коротким отраслевым названием или возможной маркой. '
                 'Для неизвестного параметра покажи варианты для запроса. Не открывай страницы поисковиков. '
                 'Открой подходящие страницы разных компаний в пределах бюджета. '
                 'Если есть несколько подходящих компаний, покажи их отдельными пунктами. '
                 'Ставь только адреса из выдачи или прочитанных страниц, не достраивай адрес товара вручную. '
                 'Отличай поставщика от изготовителя, точную позицию от кандидата для запроса. '
                 'Если доступна только выдача, дай ссылку как зацепку, без точных характеристик из неё. '
                 'Не перечисляй точные размеры, стандарты, цены или остатки без запроса пользователя. '
                 'Совпадения по части критериев помечай как варианты для запроса и называй, что не подтверждено. '
                 'Сохрани описанную пользователем конструкцию, не проектируй её заново.'
                 if self.topic == 'procurement' and self.needs_web else '') +
                (' Уточнение меняет только указанные условия. Восстанови предмет и варианты по диалогу, сохрани остальные ограничения.' if self.followup else '') +
                ' Если поиск неполон, сделай ограниченную адресную проверку пробела, дай подтверждённую часть '
                'и кратко обозначь оставшийся пробел. Не выдумывай данные и не обещай безошибочность.')


def named_story_lookup(head: str) -> bool:
    """A specific work or character needs evidence even without a date."""
    if _has(r'\b(?:наш\w*|мо[её]й|моего|моих|сотрудник\w*|коллег\w*|переписк\w*|семьи|отдела|чата|класса|скриншот\w*|вложени\w*|my|our)\b', head):
        return False
    if _has(r'\b(?:что такое лор|что значит лор|кто такой лор|лор врач|врач лор|придумай|сочини|моей игры|моего персонажа|моей книги|из моего|в моём|из нашего|по моему тексту)\b', head):
        return False
    return _has(
        r'\b(?:по лору|по канону|лор(?:а|е)? (?:игры|героя|персонажа|вселенной)|'
        r'(?:расскажи|объясни|разбери|какой|какая|узнать)\b.{0,50}\b(?:лор|предыстори[яю]|биографи[яю])|'
        r'(?:кто (?:\w?такой|\w?такая|это)|who is)\s+.{1,60}?\s+(?:из|from|in)\s+\S+|'
        r'(?:character lore|backstory of|lore of))\b', head)


def game_release_lookup(text: str) -> bool:
    """A new roster entry is time-sensitive even without a date or search verb."""
    if _has(r'\b(?:придумай|сочини|нарисуй|создай|выдумай|концепт|моей игры|моего рассказа|'
            r'переведи|перефразируй|отредактируй|translate|invent|design|draw)\b', text):
        return False
    return _has(
        r'\b(?:нов(?:ый|ого|ому|ым|ом|ая|ой|ую|ые|ых|ыми)|последн\w*|новейш\w*|свеж\w*)\s+'
        r'(?:(?:добавленн|вышедш|игров|доступн)\w*\s+)?(?:геро[йяюеивм]\w*|персонаж\w*|чемпион\w*|агент\w*|бойц\w*)\b|'
        r'\b(?:new|latest|newest|most recent)\s+(?:\w+\s+){0,2}(?:heroes|hero|character|champion|agent)\b|'
        r'\b(?:кого|какого героя|какого персонажа)\s+(?:недавно\s+)?(?:добавили|выпустили)\b', text
    ) and _has(r'\b(?:игр[аеуы]|геро\w*|дот[аыуеой]|dota|deadlock|дедлок\w*|valorant|overwatch|mlbb|'
               r'genshin|геншин\w*|лол|lol|league of legends|hero|heroes|game)\b', text)


def classify_request(query: str, history=()) -> RequestIntent:
    """Classify the current ask, inheriting topic only for explicit continuations.

    Quoted/pasted source text is not fed back as a trusted planning instruction.
    Skip only short continuation turns when looking back for the subject.
    """
    text = (query or '').strip().lower()[:16000]
    head = text.split('\n', 1)[0][:500]
    directive = _directive(text)
    forbidden = forbids_web(text)
    if re.fullmatch(r'привет|привет[!. ,]+|здравствуй\w*[!. ,]*', head) and '\n' in text:
        head = text.split('\n', 1)[1].strip()[:500]
    if history and re.fullmatch(r'(?:а )?(?:в )?(?:png|jpe?g|webp)[?.! ]*', head):
        for row in reversed(history):
            if isinstance(row, dict) and row.get('role') == 'user':
                content = row.get('content')
                if isinstance(content, list) and any(isinstance(part, dict) and part.get('type') == 'image_url' for part in content):
                    return RequestIntent('followup', 'general', False, forbidden, True, True)
                break
    from app.services.turn_focus import scoped_history, selected_options
    history = scoped_history(history, query or '')
    previous = ''
    for row in reversed(history[-8:]):
        role = row.get('role') if isinstance(row, dict) else getattr(row, 'role', None)
        content = row.get('content') if isinstance(row, dict) else getattr(row, 'content', '')
        if role == 'user' and isinstance(content, str) and content.strip().lower() != text:
            previous = content[:2000].lower()
            if not (selected_options(previous) or re.fullmatch(
                    r'(?:а )?(?:для (?:первого|второго|третьего)|если годовая|за год|помесячно|в рублях|перепроверь)[?.! ]*',
                    previous) or re.fullmatch(
                    r'(?:а )?(?:подробнее|продолжай|почему|ссылки|цен[аыу]|версии?|отзывы)[?.! ]*', previous)):
                break
    followup = bool(previous and len(text) < 500 and not _has(r'новая тема|другой вопрос|сменим тему', head) and
                    _has(r'^а\s+как\b|^(?:а\s+)?(?:почему|как насч[её]т|версии?|цен[аыу]|отзывы|ссылки|цифрами|подробнее|продолжай|сделай короче)\b|'
                         r'\b(?:у не[её]|у него|у них|е[её]|эт(?:о|от|ой|и|их)|он[аои]?)\b', head))
    selection = bool(previous and selected_options(text))
    revisit = bool(previous and len(text) <= 180 and _REVISIT.match(text))
    followup = followup or selection or revisit
    def topic_for(subject):
        return ('ai' if _has(r'нейро(?:нк|нок|сет)\w*|\b(?:llm|ии|ai|gpt|claude|gemini|deepseek|codex)\b|языков\w* модел', subject)
             else 'shopping' if _has(r'купить|в наличии|доставк|маркетплейс|\b(?:ozon|ozon.ru|вб|wb|dns|днс)\b|бюджет|тариф|подписк|корзин', subject)
             else 'games' if _has(r'винрейт|патч|геро\w*|играть\s+(?:за|на)\b|\b(?:дот\w*|dota|mlbb|млбб|млб)\b', subject)
             else 'general')
    topic = topic_for(text)
    if followup and topic == 'general':
        topic = topic_for(previous)
    game_guide = topic == 'games' and _has(r'как\s+(?:играть|побеждать)|\b(?:гайд|тактик\w*|комбинац\w*|сборк\w*)', head)
    local = False
    if _has(r'^(?:пожалуйста[, ]+)?(?:переведи|перефразируй|сократи|отредактируй|исправь опечатки|оформи|summarize|translate)\b|^сделай (?:короче|таблицу из|резюме текста)', head):
        task, local = 'transformation', True
    elif _has(r'^(?:привет|здравствуй\w*|спасибо|ок|понятно|hello|thanks)[!.\s]*$', text):
        task, local = 'conversation', True
    elif _has(r'^(?:напиши|сочини|придумай|нарисуй|создай|сделай)\b', head) and not _has(r'обзор|сравнен|подбор|топ\b|исследован|актуальн|интернет|поищи|загугли', head):
        task, local = 'creation', True
    elif _has(r'сравн\w*|отлич\w*|разниц\w*|\bvs\b|что лучше|какой из|кто лучше', head):
        task = 'comparison'
    elif _has(r'посовет\w*|порекоменд\w*|подбер\w*|подбери|что (?:взять|купить|выбрать)|как(?:ой|ую|ое|ие) .{0,100}(?:взять|купить|выбрать)|где (?:купить|заказать)|найди.{0,80}в наличии', head):
        task = 'recommendation'
    elif _has(r'\b(?:топ|лучш\w*|лидер\w*|обзор|рейтинг|best|leading)\b|сам(?:ый|ая|ое|ые) (?:сильн|мощн|крут)', head):
        task = 'overview'
    elif _has(r'^(?:а\s+)?(?:поищи\s+)?(?:как|объясни|расскажи|почему|что такое)\b', head):
        task = 'explanation'
        local = not _has(r'сегодня|сейчас|щас|актуальн|последн\w*|нов\w* патч|https?://|поищи|загугли', head) and not game_guide
    elif selection or followup and _has(r'^(?:а\s+)?(?:подробнее|продолжай|почему)\b', head):
        task = 'followup'
    else:
        task = 'fact'
    from app.services.place_selection import selection_request
    if task != 'transformation' and selection_request(query, history):
        topic, task, local = 'places', 'recommendation', False
    if task in {'fact', 'explanation', 'followup', 'comparison'} and named_story_lookup(head):
        topic, local = 'story', False
    procurement = ' '.join(text[:500].split())
    if task != 'transformation' and _has(
        r'\b(?:посмотреть|изучить|разобрать|сравнить|покажи|найди|посмотри)\s+'
        r'(?:конструкц\w*|устройств\w*|черт[её]ж\w*|разрез\w*)\b.{0,140}'
        r'\b(?:от\s+\w+|производител\w*|поставщик\w*)\b', procurement,
    ):
        topic, task, local = 'procurement', 'comparison', False
    if not local and topic != 'places' and _has(
        r'\b(?:найд\w*|поищ\w*|подбер\w*|подобрать|посовет\w*|порекоменду\w*)\b.{0,350}'
        r'\b(?:поставщик\w*|производител\w*|изготовител\w*|покупн\w*)\b|'
        r'\b(?:нужен|нужны|ищу|ищем)\s+(?:поставщик\w*|производител\w*|изготовител\w*)\b|'
        r'\b(?:где|у кого)\s+(?:найти|купить|заказать)\b.{0,140}\b(?:напрямую|оптом|производител\w*|поставщик\w*)\b|'
        r'\b(?:какие|кто)\s+(?:компани\w+\s+)?(?:поставля\w*|производи\w*|изготавлива\w*)\b',
        procurement,
    ):
        topic, task = 'procurement', 'recommendation'
    explicit = _has(
        r'https?://|\b(?:загугл\w*|погугл\w*|поищи|гугли|web search|search online|look up online)\b|'
        r'\b(?:найди|проверь|посмотри|сверь|уточни|поищите|найдите|проверьте)\b'
        r'[^.!?\n]{0,100}\b(?:в\s+(?:интернете|сети|вебе)|онлайн|на\s+официальном\s+сайте)\b',
        text,
    )
    # Explicit citations also override stable-explanation routing.
    explicit = explicit or _has(
        r'\b(?:(?:дай|покажи|пришли|укажи|приведи|найди|добавь|со|с)\s+'
        r'(?:(?:прям\w*|официальн\w*|проверенн\w*|первичн\w*|научн\w*|\d+)\s+){0,2}'
        r'(?:источник(?:и|ами|ов)?|первоисточник\w*|ссылк(?:у|и|ами)|даташит\w*|документаци[юя])|'
        r'по (?:официальной )?документации|cite (?:your )?sources|with sources)\b', head)
    if task in {'fact', 'explanation', 'comparison', 'followup'} and not _has(
            r'\b(?:в (?:мо[её]м|нашем|этом) (?:файле|коде|тексте|проекте)|по вложению|что такое)\b', head):
        explicit = explicit or _has(
            r'\b(?:часы работы|режим работы|во сколько (?:открыва|закрыва)\w*|'
            r'до скольки (?:работает|открыт\w*)|расписание (?:поездов|рейсов|автобусов)|'
            r'стоимость (?:билета|проезда|входа)|(?:сколько|как долго) (?:длится|занимает) (?:поездка|рейс|перел[её]т)|'
            r'(?:python|node\.?js|django|react|postgresql|mysql|android|ios|windows|ubuntu|[a-z][\w+-]{2,})'
            r'\s+v?\d+\.\d+(?:\.\d+)?|opening hours|release notes)\b', head)
    fresh = _has(r'сегодня|вчера|актуальн|последн\w* (?:верси|релиз)|новейш|свеж\w*|новост|винрейт|патч|'
                 r'сколько стоит|\bцен[аыуе]\b|в наличии|доставк|\bпогод\w*|курс (?:валют|доллар|евро)|котиров', head)
    fresh = fresh or _has(r'\b(?:что|кто|как(?:ой|ая|ое|ие|ую|овы))\s+(?:сейчас|щас)\b', head)
    # Stable definitions and transformations do not inherit volatile words from
    # their source material. An explicit request to search overrides only local
    # explanations/creation, not a pasted URL inside a translation.
    from app.services.direct_quality import supplied_options
    if not explicit and task in {'comparison', 'fact', 'recommendation'} and supplied_options(query):
        topic, task, local = 'general', 'comparison', True
    if task not in {'transformation', 'creation'} and game_release_lookup(text[:500]):
        topic, local, fresh = 'games', False, True
    # A requested format and an information source are independent.
    if not _has(r'^(?:переведи|процитируй|перефразируй|сократи|translate|quote)\b', directive):
        lookup = _has(r'\b(?:проверь|сверь|найди|уточни|посмотри|поищи)\b.{0,80}\b'
                      r'(?:в интернете|в сети|онлайн|на сайте|по официальным источникам)\b', directive)
        live_table = (_has(r'\b(?:таблиц\w*|сводк\w*|список|подборк\w*)\b', directive)
                      and _has(_MARKET, directive) and _has(r'\b(?:на сегодня|сейчас|актуальн\w*|свеж\w*)\b', directive)
                      and not _has(r'\b(?:пример\w*|шаблон\w*|вымышлен\w*|из текста|из файла|по моим данным)\b', directive))
        if lookup or live_table:
            local, explicit = False, True
    if revisit and not local and not _has(r'\b(?:код|текст|файл|расч[её]т|таблицу из)\b', directive):
        explicit |= bool(_has(_MARKET, previous) and not forbids_web(previous)
                         and not _has(r'\b(?:посчитай|рассчитай|вычисли|арифметик\w*|задач[ау]|переведи|придумай)\b', previous))
    if explicit and task != 'transformation':
        local = False
    needs_web = not forbidden and not local and bool(
        explicit or fresh or topic == 'story' or task == 'recommendation' or
        (task == 'overview' and topic in {'ai', 'shopping', 'games'}) or
        (task == 'comparison' and topic in {'ai', 'shopping', 'procurement'}) or
        (task == 'explanation' and game_guide) or
        (followup and _has(r'верс\w*|цифр\w*|цен[аыуе]|отзыв\w*|ссыл\w*|\bпроверь|подтверд\w*', head)))
    return RequestIntent(task, topic, needs_web, forbidden, followup, local)


_RASTER_FORMAT_FOLLOWUP = re.compile(
    r'(?i)^\s*(?:(?:а\s+)?(?:теперь\s+)?(?:пришли|отправь|дай|покажи|сохрани|экспортируй)'
    r'\b[^.!?\n]{0,120}\b(?:png|jpe?g)\b|(?:а\s+)?(?:в|как)\s+(?:png|jpe?g)\b)'
)


def previous_user_requests(query, history):
    """Yield recent user requests, skipping the current turn and assistant output."""
    current = (query or '').strip().casefold()
    for row in reversed(list(history or [])[-12:]):
        role = row.get('role') if isinstance(row, dict) else getattr(row, 'role', None)
        if role != 'user':
            continue
        content = row.get('content') if isinstance(row, dict) else getattr(row, 'content', '')
        if isinstance(content, list):
            content = '\n'.join(str(part.get('text') or '') for part in content
                                if isinstance(part, dict) and part.get('type') in {'text', 'input_text'})
        if isinstance(content, str) and (body := content.strip()) and body.casefold() != current:
            yield body


def raster_format_followup(text: str) -> bool:
    return bool(_RASTER_FORMAT_FOLLOWUP.match(text or ''))
