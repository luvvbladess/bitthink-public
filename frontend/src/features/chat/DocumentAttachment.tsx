import { Box, Button, CircularProgress, IconButton, LinearProgress, Tooltip } from '@mui/material';
import { Eye, FileText, FilePdf, FileXls, FileDoc, FileVideo, FileAudio, FileArchive, FileCode, CheckCircle, WarningCircle, Trash, PencilSimpleLine, DownloadSimple } from '@phosphor-icons/react';
import { canPreviewDocument, useDocumentPreview } from '@/features/editor/DocumentPreview';
import { isEditableDocument, useEditorEnabled, useEditorStore } from '@/features/editor/DocumentEditor';
import { downloadCanvasFromUrl } from './studioExport';
import { useCanvasNavigation } from './CanvasNavigation';

export interface AttachmentInfo {
  name: string;
  size?: number;
  status: 'uploading' | 'done' | 'error';
  /** 0–100 while bytes or parse units are known. null = work started, total not known yet. */
  progress?: number | null;
  progressLabel?: string;
  type?: 'document' | 'image' | 'generated' | 'audio' | 'video' | 'file';
  mime_type?: string;
  url?: string;
  canvas?: boolean;
  files?: AttachmentInfo[];
  note?: string;
  /** Posted mid-reply (a document of a Pilot package); the reply itself is still running. */
  interim?: boolean;
}

interface Props extends AttachmentInfo {
  onRemoveFromContext?: () => void;
  previewHtml?: string;
  onRevise?: () => void;
  onVersions?: () => void;
}

function iconForFile(name: string) {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  if (ext === 'pdf') return FilePdf;
  if (ext === 'docx' || ext === 'doc' || ext === 'pptx' || ext === 'ppt') return FileDoc;
  if (ext === 'xlsx' || ext === 'xls') return FileXls;
  if (['mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi', 'mpeg', 'mpg', '3gp'].includes(ext)) return FileVideo;
  if (['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus', 'aiff', 'wma'].includes(ext)) return FileAudio;
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return FileArchive;
  if (['py', 'js', 'ts', 'tsx', 'jsx', 'html', 'htm', 'css', 'json', 'sql', 'sh', 'yaml', 'yml', 'toml'].includes(ext)) return FileCode;
  return FileText;
}

