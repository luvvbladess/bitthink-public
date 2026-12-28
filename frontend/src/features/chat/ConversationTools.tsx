import { ConversationSearch, type SearchContext } from './ConversationSearch';
import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Drawer, IconButton, List, ListItem, Tab, Tabs, Typography } from '@mui/material';
import { X } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/api/client';
import { activitySummary } from '@/components/ActivityFeed';
import { displayResultRequest } from './ResultVersions';

export type ToolsMode = 'search' | 'tasks' | 'trash';
type Task = { id: string; conversation_id?: string | null; status: string; title?: string; prompt: string; progress: string; error?: string; kind?: string; message_id?: number; next_run_at?: number };
const labels: Record<string, string> = { queued: 'В очереди', running: 'Выполняется', scheduled: 'Запланировано', completed: 'Готово', failed: 'Не удалось завершить', interrupted: 'Прервано', stopped: 'Остановлено', paused: 'На паузе', blocked: 'Нужно проверить лимит', cancelled: 'Отменено', external: 'Выполняется' };
const active = new Set(['queued', 'running', 'external', 'scheduled']);
const recoverable = new Set(['paused', 'interrupted', 'failed', 'blocked']);
const taskOrder = (task: Task) => task.status === 'blocked' ? 0 : active.has(task.status) ? 1 : task.status === 'completed' ? 2 : 3;

