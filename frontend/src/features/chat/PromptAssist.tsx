import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Box, Button, IconButton, TextField } from '@mui/material';
import {
  Browser,
  Calculator,
  Checks,
  Code,
  FlowArrow,
  Globe,
  ListChecks,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Sparkle,
  Table,
  Translate,
  X,
  type Icon,
} from '@phosphor-icons/react';

export type Mention = { kind: string; label: string; get: () => string | Promise<string> };

export function snippet(label: string, value: string) {
  const clean = value.trim();
  if (!clean) throw Error();
  return label + ' (цитата для контекста):\n' + clean.slice(0, 4000).split('\n').map(s => '> ' + s).join('\n') +
    (clean.length > 4000 ? '\n> … (фрагмент)' : '') + '\n\n';
}

type SlashCommand = {
  id: string;
  name: string;
  desc: string;
  prompt: string;
  Icon: Icon;
  custom?: boolean;
};

type CustomCommandRecord = {
  id: string;
  name: string;
  prompt: string;
};

const CUSTOM_KEY = 'bt:custom-slash-commands';

const BUILTIN_COMMANDS: SlashCommand[] = [
  { id: 'scheme', name: 'схема', desc: 'Диаграмма Mermaid', prompt: 'Построй наглядную диаграмму Mermaid для процесса или архитектуры: ', Icon: FlowArrow },
  { id: 'table', name: 'таблица', desc: 'Сравнить в таблице', prompt: 'Сравни в таблице по одинаковым критериям и дай короткий вывод: ', Icon: Table },
  { id: 'prototype', name: 'прототип', desc: 'Интерактивный HTML-макет', prompt: 'Собери интерактивный HTML/JS-прототип в одном файле для открытия на Холсте: ', Icon: Browser },
  { id: 'calc', name: 'расчёт', desc: 'Интерактивный калькулятор', prompt: 'Сделай интерактивный HTML-калькулятор с формулами для открытия на Холсте: ', Icon: Calculator },
  { id: 'check', name: 'проверь', desc: 'Проверить факты и цифры', prompt: 'Проверь факты, расчёты, логику и скрытые риски в следующем тексте: ', Icon: Checks },
  { id: 'summary', name: 'резюме', desc: 'Кратко в 5 тезисах', prompt: 'Сожми главное в 5 коротких тезисах без воды: ', Icon: ListChecks },
  { id: 'plan', name: 'план', desc: 'Пошаговый план', prompt: 'Составь пошаговый план с этапами, сроками и проверкой результата: ', Icon: ListChecks },
  { id: 'search', name: 'поиск', desc: 'Проверить в интернете', prompt: 'Проверь в интернете и дай ссылки на первоисточники: ', Icon: MagnifyingGlass },
  { id: 'edit', name: 'правка', desc: 'Отредактировать текст', prompt: 'Отредактируй текст, улучшив стиль и читаемость, сохранив смысл и факты: ', Icon: PencilSimple },
  { id: 'translate', name: 'перевод', desc: 'Перевести естественно', prompt: 'Переведи естественно, без канцелярита и потери нюансов: ', Icon: Translate },
  { id: 'code', name: 'код', desc: 'Написать и объяснить код', prompt: 'Напиши чистое рабочее решение с обработкой ошибок и кратко объясни его: ', Icon: Code },
  { id: 'site', name: 'лендинг', desc: 'Страница для Холста', prompt: 'Сверстай адаптивный современный лендинг в одном HTML-файле для открытия на Холсте: ', Icon: Globe },
];

function loadCustomCommands(): CustomCommandRecord[] {
  try {
    const raw = localStorage.getItem(CUSTOM_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is CustomCommandRecord =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as CustomCommandRecord).id === 'string' &&
          typeof (item as CustomCommandRecord).name === 'string' &&
          typeof (item as CustomCommandRecord).prompt === 'string',
      )
      .slice(0, 30);
  } catch {
    return [];
  }
}

function saveCustomCommands(items: CustomCommandRecord[]) {
  try {
    localStorage.setItem(CUSTOM_KEY, JSON.stringify(items.slice(0, 30)));
  } catch {
    // Storage optional
  }
}

type ChoiceItem = {
  key: string;
  kind: string;
  label: string;
  desc?: string;
  Icon?: Icon;
  customId?: string;
  get: () => string | Promise<string>;
};