function formatSize(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

export function DocumentAttachment({ name, size, status = 'done', type, url, canvas, note, progress, progressLabel, onRemoveFromContext, previewHtml, onRevise, onVersions }: Props) {
  const Icon = iconForFile(name);
  const isImage = type === 'image';
  const editorEnabled = useEditorEnabled();
  const openEditor = useEditorStore((state) => state.open);
  const canEdit = editorEnabled && status === 'done' && isEditableDocument(name);
  const canDownload = status === 'done' && !!url && type !== 'image';
  const html = /\.html?$/i.test(name);
  const canPreview = status === 'done' && type !== 'image' && (canPreviewDocument(name) || type === 'audio' || type === 'video') && (!html || !!url || !!previewHtml);
  const openPreview = useDocumentPreview(state => state.open);
  const openCanvas = useCanvasNavigation();
  const canOpenCanvas = status === 'done' && Boolean(openCanvas && (canvas || (type === 'generated' && html)) && (url || previewHtml));
  const showPreview = () => {
    if (canOpenCanvas) openCanvas?.({ name, url, html: previewHtml });
    else openPreview({ name, url, html: previewHtml, kind: type === 'audio' || type === 'video' ? type : undefined });
  };
  // A Studio canvas is a page that points to its pictures by site path; saved as is it opens black.
  const isCanvasFile = canDownload && html;
  const showProgress = status === 'uploading' && progress !== undefined;
  const progressValue = typeof progress === 'number' ? Math.max(0, Math.min(100, progress)) : 0;
  if (status === 'done' && !isImage) {
    const generated = type === 'generated';
    const projectArchive = generated && /^product-[a-f\d]+\.zip$/i.test(name);
    const isVideoPlayable = Boolean(url && (type === 'video' || /\.(mp4|webm|mov|m4v)$/i.test(name)));
    const isAudioPlayable = Boolean(url && !isVideoPlayable && (type === 'audio' || /\.(mp3|wav|ogg|m4a|aac|flac|opus)$/i.test(name)));
    const label = type === 'audio' || /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|aiff|wma)$/i.test(name) ? 'Аудио' : type === 'video' || /\.(mp4|webm|mov|m4v|mkv|avi|mpeg|mpg|3gp)$/i.test(name) ? 'Видео' : html ? 'Холст' : /\.(xlsx?|ods)$/i.test(name) ? 'Таблица' : /\.(pptx?|odp)$/i.test(name) ? 'Презентация' : canPreview ? 'Документ' : 'Файл';
    const mainActionSx = { minWidth: 68, minHeight: 44, px: 0, fontSize: '.8125rem', fontWeight: 600, lineHeight: 1.25, color: 'text.primary' };
    const secondaryActionSx = { minWidth: 0, minHeight: 44, px: 0, fontSize: '.8125rem', fontWeight: 600, lineHeight: 1.25 };
    return <Box data-attachment-card sx={{
      width: '100%',
      maxWidth: generated || isVideoPlayable ? '100%' : 520,
      minWidth: 0,
      p: { xs: 1, sm: 1.5 },
      border: '1px solid var(--bt-hairline)',
      borderRadius: '16px',
      bgcolor: 'var(--bt-overlay-faint)',
      transition: 'border-color 180ms ease-out, background-color 180ms ease-out',
      '&:hover': { borderColor: 'var(--bt-line)' },
    }}>
      {isVideoPlayable && (
        <Box sx={{
          mb: 1.25,
          borderRadius: '12px',
          overflow: 'hidden',
          bgcolor: '#070a0c',
          border: '1px solid var(--bt-hairline)',
          lineHeight: 0,
        }}>
          <Box
            component="video"
            controls
            playsInline
            preload="metadata"
            src={url}
            aria-label={name}
            sx={{
              width: '100%',
              maxHeight: { xs: 260, sm: 380 },
              display: 'block',
              objectFit: 'contain',
              bgcolor: '#070a0c',
            }}
          />
        </Box>
      )}
      {isAudioPlayable && (
        <Box sx={{ mb: 1, lineHeight: 0 }}>
          <Box
            component="audio"
            controls
            preload="metadata"
            src={url}
            aria-label={name}
            sx={{ width: '100%', height: 36, display: 'block' }}
          />
        </Box>
      )}
      <Box sx={{
        display: 'grid', alignItems: 'center', columnGap: 1, minWidth: 0,
        gridTemplateColumns: generated ? { xs: '32px minmax(0, 1fr)', sm: '32px minmax(0, 1fr) auto' } : '32px minmax(0, 1fr) auto',
      }}>
        <Box sx={{ width: 32, height: 36, display: 'grid', placeItems: 'center', flexShrink: 0, borderRadius: '8px', bgcolor: 'var(--bt-overlay)', color: 'var(--bt-ink-2)' }}><Icon size={19} /></Box>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Box title={name} sx={{ fontSize: '.875rem', fontWeight: 600, lineHeight: 1.35, overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{projectArchive ? 'Исходники проекта' : name}</Box>
          <Box sx={{ fontSize: '.8125rem', lineHeight: 1.35, color: 'text.secondary', mt: .25, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{/\.zip$/i.test(name) ? 'ZIP-архив' : label}{formatSize(size) ? ` · ${formatSize(size)}` : ''}</Box>
        </Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: .25, justifySelf: 'end', ...(generated && { gridColumn: { xs: 2, sm: 3 } }) }}>
        {generated && canDownload && <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: .5, color: 'var(--bt-success)', bgcolor: 'var(--bt-answer-success-bg)', borderRadius: '999px', px: 1, py: .25, mr: .5, fontSize: '.75rem', fontWeight: 500 }}><CheckCircle size={14} aria-hidden /><Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>Готово</Box></Box>}
        {(canPreview || canOpenCanvas) && <Button aria-label={`${canOpenCanvas ? 'Открыть холст' : 'Предпросмотр'} ${name}`} onClick={showPreview} sx={mainActionSx}>{canOpenCanvas ? 'Открыть холст' : 'Открыть'}</Button>}
        {canDownload && generated && !canPreview && !canOpenCanvas && <Button component="a" href={url} download={name} rel="noopener" aria-label={`Скачать ${name}`}
          sx={{ ...mainActionSx, display: 'grid', gridTemplateColumns: '68px 44px', gap: .25 }}>
          <span>Скачать</span><DownloadSimple size={18} aria-hidden style={{ justifySelf: 'center', color: 'var(--bt-ink-2)' }} />
        </Button>}
        {canDownload && (!generated || canPreview || canOpenCanvas) && <Tooltip title="Скачать"><IconButton component="a" href={url} download={name} rel="noopener" aria-label={`Скачать ${name}`} onClick={event => {
          if (isCanvasFile) { event.preventDefault(); void downloadCanvasFromUrl(url!, name).catch(() => window.open(url, '_blank', 'noopener')); }
        }} sx={{ width: 44, height: 44, color: 'text.secondary' }}><DownloadSimple size={18} /></IconButton></Tooltip>}
      </Box>
      </Box>
      {(onRevise || onVersions || canEdit || (onRemoveFromContext && type !== 'generated')) && <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 2.5, rowGap: 0, pl: 5, mt: .5, borderTop: '1px solid var(--bt-hairline)' }}>
        {onRevise && <Button size="small" onClick={onRevise} sx={secondaryActionSx}>Попросить правку</Button>}
        {onVersions && <Button size="small" onClick={onVersions} sx={{ ...secondaryActionSx, color: 'text.secondary' }}>Версии</Button>}
        {canEdit && <Button size="small" startIcon={<PencilSimpleLine size={16} />} aria-label="Открыть документ в редакторе" onClick={() => openEditor(name)} sx={{ minHeight: 44, color: 'text.secondary' }}>Редактировать</Button>}
        {onRemoveFromContext && type !== 'generated' && <Button size="small" startIcon={<Trash size={16} />} aria-label="Удалить документ из контекста" onClick={onRemoveFromContext} sx={{ minHeight: 44, color: 'text.secondary' }}>Убрать из контекста</Button>}
      </Box>}
    </Box>;
  }
  const card = (
    <Box
      sx={{
        display: 'inline-flex',
        flexDirection: showProgress ? 'column' : 'row',
        alignItems: showProgress ? 'stretch' : 'center',
        gap: 1.25,
        px: 1.5,
        py: 1,
        borderRadius: 2.5,
        border: '1px solid var(--bt-hairline)',
        bgcolor: 'var(--bt-overlay-faint)',
        maxWidth: 320,
        color: 'inherit',
        textDecoration: 'none',
        cursor: canDownload ? 'pointer' : 'default',
        '&:hover': canDownload ? { borderColor: 'primary.main', bgcolor: 'var(--bt-glow)' } : undefined,
      }}
        {...(canDownload && !canPreview ? { component: 'a' as const, href: url, download: name, rel: 'noopener' } : {})}
        onClick={event => {
          if (canOpenCanvas || canPreview) showPreview();
          else if (isCanvasFile) {
            event.preventDefault();
            downloadCanvasFromUrl(url!, name).catch(() => window.open(url, '_blank', 'noopener'));
          }
        }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
      <Box component={canPreview ? 'button' : 'div'} {...(canPreview ? { type: 'button' as const, 'aria-label': `Предпросмотр ${name}` } : {})}
        sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0, flex: 1, textAlign: 'left', border: 0, p: 0, minHeight: canPreview ? 44 : undefined, font: 'inherit', color: 'inherit', bgcolor: 'transparent', cursor: canPreview ? 'pointer' : 'inherit', '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', borderRadius: '8px' } }}>
      <Box
        sx={{
          width: isImage ? 48 : 34,
          height: isImage ? 48 : 34,
          borderRadius: 1.5,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          bgcolor: status === 'error' ? 'var(--bt-danger-soft)' : 'var(--bt-glow)',
          color: status === 'error' ? 'var(--bt-danger)' : 'primary.light',
        }}
      >
        {isImage && url ? (
          <Box component="img" src={url} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        ) : (
          <Icon size={18} weight="duotone" />
        )}
      </Box>
      <Box sx={{ minWidth: 0, flexGrow: 1 }}>
        <Box sx={{ fontSize: '0.8125rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {name}
        </Box>
        <Box sx={{ fontSize: canPreview ? '0.8125rem' : '0.6875rem', color: canPreview ? 'text.primary' : 'text.muted' }}>
          {status === 'uploading' && (progressLabel || 'Загрузка...')}
          {status === 'done' && <>{canPreview ? <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, mt: 0.5, fontWeight: 600 }}><Eye size={16} aria-hidden /> Предпросмотр</Box> : isImage ? 'Изображение' : note || (canDownload ? 'Скачать' : 'Документ')}{!isCanvasFile && formatSize(size) ? ` · ${formatSize(size)}` : ''}</>}
          {status === 'error' && 'Ошибка загрузки'}
        </Box>
      </Box>
      </Box>
      <Box sx={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 0.5 }}>
        {canPreview && canDownload && <IconButton component="a" href={url} download={name} aria-label={`Скачать ${name}`} onClick={event => event.stopPropagation()} sx={{ width: 44, height: 44 }}><DownloadSimple size={18} /></IconButton>}
        {status === 'uploading' && !showProgress && <CircularProgress size={16} thickness={5} sx={{ color: 'primary.light' }} />}
        {status === 'done' && <CheckCircle size={18} weight="fill" style={{ color: 'var(--bt-success)' }} />}
        {canEdit && (
          <Tooltip title="Открыть в редакторе">
            <IconButton
              size="small"
              onClick={(e) => {
                // The card itself is a download link.
                e.preventDefault();
                e.stopPropagation();
                openEditor(name);
              }}
              sx={{ color: 'text.secondary', p: 0.5, ml: 0.25, '&:hover': { color: 'primary.light', bgcolor: 'var(--bt-glow)' } }}
              aria-label="Открыть документ в редакторе"
            >
              <PencilSimpleLine size={16} />
            </IconButton>
          </Tooltip>
        )}
        {status === 'error' && <WarningCircle size={18} weight="fill" style={{ color: 'var(--bt-danger)' }} />}
        {status === 'done' && onRemoveFromContext && type !== 'generated' && (
          <Tooltip title="Удалить из контекста">
            <IconButton
              size="small"
              onClick={(e) => {
                e.stopPropagation();
                onRemoveFromContext();
              }}
              sx={{
                color: 'text.secondary',
                p: 0.5,
                ml: 0.25,
                '&:hover': { color: 'var(--bt-danger)', bgcolor: 'var(--bt-danger-soft)' },
              }}
              aria-label="Удалить документ из контекста"
            >
              <Trash size={16} />
            </IconButton>
          </Tooltip>
        )}
      </Box>
      </Box>
      {showProgress && (
        <LinearProgress
          variant={progress === null ? 'indeterminate' : 'determinate'}
          value={progress === null ? undefined : progressValue}
          aria-label={progressLabel || 'Загрузка документа'}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress === null ? undefined : progressValue}
          sx={{
            height: 4,
            borderRadius: 99,
            bgcolor: 'var(--bt-overlay)',
            '& .MuiLinearProgress-bar': { borderRadius: 99, bgcolor: 'primary.main' },
          }}
        />
      )}
    </Box>
  );
  return card;
}
