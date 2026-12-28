"""Route personal conversations independently of message length and compact-mode heuristics."""
import re

_CONTEXT = re.compile(
    r"(?i)\b(?:психолог(?:и[яиюей]|ическ\w*|ом|а)?|отношени(?:я[хм]?|й)|самооценк\w*|"
    r"одиночеств\w*|выгорани\w*|расставани\w*|манипуляци\w*|личны\w* границ\w*|"
    r"psychology|relationship[s]?|self.esteem|breakup|burnout)\b"
)
_EMOTION = re.compile(
    r"(?i)\b(?:я|меня|мне|мной|мы|мои?|мой|нам|нас|себя|со мной)\b.{0,110}?"
    r"\b(?:обид\w*|одинок\w*|стыд\w*|тревож\w*|виноват\w*|злюсь|злит|бесит|"
    r"боюсь|страшно|заде\w*|расстро\w*|расстали\w*|ревну\w*|поссор\w*|груст\w*|"
    r"чувств\w*|пережива\w*|вымот\w*|истоща\w*|игнорир\w*|используют|"
    r"реагирую|завишу|раздража\w*|люблю|любят|не слышат|не ценят)\b|"
    r"\b(?:помоги разобраться в себе|хочу выговориться|просто выслушай|"
    r"i (?:feel|am feeling|keep worrying|am afraid))\b"
)
_CONTINUE = re.compile(
    r"(?i)^(?:а |и )?(?:почему|что (?:мне |с этим )?делать|как (?:мне |им |ей |ему |это |быть)|"
    r"что (?:сказать|ответить|написать)|нет|не совсем|ты не понял|дело в|подробнее|продолжай|"
    r"он[аи]?|мне|без советов|давай глубже|what should i|how do i)\b"
)
_OTHER = re.compile(
    r"(?i)https?://|поищи|найди (?:статьи|исследования)|\b(?:источники|презентаци\w*|файл\w*|"
    r"таблиц\w*|код|скрипт|python|html|sql|ошибк\w* компиляции|переведи|перефразируй|"
    r"сократи|нарисуй|создай|сгенерируй|купить|цен[аыу]|погода|новая тема|другой вопрос)\b"
)

PERSONAL_GUIDANCE = (
    "В личном разговоре опирайся на конкретные слова человека. Различай произошедшее, "
    "чувства и предположения о мотивах. Не ставь диагнозов и не приписывай намерений. "
    "Если человек поправил тебя, отбрось ошибочную трактовку, включая её последствия для советов и примеров. "
    "Сохраняй смысл цитат. Не добавляй событий в текст от лица пользователя. "
    "Когда просят понять реакцию, объясни возможную связь с ситуацией, отмечая неопределённость. "
    "Если человек хочет выговориться, выслушай без упражнений и плана действий. "
    "Когда просят слова для разговора, предложи естественную реплику. "
    "Если для понимания важна деталь, задай один бережный вопрос."
)


def personal_turn(text, history):
    text = text.strip()[:8000]
    if _OTHER.search(text):
        return False
    if _CONTEXT.search(text) or _EMOTION.search(text):
        return True
    if len(text) > 400 or not _CONTINUE.search(text):
        return False
    depth = 0
    for row in reversed(history[-10:]):
        if not isinstance(row, dict) or row.get("role") != "user":
            continue
        prior = row.get("content")
        if not isinstance(prior, str) or _OTHER.search(prior):
            break
        if _CONTEXT.search(prior) or _EMOTION.search(prior):
            return True
        depth += 1
        if depth >= 3 or not _CONTINUE.search(prior.strip()):
            break
    return False
