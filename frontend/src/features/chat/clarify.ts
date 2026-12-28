export const CLARIFY_QUERY = '__clarify__';

export interface ClarifyQuestion {
  prompt: string;
  options: string[];
}

export interface SearchItem {
  query: string;
  summary: string;
  evidence_state?: 'read' | 'retrieved' | 'failed' | 'insufficient';
  reviews_state?: 'read' | 'not_extracted' | 'unknown';
  read_at?: string;
  cached?: boolean;
  source_id?: string;
  origin?: 'search' | 'page' | 'archive';
  published_at?: string;
  answer_excerpt?: string;
  answer_context?: string;
}

export const RUN_COMPLETION_QUERY = '__run_completion__';

const partialReasons = {
  budget: 'Достигнут лимит выполнения.',
  validation: 'Проверка результата ещё не завершена.',
  artifact: 'Запрошенный файл пока не подтверждён.',
  work: 'Часть работы ещё не выполнена.',
};

export function partialResultNote(search?: SearchItem[] | null): string | undefined {
  const reason = search?.find(item => item?.query === RUN_COMPLETION_QUERY)?.summary;
  return reason && Object.prototype.hasOwnProperty.call(partialReasons, reason)
    ? partialReasons[reason as keyof typeof partialReasons] : undefined;
}

export function splitSearch(search?: SearchItem[] | null): {
  sources: SearchItem[];
  questions: ClarifyQuestion[];
} {
  const sources: SearchItem[] = [];
  let questions: ClarifyQuestion[] = [];
  for (const item of search || []) {
    if (item?.query === '__project_results__' || item?.query === '__mode_switch__' || item?.query === '__answer_usage__' || item?.query === RUN_COMPLETION_QUERY) continue;
    if (item?.query !== CLARIFY_QUERY) {
      if (item?.query || item?.summary) sources.push(item);
      continue;
    }
    try {
      const parsed = JSON.parse(item.summary || '');
      const list = Array.isArray(parsed?.questions) ? parsed.questions : [];
      questions = list
        .map((entry: { prompt?: string; options?: string[] }) => ({
          prompt: String(entry?.prompt || '').trim(),
          options: (entry?.options || []).map((option) => String(option || '').trim()).filter(Boolean).slice(0, 6),
        }))
        .filter((entry: ClarifyQuestion) => entry.prompt.length >= 8 && entry.options.length >= 2)
        .slice(0, 3);
    } catch {
      questions = [];
    }
  }
  return { sources, questions };
}

function isOtherOption(label: string): boolean {
  return /^(other|другое|свой вариант)$/i.test(label.trim());
}

export function formatClarifyReply(
  questions: ClarifyQuestion[],
  answers: Array<string | null>,
): string {
  const lines = questions.map((question, index) => {
    const answer = (answers[index] || '').trim();
    return `${index + 1}. ${question.prompt} – ${answer || 'пропущено'}`;
  });
  if (answers.every((item) => !item)) {
    return 'Уточнения пропущены. Действуй по здравому смыслу.';
  }
  return `Уточнения по задаче:\n${lines.join('\n')}`;
}

export function isClarifyReply(text: string): boolean {
  const stripped = (text || '').trim();
  return stripped.startsWith('Уточнения по задаче:') || stripped.startsWith('Уточнения пропущены');
}

export const CLARIFY_ACK = 'Ответы получены';

export function isClarifyMessage(search?: SearchItem[] | null): boolean {
  return splitSearch(search).questions.length > 0;
}

export { isOtherOption };
