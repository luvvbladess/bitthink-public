type DraftFile = Pick<File, 'name' | 'size'>;

export function suggestedDraftMode(text: string, files: DraftFile[], computer?: boolean) {
  const task = text.trim().toLowerCase();
  const direct = task.replace(/^(?:привет|здравствуй(?:те)?|пожалуйста)[,.!]\s*/u, '');
  if (/^(?:напиши|сделай|создай|подготовь|составь)\s+(?:(?:текстовый|подробный)\s+)?(?:промпт|тз|пример|описание)(?=\s|[,.!:]|$)/u.test(direct)) return null;

  const outputAction = /^(?:подготовь|собери|создай|сделай|сформируй|выгрузи|сгенерируй|сохрани|конвертируй)(?=\s|[,.!:]|$)/u.test(direct);
  const outputFile = /\s(?:в(?:о)?|как|в формате|в файл(?:е)?)\s+(?:(?:формате|файле|файл|разметкой|разметке|с разметкой)\s+)*(?:xlsx|docx|pptx|excel|markdown|csv|pdf|step|word)(?=\s|[,.!:]|$)/u.test(direct);
  const namedOutput = /^(?:создай|сохрани|выгрузи|сделай|подготовь|сгенерируй)\s+(?:файл\s+)?[^\s]+\.(?:xlsx|docx|pptx|md|csv|pdf|step)(?=\s|[,.!:]|$)/u.test(direct);
  const explicitArtifact = /^(?:подготовь|собери|создай|сделай|сформируй|сгенерируй)\s+(?:мне\s+)?(?:презентацию|файл)(?=\s|[,.!:]|$)/u.test(direct);
  const file = outputAction && (outputFile || namedOutput || explicitArtifact);
  const product = /^(?:создай|собери|сделай|разработай)\s+(?:(?:рабочий|готовый|простой|новый)\s+)?(?:сайт|лендинг|приложение|дашборд|веб-сервис)(?=\s|[,.!:]|$)/u.test(direct);
  const documents = files.filter(({ name }) => /\.(?:pdf|docx?|xlsx?|pptx?|csv|tiff?)$/i.test(name));
  const largeDocument = documents.some(({ size }) => size >= 1024 * 1024);

  if (computer && (file || product)) {
    return { id: 'director', label: 'Оркестратор', reason: product ? 'Для сборки и проверки проекта.' : 'Для создания файла на скачивание.' };
  }
  if (computer && (documents.length >= 2 || largeDocument)) {
    return { id: 'director', label: 'Оркестратор', reason: 'Для разбора большого документа или нескольких файлов.' };
  }
  return null;
}