export function PromptAssist({
  text,
  input,
  load,
  change,
  slash = true,
  forceSlashOpen = false,
  onCloseSlash,
}: {
  text: string;
  input: RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
  load?: () => Promise<Mention[]>;
  change: (value: string) => void;
  slash?: boolean;
  forceSlashOpen?: boolean;
  onCloseSlash?: () => void;
}) {
  const match = load ? /(?:^|\s)@([^\n@]{0,50})$/.exec(text) : null;
  const query = match?.[1].toLowerCase();
  const typedCmd = slash ? /^\/([а-яёa-z0-9_-]*)$/i.exec(text)?.[1].toLowerCase() : undefined;
  const isSlashMode = slash && (forceSlashOpen || typedCmd !== undefined);
  const slashQuery = typedCmd ?? '';

  const [items, setItems] = useState<Mention[]>([]);
  const [customCmds, setCustomCmds] = useState<CustomCommandRecord[]>(loadCustomCommands);
  const [addingCustom, setAddingCustom] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPrompt, setNewPrompt] = useState('');
  const [index, setIndex] = useState(0);
  const [closed, setClosed] = useState(false);
  const [status, setStatus] = useState('');
  const panel = useRef<HTMLDivElement>(null);
  const revision = useRef(0);
  const current = useRef(text);
  current.current = text;

  const allCommands = useMemo<SlashCommand[]>(() => {
    const customMapped: SlashCommand[] = customCmds.map((c) => ({
      id: c.id,
      name: c.name,
      desc: c.prompt.slice(0, 48),
      prompt: c.prompt.endsWith(' ') || c.prompt.endsWith(':') ? (c.prompt.endsWith(' ') ? c.prompt : `${c.prompt} `) : `${c.prompt} `,
      Icon: Sparkle,
      custom: true,
    }));
    return [...customMapped, ...BUILTIN_COMMANDS];
  }, [customCmds]);

  const hint =
    text.trim().length < 10 || text.length > 150
      ? ''
      : /^(сравни|что лучше|выбери)/i.test(text)
        ? 'Сравни в таблице и объясни выбор.'
        : /^(найди|поищи|когда выйдет|сколько стоит)/i.test(text)
          ? 'Проверь по свежим источникам и приложи ссылки.'
          : /^(объясни|как работает|почему)/i.test(text)
            ? 'Приведи простой пример.'
            : '';

  const choices = useMemo<ChoiceItem[]>(() => {
    if (query !== undefined && load) {
      return items
        .filter((i) => (i.kind + ' ' + i.label).toLowerCase().includes(query))
        .map((i, idx) => ({
          key: `m-${idx}-${i.label}`,
          kind: i.kind,
          label: i.label,
          get: i.get,
        }));
    }
    if (isSlashMode) {
      return allCommands
        .filter((c) => !slashQuery || c.name.toLowerCase().includes(slashQuery) || c.desc.toLowerCase().includes(slashQuery))
        .map((c) => ({
          key: `c-${c.id}`,
          kind: '/',
          label: `/${c.name}`,
          desc: c.desc,
          Icon: c.Icon,
          customId: c.custom ? c.id : undefined,
          get: () => c.prompt,
        }));
    }
    return [];
  }, [query, load, items, isSlashMode, allCommands, slashQuery]);

  const visible = forceSlashOpen || (!closed && !addingCustom && (query !== undefined || (typedCmd !== undefined && choices.length > 0))) || (isSlashMode && addingCustom);

  useEffect(() => {
    setIndex(0);
    setClosed(false);
    setStatus((v) => (v === 'Добавляю…' ? '' : v));
    revision.current += 1;
  }, [text, forceSlashOpen]);

  useEffect(() => {
    if (!forceSlashOpen) setAddingCustom(false);
  }, [forceSlashOpen]);

  useEffect(() => {
    let valid = true;
    if (query !== undefined && load) {
      setStatus('Загружаю…');
      load().then(
        (list) => {
          if (valid) {
            setItems(list);
            setStatus('');
          }
        },
        () => {
          if (valid) setStatus('Не удалось получить список');
        },
      );
    } else {
      setItems([]);
      setStatus('');
    }
    return () => {
      valid = false;
      revision.current += 1;
    };
  }, [query !== undefined]);

  const closeAll = () => {
    revision.current += 1;
    setClosed(true);
    setAddingCustom(false);
    onCloseSlash?.();
  };

  async function pick(item: ChoiceItem) {
    const stamp = ++revision.current;
    setStatus('Добавляю…');
    try {
      const data = await item.get();
      if (stamp !== revision.current || current.current !== text) return;
      if (query !== undefined) {
        change(text.slice(0, text.lastIndexOf('@')) + data);
      } else if (typedCmd !== undefined) {
        change(data);
      } else {
        // Opened via the "/" button while draft may already contain text
        change(text.trim() ? `${data}${text.trim()}` : data);
      }
      setStatus('');
      onCloseSlash?.();
      input.current?.focus();
    } catch {
      if (stamp === revision.current) setStatus('Не удалось добавить. Выберите другой источник.');
    }
  }

  const handleSaveCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedName = newName.trim().toLowerCase().replace(/^\/+/, '').replace(/[^а-яёa-z0-9_-]+/gi, '').slice(0, 20);
    const cleanedPrompt = newPrompt.trim();
    if (!cleanedName || !cleanedPrompt) return;
    const next: CustomCommandRecord[] = [
      { id: `custom-${Date.now()}`, name: cleanedName, prompt: cleanedPrompt },
      ...customCmds.filter((c) => c.name !== cleanedName),
    ].slice(0, 30);
    setCustomCmds(next);
    saveCustomCommands(next);
    setNewName('');
    setNewPrompt('');
    setAddingCustom(false);
  };

  const handleDeleteCustom = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const next = customCmds.filter((c) => c.id !== id);
    setCustomCmds(next);
    saveCustomCommands(next);
  };

  useEffect(() => {
    const el = input.current;
    if (!el || !visible || addingCustom) return;
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || e.shiftKey) return;
      if (e.key === 'Escape') {
        closeAll();
      } else if (choices.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        const next = (index + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
        setIndex(next);
        panel.current?.querySelectorAll<HTMLButtonElement>('[data-assist-item]')[next]?.scrollIntoView({ block: 'nearest' });
      } else if ((e.key === 'Enter' || e.key === 'Tab') && !e.ctrlKey && !e.metaKey && choices[index]) {
        void pick(choices[index]);
      } else {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    };
    el.addEventListener('keydown', key as EventListener);
    return () => el.removeEventListener('keydown', key as EventListener);
  });

  if (!visible) {
    if (!closed && hint && !text.includes(hint) && query === undefined) {
      return (
        <Box
          component="button"
          type="button"
          onClick={() => {
            change(text.trim() + '\n' + hint);
            input.current?.focus();
          }}
          sx={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 0.5,
            alignSelf: 'flex-start',
            mb: 0.65,
            px: 1.1,
            py: 0.45,
            border: '1px solid var(--bt-hairline)',
            borderRadius: '999px',
            bgcolor: 'var(--bt-overlay-faint)',
            color: 'text.secondary',
            font: 'inherit',
            fontSize: '0.78rem',
            cursor: 'pointer',
            transition: 'color 140ms ease-out, border-color 140ms ease-out, background-color 140ms ease-out',
            '&:hover': { color: 'text.primary', borderColor: 'primary.main', bgcolor: 'var(--bt-glow)' },
          }}
        >
          <Plus size={12} weight="bold" aria-hidden />
          {hint}
        </Box>
      );
    }
    return null;
  }

  return (
    <Box
      ref={panel}
      role="group"
      data-liquid="artifact-pill"
      aria-label={isSlashMode ? 'Быстрые команды' : 'Подсказки ввода'}
      sx={{
        width: '100%',
        mb: 1,
        borderRadius: '16px',
        border: '1px solid var(--bt-line)',
        bgcolor: 'var(--bt-paper)',
        boxShadow: 'var(--bt-shadow)',
        overflow: 'hidden',
      }}
    >
      {isSlashMode && (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            px: 1.25,
            py: 0.65,
            borderBottom: '1px solid var(--bt-hairline)',
            bgcolor: 'var(--bt-overlay-faint)',
          }}
        >
          <Box sx={{ fontSize: '0.75rem', fontWeight: 600, color: 'text.secondary' }}>
            Быстрые команды
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
            <Button
              size="small"
              onClick={() => setAddingCustom((v) => !v)}
              startIcon={addingCustom ? undefined : <Plus size={12} weight="bold" />}
              sx={{ minHeight: 26, px: 0.9, borderRadius: '999px', fontSize: '0.72rem', fontWeight: 600, textTransform: 'none' }}
            >
              {addingCustom ? 'Отмена' : 'Свой шаблон'}
            </Button>
            {forceSlashOpen && (
              <IconButton size="small" aria-label="Закрыть команды" onClick={closeAll} sx={{ width: 26, height: 26 }}>
                <X size={14} />
              </IconButton>
            )}
          </Box>
        </Box>
      )}

      {addingCustom ? (
        <Box component="form" onSubmit={handleSaveCustom} sx={{ p: 1.25, display: 'flex', flexDirection: 'column', gap: 1 }}>
          <TextField
            size="small"
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Короткое имя, например: договор"
            inputProps={{ 'aria-label': 'Имя команды' }}
            sx={{ '& .MuiOutlinedInput-root': { borderRadius: '10px', fontSize: '0.84rem' } }}
          />
          <TextField
            size="small"
            multiline
            minRows={2}
            maxRows={3}
            value={newPrompt}
            onChange={(e) => setNewPrompt(e.target.value)}
            placeholder="Текст шаблона, который подставится в поле ввода"
            inputProps={{ 'aria-label': 'Текст шаблона' }}
            sx={{ '& .MuiOutlinedInput-root': { borderRadius: '10px', fontSize: '0.84rem' } }}
          />
          <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 0.75 }}>
            <Button type="submit" size="small" variant="contained" disabled={!newName.trim() || !newPrompt.trim()} sx={{ borderRadius: '10px', minHeight: 32, textTransform: 'none' }}>
              Сохранить шаблон
            </Button>
          </Box>
        </Box>
      ) : (
        <Box sx={{ maxHeight: 'min(260px, 34dvh)', overflowY: 'auto', p: 0.5 }}>
          {choices.map((item, i) => {
            const ItemIcon = item.Icon;
            const active = i === index;
            return (
              <Box
                key={item.key}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  borderRadius: '10px',
                  bgcolor: active ? 'var(--bt-glow)' : 'transparent',
                  transition: 'background-color 120ms ease-out',
                  '&:hover': { bgcolor: 'var(--bt-glow)' },
                }}
              >
                <Box
                  component="button"
                  type="button"
                  data-assist-item
                  onMouseEnter={() => setIndex(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void pick(item)}
                  sx={{
                    flex: 1,
                    minWidth: 0,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 1.1,
                    px: 1,
                    py: 0.75,
                    border: 0,
                    bgcolor: 'transparent',
                    color: 'text.primary',
                    font: 'inherit',
                    fontSize: '0.84rem',
                    textAlign: 'left',
                    cursor: 'pointer',
                  }}
                >
                  {ItemIcon ? (
                    <Box
                      sx={{
                        width: 26,
                        height: 26,
                        borderRadius: '8px',
                        display: 'grid',
                        placeItems: 'center',
                        flexShrink: 0,
                        bgcolor: item.customId ? 'rgba(245, 158, 11, 0.14)' : 'var(--bt-overlay-faint)',
                        color: item.customId ? '#d97706' : 'primary.main',
                      }}
                      aria-hidden
                    >
                      <ItemIcon size={15} weight="duotone" />
                    </Box>
                  ) : (
                    <Box sx={{ fontSize: '0.72rem', color: 'text.secondary', minWidth: 50, flexShrink: 0 }}>
                      {item.kind}
                    </Box>
                  )}
                  <Box sx={{ minWidth: 0, flex: 1, display: 'flex', alignItems: 'baseline', gap: 1, overflow: 'hidden' }}>
                    <Box component="span" sx={{ fontWeight: 600, flexShrink: 0 }}>
                      {item.label}
                    </Box>
                    {item.desc && (
                      <Box component="span" sx={{ fontSize: '0.76rem', color: 'text.secondary', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.desc}
                      </Box>
                    )}
                  </Box>
                </Box>
                {item.customId && (
                  <IconButton
                    size="small"
                    aria-label={`Удалить шаблон ${item.label}`}
                    onClick={(e) => handleDeleteCustom(item.customId!, e)}
                    sx={{ mr: 0.5, width: 26, height: 26, color: 'text.secondary', '&:hover': { color: 'var(--bt-danger)' } }}
                  >
                    <X size={13} />
                  </IconButton>
                )}
              </Box>
            );
          })}
          {(status || !choices.length) && (
            <Box role="status" sx={{ p: 1.25, fontSize: '0.82rem', color: 'text.secondary' }}>
              {status || 'Ничего не найдено'}
            </Box>
          )}
        </Box>
      )}

      {!addingCustom && choices.length > 0 && (
        <Box
          sx={{
            display: { xs: 'none', sm: 'flex' },
            alignItems: 'center',
            gap: 1.25,
            px: 1.25,
            py: 0.45,
            borderTop: '1px solid var(--bt-hairline)',
            fontSize: '0.6875rem',
            color: 'text.secondary',
          }}
        >
          <span>↑↓ выбор</span>
          <span>Enter / Tab вставить</span>
          <span>Esc закрыть</span>
        </Box>
      )}
    </Box>
  );
}
