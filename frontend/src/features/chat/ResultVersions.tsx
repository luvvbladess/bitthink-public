import { useRef, useState } from 'react';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { API_BASE, apiFetch } from '@/api/client';

export type ResultTarget = { conversationId: string; messageId: number; name: string };
export type ResultVersion = { message_id: number; name: string; version: number; uploaded_at: string; size: number; download_url: string; image_url?: string | null };

export function displayResultRequest(text: string): string {
  const marker = /^Правка результата #\d+: ("[^\n]{1,512}")\n\n/.exec(text);
  if (!marker) return text;
  try {
    const name: unknown = JSON.parse(marker[1]);
    if (typeof name !== 'string') return text;
    const instruction = text.slice(marker[0].length).split('\n\nИспользуй точное вложение ')[0];
    return `Правка файла «${name}»\n\n${instruction}`;
  } catch { return text; }
}

export function resultVersionsPath(target: ResultTarget) {
  return '/conversations/' + encodeURIComponent(target.conversationId) + '/files/result-versions?' +
    new URLSearchParams({ name: target.name, message_id: String(target.messageId) });
}

export function ResultVersions({ target, edit, canEditFile, onClose, onRevise }: {
  target: ResultTarget; edit?: boolean; canEditFile: boolean; onClose: () => void;
  onRevise: (version: ResultVersion, instruction: string, files: Map<number, File>, onStarted: () => void) => Promise<boolean>;
}) {
  const { data, isPending, isError, refetch } = useQuery<ResultVersion[]>({
    queryKey: ['result-versions', target.conversationId, target.messageId, target.name],
    queryFn: () => apiFetch(resultVersionsPath(target)), staleTime: 0,
  });
  const files = useRef(new Map<number, File>());
  const [selected, setSelected] = useState(target.messageId);
  const [editing, setEditing] = useState(edit ?? false);
  const [instruction, setInstruction] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const active = data?.find(version => version.message_id === selected);
  const supported = Boolean(active && (active.image_url || canEditFile));
  const send = async () => {
    if (!active || !supported || !instruction.trim() || sending) return;
    setSending(true);
    setError('');
    try {
      if (await onRevise(active, instruction.trim(), files.current, onClose)) onClose();
      else setError('Не удалось запустить правку. Правка осталась в окне. Повторите отправку.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось подготовить исходный файл.');
    } finally { setSending(false); }
  };

  return <Dialog open onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="result-versions-title">
    <DialogTitle id="result-versions-title">{editing ? 'Попросить правку' : 'Версии результата'}</DialogTitle>
    <DialogContent>
      <Box sx={{ mb: 1.5, color: 'text.secondary', overflowWrap: 'anywhere' }}>{target.name}</Box>
      {isPending && <Box role="status">Загружаем версии…</Box>}
      {isError && <Alert severity="error" action={<Button onClick={() => void refetch()}>Повторить</Button>}>Не удалось загрузить версии.</Alert>}
      {data?.length === 0 && <Alert severity="info">Доступных версий пока нет.</Alert>}
      {data?.map(version => <Box key={version.message_id} sx={{ display: 'flex', gap: .5, alignItems: 'center', flexWrap: 'wrap', mb: .5 }}>
        <Button disabled={sending} aria-pressed={selected === version.message_id} variant={selected === version.message_id ? 'outlined' : 'text'} onClick={() => setSelected(version.message_id)}>
          Версия {version.version}{version === data[0] ? ' · последняя' : ''}
        </Button>
        <Button component="a" aria-label={`Скачать версию ${version.version}`} href={API_BASE + version.download_url} download={version.name}>Скачать</Button>
      </Box>)}
      {editing && active && supported && <>
        <Box sx={{ my: 1.5, color: 'text.secondary', fontSize: 13 }}>
          {active.image_url ? 'Правку выполнит генератор изображений.' : 'Правку выполнит Оркестратор.'} Исходная версия останется доступной.
        </Box>
        <TextField fullWidth multiline minRows={3} label="Что изменить?" value={instruction} disabled={sending}
          inputProps={{ maxLength: 6000 }} onChange={event => setInstruction(event.target.value)} />
      </>}
      {editing && active && !supported && <Alert severity="info">Правка файла через Оркестратор доступна с тарифа Pro.</Alert>}
      {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
    </DialogContent>
    <DialogActions>
      <Button onClick={onClose}>Закрыть</Button>
      {editing ? <Button variant="contained" disabled={!supported || sending || !instruction.trim()} onClick={() => void send()}>{sending ? 'Отправляю…' : 'Отправить правку'}</Button>
        : <Button onClick={() => setEditing(true)} disabled={!supported}>Попросить правку</Button>}
    </DialogActions>
  </Dialog>;
}
