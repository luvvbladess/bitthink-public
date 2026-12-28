export type FollowUpIcon =
  | 'diagram'
  | 'table'
  | 'calc'
  | 'check'
  | 'shorten'
  | 'risks'
  | 'code'
  | 'sparkle'
  | 'search'
  | 'style';

export type FollowUpChip = { label: string; text: string; icon?: FollowUpIcon };
export type FollowUpMode = 'auto' | 'computer' | 'studio' | 'research' | 'docgen';

export function followUpMode(selected?: string | null): FollowUpMode {
  if (selected === 'director') return 'computer';
  if (selected === 'studio') return 'studio';
  if (selected === 'docgen') return 'docgen';
  if (selected === 'gpt-6-sol' || selected === 'gpt-5.6-sol' || selected === 'gpt-5.6-sol-pro' || selected === 'gpt-5.6-terra') {
    return 'research';
  }
  return 'auto';
}

function hasExecutableCodeFence(text: string): boolean {
  const re = /```([a-zA-Z0-9_+\-.]*)\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const lang = (match[1] || '').toLowerCase();
    if (lang === 'mermaid' || lang.startsWith('bitthink-')) continue;
    return true;
  }
  return false;
}

function hasSignificantNumbers(text: string): boolean {
  if (/[₽$€£]/.test(text)) return true;
  const pctCount = (text.match(/\d+(?:[.,]\d+)?\s*%/g) || []).length;
  if (pctCount >= 2) return true;
  const numUnits = (text.match(/\d[\d\s.,]*\s*(?:тыс|млн|млрд|руб|usd|eur|кг|м²|квт|мес|лет|год|дн|час|шт)/gi) || []).length;
  return numUnits >= 4;
}

function hasMarkdownTable(text: string): boolean {
  return /\|[^\n]+\|\r?\n\|[\s:\-|]+\|/.test(text);
}

export function followUpChips(
  userText: string,
  assistantText: string,
  mode: FollowUpMode,
  hasCanvas = false,
): FollowUpChip[] {
  const user = (userText || '').toLowerCase();
  const answer = (assistantText || '').trim();
  if (answer.length < 40) return [];

  if (mode === 'docgen') {
    // A follow-up chip here would launch another multi-hour, thousand-call run.
    return [];
  }

  if (mode === 'studio' || hasCanvas) {
    if (!hasCanvas) {
      return [
        {
          label: 'Собрать на холст',
          icon: 'sparkle',
          text: 'Собери презентацию на холст справа по файлам и брифу. Не пиши концепт текстом — нужен живой макет.',
        },
      ];
    }
    return [
      {
        label: 'Проверить читаемость',
        icon: 'check',
        text: 'Проверь читаемость текущего макета: контраст, размеры текста, переносы и наложения. Исправь найденные проблемы, сохрани содержание и визуальный стиль.',
      },
      {
        label: 'Адаптив для телефона',
        icon: 'style',
        text: 'Адаптируй текущий макет под мобильные экраны (390px): проверь отступы, перенос заголовков, кнопки и таблицы. Сохрани десктопную версию и содержание.',
      },
      {
        label: 'Другой стиль',
        icon: 'sparkle',
        text: 'Измени визуальный стиль текущего макета, сделай его выразительнее и чище. Сохрани содержание.',
      },
    ];
  }

  // Follow-ups describe the user's task, rather than the selected provider.
  const retailer = /ozon\.|wildberries\.|market\.yandex\.|dns-shop\.|озон|вайлдбер|маркетплейс/.test(user);
  const shopping = /наушник|(?:^|[^а-яё])раци[яиюй](?:$|[^а-яё])|товар|закуп|компонент[а-яё]* для плат|электронн[а-яё]* компонент/.test(user);
  if (retailer || (shopping && !/react|typescript|javascript|python|программ|исходн|код/.test(user))) {
    return [
      {
        label: 'Обновить цены и наличие',
        icon: 'search',
        text: 'Обнови цены и наличие именно этих товаров по прямым карточкам. Сохрани точные модели, варианты и продавцов; покажи дату проверки и изменения. Недоступные данные не подставляй из других предложений.',
      },
      {
        label: 'Сравнить отзывы',
        icon: 'table',
        text: 'Сравни содержание отзывов об этих товарах: повторяющиеся плюсы, недостатки и жалобы. Прочитай не больше 20 отзывов на товар, укажи источники и размер прочитанной выборки. Если тексты недоступны, скажи об этом.',
      },
      {
        label: 'Доставка и итог',
        icon: 'calc',
        text: 'Сравни доставку и полную стоимость этих конкретных предложений. Если город доставки ещё неизвестен, сначала уточни его. Отдельно укажи условия банковских скидок и неподтверждённые данные.',
      },
    ];
  }

  if (/скил|запомни как скил|добавь скил|мои скил/.test(user)) {
    return [
      { label: 'Показать скилы', icon: 'sparkle', text: 'Покажи каталог скилов: общие и те, что сохранены для меня' },
      { label: 'Запомнить как скил', icon: 'check', text: 'Запомни это как мой скил: имя латиницей, когда включать и правила работы' },
    ];
  }

  if (/фото|картин|где сня|локац|на снимк/.test(user)) {
    return [
      { label: 'Как добраться', icon: 'search', text: 'Как туда добраться общественным транспортом и что ориентир у входа' },
      { label: 'Что рядом', icon: 'sparkle', text: 'Что посмотреть рядом в радиусе 15 минут пешком' },
    ];
  }

  if (hasExecutableCodeFence(answer) || /код|python|скрипт|ошибк|баг|typescript|javascript|sql|\bdef\b|\bfunction\b/.test(user)) {
    return [
      { label: 'Найти баги', icon: 'check', text: 'Проверь этот код на скрытые баги, крайние случаи и потенциальные уязвимости. Покажи, что стоит исправить.' },
      { label: 'Добавить тесты', icon: 'code', text: 'Напиши лаконичные тесты для этого решения, включая граничные случаи и невалидный ввод.' },
      { label: 'Объяснить проще', icon: 'shorten', text: 'Объясни логику этого решения простыми словами по шагам и отметь, где чаще всего ошибаются.' },
    ];
  }

  if (hasSignificantNumbers(answer)) {
    return [
      { label: 'Проверить расчёты', icon: 'check', text: 'Проверь все цифры, формулы и единицы измерения в предыдущем ответе. Покажи найденные ошибки или подтверди расчёт.' },
      { label: 'Сделать калькулятор', icon: 'calc', text: 'Собери по этим формулам и параметрам интерактивный HTML-калькулятор для открытия на Холсте.' },
      { label: 'Свести в таблицу', icon: 'table', text: 'Сведи все ключевые цифры и выводы из ответа в наглядную таблицу.' },
    ];
  }

  if (hasMarkdownTable(answer) || /сравни|vs |что лучше|что выбрать/.test(user)) {
    return [
      { label: 'Что выбрать', icon: 'sparkle', text: 'Скажи, что выбрать в типичном случае и в каких ситуациях лучше альтернатива.' },
      { label: 'Найти риски', icon: 'risks', text: 'Какие риски, скрытые ограничения и подводные камни есть у каждого варианта?' },
      { label: 'Сделать схему', icon: 'diagram', text: 'Построй наглядную диаграмму Mermaid для быстрого выбора варианта по условиям.' },
    ];
  }

  if (/отч[её]т|документ|презентац|слайд/.test(user)) {
    return [
      { label: 'Проверить факты', icon: 'check', text: 'Проверь ключевые факты, цифры и расчёты в этом результате. Покажи только найденные проблемы и исправления со ссылками.' },
      { label: 'Сделать короче', icon: 'shorten', text: 'Сократи текст этого результата до сути, сохрани выводы, важные цифры, ссылки и структуру.' },
      { label: 'Сделать схему', icon: 'diagram', text: 'Визуализируй ключевую логику этого материала в виде наглядной схемы Mermaid.' },
    ];
  }

  if (mode === 'computer') {
    return [
      { label: 'Проверить факты', icon: 'check', text: 'Перепроверь ключевые факты, цифры и выводы в этом результате и отметь, если что-то не подтвердилось.' },
      { label: 'Свести в таблицу', icon: 'table', text: 'Оформи основные результаты в компактную таблицу для сравнения и принятия решения.' },
      { label: 'Краткое резюме', icon: 'shorten', text: 'Дай краткое резюме в 5 тезисах: что сделано, главный вывод и следующий шаг.' },
    ];
  }

  if (mode === 'research' || /новост|сейчас|актуаль|найд/.test(user)) {
    return [
      { label: 'Что изменилось', icon: 'search', text: 'Что изменилось за последний месяц и на что смотреть дальше?' },
      { label: 'Кратко в тезисах', icon: 'shorten', text: 'Собери главное из ответа в 5 коротких тезисах.' },
      { label: 'Сравнить альтернативы', icon: 'table', text: 'Сравни основные альтернативы в таблице по плюсам, минусам и стоимости.' },
    ];
  }

  const hasMermaid = /```mermaid/i.test(answer);
  if (answer.length >= 650 && !hasMermaid) {
    return [
      { label: 'Сделать схему', icon: 'diagram', text: 'Преврати ключевую логику из этого ответа в наглядную диаграмму Mermaid.' },
      { label: 'Кратко в 5 тезисах', icon: 'shorten', text: 'Сожми весь ответ до 5 чётких тезисов без воды.' },
      { label: 'Найти риски', icon: 'risks', text: 'Какие главные риски и слепые зоны стоит учесть по этой теме?' },
    ];
  }

  return [
    { label: 'Сделать схему', icon: 'diagram', text: 'Построй наглядную схему Mermaid, чтобы было проще понять структуру.' },
    { label: 'Чеклист', icon: 'check', text: 'Собери короткий практический чеклист: что сделать дальше по шагам.' },
    { label: 'Упростить', icon: 'shorten', text: 'Объясни самую важную мысль ещё проще и с живым примером.' },
  ];
}
