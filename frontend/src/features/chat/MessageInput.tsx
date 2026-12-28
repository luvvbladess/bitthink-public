import { useEffect, useRef, useState } from 'react';
import { Box, Button, CircularProgress, Drawer, IconButton, TextField, Tooltip, keyframes } from '@mui/material';
import { File as FileIcon, FileVideo, FileAudio, FilePdf, FileArchive, FileCode, ArrowUp, Lightning, Plus, Microphone, Stop, X } from '@phosphor-icons/react';
import { useComposerDraft } from './useComposerDraft';
import { useVoiceInput } from './useVoiceInput';
import { SearchModeSelector, useIsComputer, useSelectedModel, useModePreferencesBusy, useModePreferenceError, useModelsQuery, useSelectModel } from '@/components/ModelSelector';
import { composerIconBtnSx, composerShellSx } from '@/theme/effects';
import { DOCGEN_LABEL } from '@/constants/modes';
import { suggestedDraftMode } from './draftModeSuggestion';
import { useVisualViewportHeight } from './useVisualViewportHeight';
import { useLiquidGlassLens } from '@/theme/LiquidGlassFilters';

import { PromptAssist, type Mention } from './PromptAssist';
interface Props {
  loadMentions?:()=>Promise<Mention[]>;
  starterPrompt?: string | null; onStarterApplied?: () => void;
  onDraftPresenceChange?: (hasDraft: boolean) => void;
  addFilesRef?: React.MutableRefObject<((files: FileList | File[]) => void) | null>;
  onSend: (text: string, files?: File[], mode?: 'chat' | 'image') => Promise<boolean | void> | boolean | void;
  disabled?: boolean;
  isGenerating?: boolean;
  onStop?: () => void;
  editSourceUrl?: string | null;
  onClearEditSource?: () => void;
  imageModeRequest?: number;
  sendFailure?: string;
  conversationId?: string | null;
  selectionQuote?: { text: string } | null;
  onClearSelectionQuote?: () => void;
}

const isSecureContext = typeof window !== 'undefined' && window.isSecureContext;
const hasRecorderApi =
  typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
const voiceSupported = isSecureContext && hasRecorderApi;

const previewEnter = keyframes`
  from { opacity: 0; transform: scale(0.96); }
  to { opacity: 1; transform: scale(1); }
`;

const panelReveal = keyframes`
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: translateY(0); }
`;

function formatPendingSize(bytes: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

function pendingIconForFile(name: string) {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  if (ext === 'pdf') return FilePdf;
  if (['mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi'].includes(ext)) return FileVideo;
  if (['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus'].includes(ext)) return FileAudio;
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return FileArchive;
  if (['py', 'js', 'ts', 'tsx', 'jsx', 'html', 'css', 'json', 'sql', 'sh'].includes(ext)) return FileCode;
  return FileIcon;
}

function PendingPreview({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [previewUrl, setPreviewUrl] = useState('');
  const isImage = file.type.startsWith('image/');
  const KindIcon = pendingIconForFile(file.name);
  useEffect(() => {
    if (!isImage) return;
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file, isImage]);
  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 0.75,
        minWidth: 0,
        maxWidth: 230,
        flexShrink: 0,
        px: 0.85,
        py: 0.65,
        border: '1px solid',
        borderColor: 'var(--bt-glow-strong)',
        borderRadius: '12px',
        bgcolor: 'var(--bt-glow)',
        animation: `${previewEnter} 160ms cubic-bezier(0.23, 1, 0.32, 1) both`,
        '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
      }}
    >
      <Box
        sx={{
          width: 34,
          height: 34,
          borderRadius: '8px',
          overflow: 'hidden',
          flexShrink: 0,
          display: 'grid',
          placeItems: 'center',
          bgcolor: 'var(--bt-glow)',
          color: 'primary.light',
        }}
      >
        {previewUrl ? (
          <Box component="img" src={previewUrl} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        ) : (
          <KindIcon size={17} weight="duotone" />
        )}
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Box sx={{ fontSize: '0.75rem', fontWeight: 500, color: 'text.primary', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: 1.3 }}>
          {file.name}
        </Box>
        <Box sx={{ fontSize: '0.6875rem', color: 'text.muted', lineHeight: 1.25 }}>
          {formatPendingSize(file.size)}
        </Box>
      </Box>
      <IconButton
        size="small"
        onClick={onRemove}
        aria-label={`Убрать ${file.name}`}
        sx={{
          ml: 'auto',
          minWidth: { xs: 44, sm: 28 },
          minHeight: { xs: 44, sm: 28 },
          color: 'text.secondary',
          '&:hover': { color: 'text.primary' },
        }}
      >
        <X size={13} />
      </IconButton>
    </Box>
  );
}