export function ConversationTools({ context, mode, initialQuery, onClose, onMode, onSelect, clarification }: { context: SearchContext; mode: ToolsMode | null; initialQuery: string; onClose: () => void; onMode: (mode: ToolsMode) => void; onSelect: (id: string, message?: number) => void; clarification?: { conversationId: string; messageId?: number } }) {
  const client = useQueryClient();
  const [offset, setOffset] = useState(0);
  const [notice, setNotice] = useState('');
  const visibleMode = useRef(mode);
  visibleMode.current = mode;
  useEffect(() => { setOffset(0); setNotice(''); }, [mode]);
  const trash = useQuery<Array<{ id: string; title: string }>>({ queryKey: ['trash', offset], queryFn: () => apiFetch(`/conversations/trash?offset=${offset}`), enabled: mode === 'trash' });
  const tasks = useQuery<Task[]>({ queryKey: ['chat-activity'], queryFn: () => apiFetch('/chat/activity'), enabled: mode === 'tasks', refetchInterval: mode === 'tasks' ? 3000 : false });
  const computer = useQuery<Task[]>({ queryKey: ['computer-tasks'], queryFn: () => apiFetch('/computer/tasks'), enabled: mode === 'tasks', refetchInterval: mode === 'tasks' ? 3000 : false });
  const control = useMutation({ mutationFn: ({ path }: { path: string; origin: ToolsMode }) => apiFetch(path, { method: 'POST' }), onMutate: () => setNotice(''), onSuccess: (_, { origin }) => {
    if (visibleMode.current === origin) setNotice(origin === 'trash' ? 'Беседа восстановлена.' : 'Команда передана. Статус обновится после завершения текущего шага.');
    for (const key of ['trash', 'conversations', 'chat-activity', 'computer-tasks', 'projects']) void client.invalidateQueries({ queryKey: [key] });
  } });
  const open = (id: string, message?: number) => { onSelect(id, message); onClose(); };
  const allTasks = [...(computer.data || []).map(item => ({ ...item, kind: 'computer' })), ...(tasks.data || [])];
  const sorted = allTasks.sort((a, b) => taskOrder(a) - taskOrder(b));
  const questionTask = clarification ? sorted.find(task => task.status === 'completed' && task.conversation_id === clarification.conversationId) : undefined;
  const error = mode === 'trash' ? trash.error : tasks.error || computer.error;
  const busy = mode === 'trash' ? trash.isFetching : tasks.isPending || computer.isPending;
  return <Drawer anchor="right" open={mode !== null} onClose={onClose} PaperProps={{ sx: { width: 480, maxWidth: '100vw', bgcolor: 'var(--bt-bg)' } }}>
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', px: 2.5, pt: 2 }}><Typography component="h2" variant="h6">Мои беседы и задачи</Typography><IconButton onClick={onClose} aria-label="Закрыть беседы и задачи"><X size={20} /></IconButton></Box>
    <Tabs value={mode || 'search'} onChange={(_, value) => { onMode(value); setNotice(''); }} variant="fullWidth" aria-label="Беседы и задачи"><Tab value="search" label="Поиск" /><Tab value="tasks" label="Задачи" /><Tab value="trash" label="Корзина" /></Tabs>
    {mode === 'search' ? <ConversationSearch context={context} initial={initialQuery} open={open}/> :
    <Box sx={{ p: 2.5, overflowY: 'auto', minHeight: 0 }}>
      {mode === 'trash' && <Typography sx={{ color: 'text.secondary', fontSize: 14 }}>Беседы можно восстановить в течение 30 дней. Затем они удаляются окончательно.</Typography>}
      {error && <Alert severity="error" sx={{ mt: 2 }}>Не удалось загрузить данные. <Button onClick={() => void (mode === 'trash' ? trash.refetch() : Promise.all([tasks.refetch(), computer.refetch()]))}>Повторить</Button></Alert>}
      {control.error && control.variables?.origin === mode && <Alert severity="error" sx={{ mt: 2 }}>{control.error.message}</Alert>}
      {notice && <Alert severity="success" sx={{ mt: 2 }} onClose={() => setNotice('')}>{notice}</Alert>}
      {busy && <Typography role="status" sx={{ mt: 2, color: 'text.secondary' }}>Загружаем…</Typography>}
      {mode === 'trash' && <List>{(trash.data || []).map(item => <ListItem key={item.id} disableGutters sx={{ gap: 1 }}><Typography sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{item.title}</Typography><Button disabled={control.isPending} onClick={() => control.mutate({ path: `/conversations/${item.id}/restore`, origin: 'trash' })}>Восстановить</Button></ListItem>)}</List>}
      {mode === 'tasks' && <List disablePadding sx={{ display: 'grid', gap: 1.25 }}>{sorted.map(task => {
        const running = active.has(task.status);
        const retry = task.kind === 'computer' && recoverable.has(task.status);
        const ready = task.status === 'completed';
        const conversation = task.conversation_id;
        const needsReply = task === questionTask;
        const detail = running && task.progress ? activitySummary(task.progress)?.title : task.status === 'scheduled' && task.next_run_at
          ? new Date(task.next_run_at * 1000).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : task.error;
        return <ListItem key={`${task.kind}:${task.id}`} disableGutters sx={{ display: 'block', p: 1.5, border: '1px solid var(--bt-hairline)', borderRadius: '14px', bgcolor: 'var(--bt-panel)' }}>
          <Typography sx={{ fontSize: 12, fontWeight: 600, color: needsReply ? 'primary.light' : ready ? 'var(--bt-success)' : 'text.secondary', mb: .5 }}>{needsReply ? 'Нужно уточнение' : labels[task.status] || 'Статус обновляется'}</Typography>
          <Typography sx={{ fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere' }}>{displayResultRequest(task.title || task.prompt) || 'Ответ в беседе'}</Typography>
          {detail && <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: .5, overflowWrap: 'anywhere' }}>{detail}</Typography>}
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: .5, mt: .75 }}>
            {retry && <Button disabled={control.isPending} onClick={() => control.mutate({ path: `/computer/tasks/${task.id}/resume`, origin: 'tasks' })} sx={{ minHeight: 44 }}>{task.status === 'failed' ? 'Повторить' : 'Продолжить'}</Button>}
            {conversation && <Button color={retry ? 'inherit' : 'primary'} onClick={() => open(conversation, needsReply ? clarification?.messageId : task.message_id)} sx={{ minHeight: 44 }}>{needsReply ? 'Ответить на вопрос' : ready ? 'Открыть результат' : 'Открыть беседу'}</Button>}
            {running && <Button color="inherit" disabled={control.isPending} onClick={() => control.mutate({ path: task.kind === 'computer' ? `/computer/tasks/${task.id}/pause` : `/chat/activity/${task.id}/stop`, origin: 'tasks' })} sx={{ minHeight: 44, color: 'text.secondary' }}>{task.kind === 'computer' ? 'Приостановить' : 'Остановить'}</Button>}
          </Box>
        </ListItem>;
      })}</List>}
      {!busy && !error && ((mode === 'trash' && !trash.data?.length) || (mode === 'tasks' && !allTasks.length)) && <Typography role="status" sx={{ mt: 2, color: 'text.secondary' }}>{mode === 'trash' ? 'Корзина пуста.' : 'Здесь появятся ваши задачи.'}</Typography>}
      {mode === 'trash' && <Box sx={{ display: 'flex', gap: 1, mt: 2 }}>{offset > 0 && <Button onClick={() => setOffset(Math.max(0, offset - 50))}>Назад</Button>}{trash.data?.length === 50 && <Button onClick={() => setOffset(offset + 50)}>Далее</Button>}</Box>}
    </Box>}
  </Drawer>;
}
