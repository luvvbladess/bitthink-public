import { useId, useState } from 'react';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Menu, MenuItem, Tooltip } from '@mui/material';
import { Brain, Globe, Chats, DotsThree, Lightbulb, Table, TextAlignLeft, ListNumbers } from '@phosphor-icons/react';
import type { SearchItem } from './clarify';

export const USAGE_QUERY = '__answer_usage__';
type ModelUsage = { model: string; calls: number; input: number; output: number; cached: number; cache_write: number; units: number; retained: number; unknown_tokens: number; unknown_units: number };

export function answerUsage(search?: SearchItem[]): ModelUsage[] | null {
  const item = search?.find(row => row.query === USAGE_QUERY);
  if (!item || item.summary.length > 20000) return null;
  try {
    const data = JSON.parse(item.summary);
    if (data?.version !== 1 || !Array.isArray(data.models) || !data.models.length || data.models.length > 32) return null;
    const keys = ['calls', 'input', 'output', 'cached', 'cache_write', 'units', 'retained', 'unknown_tokens', 'unknown_units'] as const;
    if (!data.models.every((row: ModelUsage) => row && typeof row.model === 'string' && row.model.length <= 128
      && keys.every(key => Number.isSafeInteger(row[key]) && row[key] >= 0)
      && row.calls > 0 && row.cached + row.cache_write <= row.input && row.retained <= row.units && row.unknown_tokens <= row.calls && row.unknown_units <= row.calls)) return null;
    if (!keys.every(key => Number.isSafeInteger(data.models.reduce((sum: number, row: ModelUsage) => sum + row[key], 0)))) return null;
    return data.models;
  } catch { return null; }
}

const number = (value: number) => value.toLocaleString('ru-RU');

const followups = [
  [Brain, 'Разобрать глубже', 'Разбери предыдущий ответ глубже. Проверь допущения, приведи конкретный пример и объясни, что может изменить вывод.'],
  [Globe, 'Проверить в интернете', 'Проверь в интернете ключевые утверждения предыдущего ответа. Приведи ссылки на первоисточники, исправь ошибки и укажи, что подтвердить не удалось.'],
  [TextAlignLeft, 'Сократить', 'Сократи предыдущий ответ до главного, не теряя важных чисел, условий и оговорок.'],
  [Lightbulb, 'Объяснить проще', 'Объясни предыдущий ответ простыми словами на одном конкретном примере.'],
  [ListNumbers, 'Разбить на шаги', 'Разложи предыдущий ответ по шагам и укажи, как проверить результат.'],
  [Table, 'Показать таблицей', 'Представь предыдущий ответ в виде таблицы прямо в чате, не теряя единиц измерения и ссылок.'],
] as const;

export function AnswerUsage({ search, onDownload, onRegenerate, onDraft, onBranch }: {
  onBranch?: () => void;
  onDraft?: (text: string) => void;
  search?: SearchItem[]; onDownload?: () => void; onRegenerate?: () => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const id = useId();
  const rows = answerUsage(search);
  if (!rows && !onDownload && !onRegenerate && !onDraft && !onBranch) return null;
  return <>
    <Tooltip title="Ещё">
      <IconButton size="small" aria-label="Меню ответа" aria-haspopup="menu" aria-expanded={anchor ? true : undefined} aria-controls={anchor ? `${id}-menu` : undefined} onClick={event => setAnchor(event.currentTarget)} sx={{ color: 'text.muted', p: { xs: 1.1, md: .5 } }}>
        <DotsThree size={16} />
      </IconButton>
    </Tooltip>
    <Menu id={`${id}-menu`} anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}>
      {onBranch && <MenuItem sx={{ gap: 1.25, minHeight: 44 }} onClick={() => { setAnchor(null); onBranch(); }}>
        <Chats size={18} aria-hidden />Новый чат с цитатой
      </MenuItem>}
      {onDraft && followups.map(([Icon, label, prompt]) => (
        <MenuItem key={label} sx={{ gap: 1.25, minHeight: 44 }} onClick={() => {
          setAnchor(null);
          onDraft(prompt);
        }}>
          <Icon size={18} aria-hidden />{label}
        </MenuItem>
      ))}
      {onDownload && <MenuItem onClick={() => { setAnchor(null); onDownload(); }}>Скачать файл</MenuItem>}
      {onRegenerate && <MenuItem onClick={() => { setAnchor(null); onRegenerate(); }}>Повторить ответ</MenuItem>}
      {rows && <MenuItem onClick={() => { setAnchor(null); setOpen(true); }}>О работе моделей</MenuItem>}
    </Menu>
    <Dialog open={open} onClose={() => setOpen(false)} aria-labelledby={`${id}-title`} fullWidth maxWidth="sm">
      <DialogTitle id={`${id}-title`}>О работе моделей</DialogTitle>
      <DialogContent sx={{ color: 'text.secondary', fontSize: 14, overflowWrap: 'anywhere' }}>
    <Box sx={{ pt: .5, maxWidth: '65ch', lineHeight: 1.6 }}>
      <Box component="p" sx={{ m: 0, mb: 1 }}>Модели, которые работали над текстом ответа.</Box>
      {rows?.map((row, index) => <Box key={`${row.model}-${index}`} sx={{ mb: 1 }}>
        <Box sx={{ color: 'text.primary', fontWeight: 500 }}>{row.model === 'other' ? 'Другие модели' : row.model}</Box>
        <Box>Вызовов: {number(row.calls)}</Box>
        {row.unknown_tokens < row.calls && <>
          <Box>{row.unknown_tokens ? 'Подтверждено: ' : ''}Вход: {number(row.input)} · Ответ: {number(row.output)} токенов</Box>
          <Box>Из входных в кеше: {number(row.cached)} · Записано в кеш: {number(row.cache_write)}</Box>
        </>}
        {row.unknown_tokens > 0 && <Box>Для части вызовов провайдер не сообщил количество токенов.</Box>}
      </Box>)}
    </Box>
      </DialogContent>
      <DialogActions><Button onClick={() => setOpen(false)}>Закрыть</Button></DialogActions>
    </Dialog>
  </>;
}