export function MessageInput({
  starterPrompt, onStarterApplied,
  onDraftPresenceChange,
  addFilesRef,
  loadMentions,
  onSend,
  disabled,
  isGenerating,
  onStop,
  editSourceUrl,
  onClearEditSource,
  imageModeRequest = 0,
  sendFailure,
  conversationId,
  selectionQuote,
  onClearSelectionQuote,
}: Props) {
  const [dragOver, setDragOver] = useState(false);
  const dragDepthRef = useRef(0);
  const [imageMode, setImageMode] = useState(false);
  const viewportHeight = useVisualViewportHeight();
  const [submitting, setSubmitting] = useState(false);
  const preferencesBusy = useModePreferencesBusy();
  const { data: confirmedSettings } = useModelsQuery();
  const preferenceError = useModePreferenceError();
  const { text, setText, pendingFiles, setPendingFiles, submission, restoring, storageWarning } = useComposerDraft(conversationId);
  const hasDraft = Boolean(text.trim() || pendingFiles.length);
  useEffect(() => onDraftPresenceChange?.(hasDraft), [hasDraft, onDraftPresenceChange]);
  useEffect(() => { if (starterPrompt && !restoring) { setText(previous => previous.trim() ? `${previous}\n\n${starterPrompt}` : starterPrompt); onStarterApplied?.(); inputRef.current?.focus(); } }, [starterPrompt, restoring]);
  const { voiceState, handleMicClick } = useVoiceInput(conversationId, transcribed => {
    setText(previous => previous.trim() ? `${previous.trim()} ${transcribed}` : transcribed);
  }, !disabled);
  const sendingRef = useRef(false);
  const selectMode = useSelectModel();
  const isComputer = useIsComputer();
  const selectedModel = useSelectedModel();
  const isDocgen = selectedModel === 'docgen';
  const inputRef = useRef<HTMLInputElement>(null);
  const composerFormRef = useRef<HTMLFormElement>(null);
  const { filterNode: composerFilterNode, lensStyle: composerLensStyle, pointerProps: composerPointerProps } = useLiquidGlassLens(composerFormRef, {
    radius: 26,
    bezel: 20,
    scale: 38,
    blur: 2.2,
  });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [attachmentMenu, setAttachmentMenu] = useState(false);
  const [slashMenuOpen, setSlashMenuOpen] = useState(false);

  const addFiles = (files: File[] | FileList | null) => {
    if (!files) return;
    setPendingFiles((current) => {
      const next = [...current];
      for (const file of Array.from(files)) {
        const key = `${file.name}:${file.size}:${file.lastModified}`;
        if (!next.some((item) => `${item.name}:${item.size}:${item.lastModified}` === key)) next.push(file);
      }
      return next;
    });
  };
  useEffect(() => {
    if (!addFilesRef) return;
    addFilesRef.current = (files) => addFiles(files);
    return () => { addFilesRef.current = null; };
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmedSettings || (imageMode && (pendingFiles.some(file => !file.type.startsWith('image/')) || pendingFiles.length > 8)) || preferencesBusy || restoring || disabled || sendingRef.current || ['starting', 'recording', 'transcribing'].includes(voiceState) || (!text.trim() && !pendingFiles.length) || (imageMode && !text.trim())) return;
    sendingRef.current = true;
    setSubmitting(true);
    const acceptDraft = submission();
    try {
      const question = text.trim();
      const message = selectionQuote ? `Уточни по выделенному фрагменту предыдущего ответа:\n\n${selectionQuote.text.split('\n').map(line => `> ${line}`).join('\n')}\n\n${question}` : question;
      const result = await onSend(message, pendingFiles, imageMode && !selectionQuote ? 'image' : 'chat');
      if (result !== false) {
        acceptDraft();
        if (selectionQuote) onClearSelectionQuote?.();
        setSlashMenuOpen(false);
        // «Править эту картинку» – одноразовый режим: иначе следующее фото
        // с текстом в любом режиме уйдёт в редактор картинок, а не в чат.
        setImageMode(false);
        inputRef.current?.focus();
      }
    } finally {
      sendingRef.current = false;
      setSubmitting(false);
    }
  };

  const voiceLabel = !voiceSupported
    ? isSecureContext
      ? 'Голосовой ввод не поддерживается этим браузером'
      : 'Голосовой ввод доступен только по HTTPS'
    : voiceState === 'starting'
      ? 'Разрешите доступ к микрофону'
    : voiceState === 'recording'
      ? 'Остановить запись'
      : voiceState === 'transcribing'
        ? 'Распознаём речь...'
        : voiceState === 'error'
          ? 'Не удалось распознать речь'
          : 'Голосовой ввод';

  useEffect(() => {
    if (imageModeRequest > 0 && !isDocgen) setImageMode(true);
  }, [imageModeRequest, isDocgen]);

  // Сменили режим – правка картинки не должна тянуться за человеком в другой режим.
  useEffect(() => {
    setImageMode(false);
    onClearEditSource?.();
  }, [selectedModel, conversationId]);

  const pendingImages = pendingFiles.filter((file) => file.type.startsWith('image/'));
  const editingImage = imageMode && (pendingImages.length > 0 || Boolean(editSourceUrl));
  useEffect(() => {
    if (selectionQuote) { setImageMode(false); inputRef.current?.focus(); }
  }, [selectionQuote]);

  const imageInputError = imageMode && pendingFiles.some(file => !file.type.startsWith('image/'))
    ? 'Для правки картинки подходят только изображения. Уберите остальные файлы или вернитесь к чату.'
    : imageMode && pendingImages.length > 8 ? 'Для правки можно добавить до 8 изображений. Уберите лишние.' : '';
  const draftHint = selectedModel === 'auto' && !imageMode && !selectionQuote && !disabled && !submitting && !sendFailure
    ? suggestedDraftMode(text, pendingFiles, confirmedSettings?.computerAvailable)
    : null;
  const canSend = (text.trim() || pendingFiles.length > 0) && !!confirmedSettings && !imageInputError && !preferencesBusy && !restoring && !disabled && !submitting && !['starting', 'recording', 'transcribing'].includes(voiceState) && !(imageMode && !text.trim());

  return (
    <Box sx={{ width: '100%', '&:focus-within .bt-key-hint': { opacity: 1 } }}>
    {composerFilterNode}
    <Box
      component="form"
      ref={composerFormRef}
      data-liquid="pill"
      className="bt-liquid-composer"
      style={composerLensStyle}
      {...composerPointerProps}
      onSubmit={handleSubmit}
      onDragEnter={(e) => {
        e.preventDefault();
        if (!disabled) {
          dragDepthRef.current += 1;
          setDragOver(true);
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled && !dragOver) setDragOver(true);
      }}
      onDragLeave={() => {
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepthRef.current = 0;
        setDragOver(false);
        if (!disabled && e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
      }}
      sx={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        boxSizing: 'border-box',
        overflowY: 'auto',
        maxHeight: `${Math.max(140, viewportHeight - 80)}px`,
        minHeight: 0,
        flexShrink: 0,
        px: { xs: 1.35, sm: 1.5 },
        containerType: 'inline-size',
        pt: { xs: 1.2, sm: 1.25 },
        pb: { xs: 0.85, sm: 1 },
        ...composerShellSx,
        ...(dragOver && {
          animation: 'none',
          borderColor: 'primary.light',
        }),
        ...(imageMode && !isComputer && {
          borderColor: 'var(--bt-line)',
        }),
        ...((isComputer || isDocgen) && {
          animation: 'none',
          borderColor: 'primary.main',
          boxShadow: 'var(--bt-composer-shadow-focus)',
          '@media (prefers-reduced-motion: no-preference)': {
            animation: 'none',
          },
        }),
      }}
    >
      {dragOver && (
        <Box
          sx={{
            position: 'absolute',
            inset: 6,
            zIndex: 5,
            display: 'grid',
            placeItems: 'center',
            borderRadius: '18px',
            border: '1.5px dashed',
            borderColor: 'primary.main',
            bgcolor: 'color-mix(in srgb, var(--bt-panel) 92%, transparent)',
            backdropFilter: 'blur(6px)',
            color: 'primary.light',
            fontSize: '0.875rem',
            fontWeight: 600,
            textAlign: 'center',
            pointerEvents: 'none',
          }}
        >
          Отпустите файлы, чтобы прикрепить
        </Box>
      )}
      {imageMode && <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 1 }}><Box sx={{ fontSize: 12, color: 'text.secondary' }}>Правка изображения</Box><Button size="small" color="inherit" onClick={() => { setImageMode(false); onClearEditSource?.(); }}>Вернуться к чату</Button></Box>}
      {imageInputError && <Box role="alert" sx={{ fontSize: 12, color: 'text.secondary', mb: 1 }}>{imageInputError}</Box>}
      {draftHint && (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 0.75,
            flexWrap: 'wrap',
            mb: 0.5,
            fontSize: 12,
            color: 'text.secondary',
            animation: `${panelReveal} 160ms cubic-bezier(0.23, 1, 0.32, 1) both`,
            '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
          }}
        >
          <Button type="button" size="small" disabled={preferencesBusy} onClick={() => selectMode.mutate(draftHint.id)}
            sx={{ minHeight: { xs: 40, sm: 30 }, px: 1.25, borderRadius: '999px', bgcolor: 'var(--bt-glow)',
              border: '1px solid var(--bt-line)', textTransform: 'none' }}>
            Выбрать «{draftHint.label}»
          </Button>
          <span>{draftHint.reason}</span>
        </Box>
      )}
      {sendFailure && <Box role="alert" sx={{ fontSize: 13, color: 'error.main', overflowWrap: 'anywhere' }}>
        {sendFailure} Черновик сохранён.
        <Button type="submit" size="small" disabled={!canSend} sx={{ ml: .5 }}>Повторить отправку</Button>
      </Box>}
      {storageWarning && <Box role="status" sx={{ fontSize: 12, color: 'text.secondary', mb: 1 }}>{storageWarning}</Box>}
      {preferenceError && <Box role="alert" sx={{ fontSize: 12, color: 'text.secondary', mb: 1 }}>{preferenceError}</Box>}
      {preferencesBusy && <Box role="status" sx={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clipPath: 'inset(50%)' }}>Сохраняем настройки режима…</Box>}
      {restoring && <Box role="status" sx={{ fontSize: 12, color: 'text.secondary', mb: 1 }}>Восстанавливаем черновик…</Box>}
      <input
        type="file"
        ref={fileInputRef}
        aria-label="Файлы для сообщения"
        multiple
        accept={imageMode ? 'image/*' : undefined}
        style={{ display: 'none' }}
        onChange={(e) => {
          addFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input hidden type="file" accept="image/*" capture="environment" ref={cameraInputRef} aria-label="Снять фото документа" onChange={event => { addFiles(event.target.files); event.target.value = ''; }} />
      <input hidden type="file" accept="image/*" multiple ref={photoInputRef} aria-label="Выбрать фотографии" onChange={event => { addFiles(event.target.files); event.target.value = ''; }} />
      <Drawer anchor="bottom" open={attachmentMenu} onClose={() => setAttachmentMenu(false)} PaperProps={{ sx: { p: 1.5, pb: 'max(12px, env(safe-area-inset-bottom))', borderRadius: '16px 16px 0 0' } }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}><Box sx={{ fontWeight: 600 }}>Добавить к вопросу</Box><IconButton aria-label="Закрыть выбор вложения" onClick={() => setAttachmentMenu(false)} sx={{ width: 44, height: 44 }}><X size={20} /></IconButton></Box>
        {[
          ['Снять фото', cameraInputRef], ['Выбрать фото', photoInputRef], ['Прикрепить файл', fileInputRef],
        ].map(([label, ref]) => <Button key={String(label)} onClick={() => { (ref as typeof fileInputRef).current?.click(); setAttachmentMenu(false); }} sx={{ justifyContent: 'flex-start', minHeight: 48, color: 'text.primary' }}>{String(label)}</Button>)}
      </Drawer>
      {imageMode && editSourceUrl && pendingImages.length === 0 && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, pb: 1 }}>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 0.75,
              minWidth: 0,
              px: 0.85,
              py: 0.55,
              border: '1px solid',
              borderColor: 'var(--bt-glow-strong)',
              borderRadius: '12px',
              bgcolor: 'var(--bt-glow)',
            }}
          >
            <Box
              component="img"
              src={editSourceUrl}
              alt=""
              sx={{ width: 34, height: 34, borderRadius: '8px', objectFit: 'cover', flexShrink: 0 }}
            />
            <Box sx={{ fontSize: '0.75rem', color: 'text.primary', whiteSpace: 'nowrap' }}>Правка этой картинки</Box>
            <IconButton
              size="small"
              onClick={() => { setImageMode(false); onClearEditSource?.(); }}
              aria-label="Создать новое изображение"
              sx={{ ml: 'auto', minWidth: 44, minHeight: 44, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}
            >
              <X size={13} />
            </IconButton>
          </Box>
        </Box>
      )}
      {pendingFiles.length > 0 && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, overflowX: 'auto', pb: 1, scrollbarWidth: 'thin' }}>
          {pendingFiles.map((file, index) => (
            <PendingPreview
              key={`${file.name}-${file.size}-${file.lastModified}`}
              file={file}
              onRemove={() => setPendingFiles((items) => items.filter((_, itemIndex) => itemIndex !== index))}
            />
          ))}
          {pendingFiles.length >= 2 && (
            <Button
              size="small"
              onClick={() => setPendingFiles([])}
              sx={{
                flexShrink: 0,
                minHeight: { xs: 40, sm: 32 },
                px: 1.1,
                borderRadius: '10px',
                fontSize: '0.75rem',
                color: 'text.secondary',
                whiteSpace: 'nowrap',
                '&:hover': { color: 'text.primary', bgcolor: 'var(--bt-overlay)' },
              }}
            >
              Очистить все ({pendingFiles.length})
            </Button>
          )}
        </Box>
      )}
      {selectionQuote && <Box component="section" aria-label="Выбранный фрагмент" sx={{
        mb: 1.25, p: 1.25, borderRadius: '10px', bgcolor: 'var(--bt-overlay-faint)', minWidth: 0,
        animation: `${panelReveal} 160ms cubic-bezier(0.23, 1, 0.32, 1) both`,
        '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
      }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, fontSize: 12, color: 'text.secondary' }}>
          Уточнение по фрагменту
          <IconButton size="small" type="button" aria-label="Убрать цитату" disabled={submitting} onClick={onClearSelectionQuote} sx={{ width: 44, height: 44 }}><X size={15} /></IconButton>
        </Box>
        <Box component="blockquote" sx={{ m: 0, mt: .5, maxHeight: 72, overflowY: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 13, lineHeight: 1.5 }}>{selectionQuote.text}</Box>
      </Box>}
      {!disabled && (
        <PromptAssist
          key={conversationId}
          text={text}
          input={inputRef}
          change={setText}
          forceSlashOpen={slashMenuOpen}
          onCloseSlash={() => setSlashMenuOpen(false)}
          load={
            loadMentions
              ? async () => [
                  { kind: 'Файл', label: 'Выбрать на устройстве…', get: () => { fileInputRef.current?.click(); return ''; } },
                  ...pendingFiles.map((file) => ({ kind: 'Файл', label: file.name, get: () => 'Вложение «' + file.name + '». ' })),
                  ...(await loadMentions()),
                ]
              : undefined
          }
        />
      )}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: { xs: 0.5, sm: 0.65 }, minWidth: 0, flexShrink: 0 }}>
        <TextField
          inputRef={inputRef as any}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={
            selectionQuote
              ? 'Что уточнить об этом фрагменте?'
              : editingImage
              ? 'Что изменить на этой картинке?'
              : pendingFiles.length
                ? isDocgen
                  ? 'Какой документ собрать по этим файлам?'
                  : 'Спросите о прикреплённых файлах...'
                : isDocgen
                  ? 'Прикрепите шаблоны и данные, затем опишите документ...'
                  : isComputer
                    ? 'Какой результат нужен? Можно прикрепить файлы…'
                    : 'Спросите что угодно...'
          }
          fullWidth
          multiline
          minRows={1}
          maxRows={viewportHeight < 480 ? 3 : 8}
          variant="standard"
          margin="none"
          hiddenLabel
          disabled={restoring || disabled || submitting}
          sx={{
            m: 0,
            minWidth: 0,
            px: { xs: 0.25, sm: 0.5 },
            pt: { xs: 0, sm: 0.15 },
            pb: { xs: 0.25, sm: 0.35 },
          }}
          inputProps={{ 'aria-label': 'Сообщение' }}
          InputProps={{
            disableUnderline: true,
            sx: {
              mt: 0,
              px: 0,
              py: 0,
              color: 'text.primary',
              fontSize: '1rem',
              '&:before, &:after': { display: 'none' },
              '& textarea': {
                resize: 'none',
                overflow: 'auto',
                lineHeight: 1.5,
                padding: 0,
                minHeight: '1.5em',
              },
              '& textarea::placeholder': {
                color: 'text.secondary',
                opacity: 1,
              },
            },
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              if (slashMenuOpen) {
                e.preventDefault();
                setSlashMenuOpen(false);
                return;
              }
              if (selectionQuote) {
                e.preventDefault();
                onClearSelectionQuote?.();
                return;
              }
              if (imageMode) {
                e.preventDefault();
                setImageMode(false);
                onClearEditSource?.();
                return;
              }
            }
            // Screen keyboards need Enter for paragraphs. Ctrl/Cmd+Enter remains
            // available on tablets and touch laptops with a physical keyboard.
            if (window.matchMedia('(pointer: coarse)').matches && !e.ctrlKey && !e.metaKey) return;
            if (e.key === 'Enter' && !e.shiftKey && !(e.nativeEvent as KeyboardEvent).isComposing && e.keyCode !== 229) {
              e.preventDefault();
              handleSubmit(e);
            }
          }}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData.items)
              .filter((item) => item.kind === 'file')
              .map((item) => item.getAsFile())
              .filter((file): file is File => !!file);
            if (files.length) {
              e.preventDefault();
              addFiles(files);
            }
          }}
        />
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 0.5, minWidth: 0 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: { xs: 0.15, sm: 0.35 }, minWidth: 0, flexShrink: 1 }}>
            <Tooltip title="Прикрепить файл" disableTouchListener enterDelay={500}>
              <IconButton
                size="small"
                onClick={() => { if (window.matchMedia('(pointer: coarse)').matches && !isDocgen) setAttachmentMenu(true); else fileInputRef.current?.click(); }}
                disabled={restoring || disabled || submitting}
                sx={{
                  ...composerIconBtnSx,
                  borderRadius: '50%',
                  '&:not(:disabled):active': { transform: 'scale(0.92)' },
                  '@media (prefers-reduced-motion: reduce)': { '&:not(:disabled):active': { transform: 'none' } },
                }}
                aria-label="Прикрепить файл"
              >
                <Plus size={21} weight="regular" />
              </IconButton>
            </Tooltip>
            <Tooltip title="Быстрые команды (/)" disableTouchListener enterDelay={500}>
              <IconButton
                size="small"
                onClick={() => setSlashMenuOpen((v) => !v)}
                disabled={restoring || disabled || submitting}
                aria-label="Быстрые команды"
                aria-pressed={slashMenuOpen}
                sx={{
                  ...composerIconBtnSx,
                  borderRadius: '50%',
                  ...(slashMenuOpen && { color: 'primary.main', bgcolor: 'var(--bt-glow)' }),
                  '&:not(:disabled):active': { transform: 'scale(0.92)' },
                  '@media (prefers-reduced-motion: reduce)': { '&:not(:disabled):active': { transform: 'none' } },
                }}
              >
                <Lightning size={19} weight={slashMenuOpen ? 'fill' : 'regular'} />
              </IconButton>
            </Tooltip>
            <SearchModeSelector disabled={submitting} />
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: { xs: 0.15, sm: 0.35 }, flexShrink: 0, ml: 'auto' }}>
            {text.trim().length > 0 && !isGenerating && (
              <Box
                component="span"
                sx={{
                  display: { xs: 'none', sm: 'inline-flex' },
                  alignItems: 'center',
                  mr: 0.5,
                  px: 0.7,
                  py: 0.2,
                  borderRadius: '6px',
                  border: '1px solid var(--bt-hairline)',
                  bgcolor: 'var(--bt-overlay-faint)',
                  fontSize: '0.6875rem',
                  color: 'text.muted',
                  userSelect: 'none',
                }}
              >
                Enter ↵
              </Box>
            )}
            <Tooltip title={voiceLabel} disableTouchListener enterDelay={500}>
              <span>
                <IconButton
                  size="small"
                  type="button"
                  onClick={handleMicClick}
                  disabled={restoring || disabled || submitting || !voiceSupported || voiceState === 'starting' || voiceState === 'transcribing'}
                  sx={{
                    ...composerIconBtnSx,
                    '&:not(:disabled):active': { transform: 'scale(0.92)' },
                    '@media (prefers-reduced-motion: reduce)': { '&:not(:disabled):active': { transform: 'none' } },
                    ...(voiceState === 'recording' && {
                      color: 'var(--bt-danger)',
                      bgcolor: 'var(--bt-danger-soft)',
                      animation: 'mic-pulse 1.4s ease-in-out infinite',
                      '@keyframes mic-pulse': {
                        '0%, 100%': { opacity: 1 },
                        '50%': { opacity: 0.5 },
                      },
                      '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
                    }),
                    ...(voiceState === 'error' && { color: 'var(--bt-danger)' }),
                  }}
                  aria-label={voiceLabel}
                >
                  {voiceState === 'transcribing' || voiceState === 'starting' ? (
                    <CircularProgress size={18} sx={{ color: 'text.secondary' }} />
                  ) : voiceState === 'recording' ? (
                    <Stop size={16} weight="fill" />
                  ) : (
                    <Microphone size={20} weight="bold" />
                  )}
                </IconButton>
              </span>
            </Tooltip>
            {isGenerating && !disabled && <Button type="submit" size="small" disabled={!canSend} sx={{ whiteSpace: 'nowrap', fontSize: 12 }}>В очередь</Button>}
            {isGenerating ? (
              <Tooltip title="Остановить генерацию" disableTouchListener enterDelay={500}>
                <IconButton
                  size="small"
                  type="button"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    onStop?.();
                  }}
                  aria-label="Остановить генерацию"
                  sx={{
                    ...composerIconBtnSx,
                    width: { xs: 44, sm: 36 },
                    height: { xs: 44, sm: 36 },
                    borderRadius: '50%',
                    bgcolor: 'var(--bt-overlay-strong)',
                    color: 'text.primary',
                    '&:hover': { bgcolor: 'var(--bt-overlay-strong)' },
                  }}
                >
                  <Stop size={15} weight="fill" />
                </IconButton>
              </Tooltip>
            ) : (
              <Tooltip title="Отправить (Enter)" disableTouchListener enterDelay={500}>
                <span>
                  <IconButton
                    size="small"
                    type="submit"
                    disabled={!canSend}
                    aria-label="Отправить сообщение"
                    sx={{
                      ...composerIconBtnSx,
                      width: { xs: 44, sm: 36 },
                      height: { xs: 44, sm: 36 },
                      borderRadius: '50%',
                      bgcolor: canSend ? 'primary.main' : 'var(--bt-overlay)',
                      '@media (prefers-reduced-motion: no-preference)': {
                        transition: 'background-color 200ms, color 180ms, transform 180ms ease-out',
                        '& svg': { transition: 'transform 240ms cubic-bezier(.2,.8,.2,1)' },
                        '@media (hover: hover)': { '&:enabled:hover svg': { transform: 'translateY(-2px)' } },
                        '&:enabled:active': { transform: 'scale(.9)' },
                      },
                      color: canSend ? 'primary.contrastText' : 'text.muted',
                      boxShadow: 'none',
                      '&:hover': canSend
                        ? { bgcolor: 'primary.dark' }
                        : { bgcolor: 'var(--bt-overlay)' },
                      '&:disabled': { bgcolor: 'var(--bt-overlay)', color: 'text.muted', boxShadow: 'none' },
                    }}
                  >
                    {submitting ? <CircularProgress size={16} sx={{ color: 'inherit' }} /> : <ArrowUp size={19} weight="bold" />}
                  </IconButton>
                </span>
              </Tooltip>
            )}
          </Box>
        </Box>
      </Box>
    </Box>
      <Box sx={{ display: 'flow-root' }}>
      <Box
        className="bt-key-hint"
        sx={{
          display: isDocgen || imageMode ? 'block' : isComputer ? { xs: 'none', sm: 'block' } : { xs: 'none', md: 'block' },
          // The plain Enter/Shift+Enter reminder shows while typing; the mode explanations stay.
          opacity: isComputer || isDocgen || imageMode || editingImage ? 0.92 : 0,
          transition: 'opacity 0.2s cubic-bezier(0.23, 1, 0.32, 1)',
          mt: 0.5,
          px: 1,
          textAlign: 'center',
          fontSize: '0.725rem',
          lineHeight: 1.35,
          color: 'text.secondary',
          letterSpacing: '0.01em',
        }}
      >
        {editingImage
          ? 'Опишите правку. Картинка останется в этой беседе'
          : isDocgen
            ? `${DOCGEN_LABEL}: Word, PDF, Excel или ZIP. Состав можно подтвердить перед запуском.`
          : isComputer
            ? 'Ведёт сложные задачи с файлами, поиском и инструментами'
            : 'Enter отправит · Shift+Enter новая строка'}
      </Box>
      </Box>
    </Box>
  );
}
