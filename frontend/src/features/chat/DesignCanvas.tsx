import { Box, Button, CircularProgress, IconButton, Menu, MenuItem, Tooltip, useTheme } from '@mui/material';
import {
  ArrowsInSimple,
  ArrowsOut,
  ArrowsOutSimple,
  BezierCurve,
  CaretDown,
  CaretLeft,
  CaretRight,
  Check,
  Code,
  Copy,
  CursorClick,
  DeviceMobile,
  DownloadSimple,
  Eye,
  FileText,
  FlowArrow,
  GitDiff,
  Globe,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  Monitor,
  PaperPlaneTilt,
  PresentationChart,
  Sparkle,
  X,
} from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { downloadBlob } from '@/api/client';
import { selectionPrompt, withCanvasSelection, type CanvasSelection } from './studioSelection';
import { ActivityFeed, latestActivityLabel } from '@/components/ActivityFeed';
import { countSlides, ensureSlideRuntime } from './studioDeck';
import {
  artifactContentKey,
  buildQuickEditPrompt,
  extensionForArtifact,
  inferArtifactKind,
  type ArtifactKind,
  type ConversationArtifactEntry,
  type QuickEditAction,
  type StudioCanvasSource,
} from './artifactExtractor';
import { collapseDiffContext, computeLineDiff } from './artifactDiff';
import { MermaidView } from './MermaidView';
import {
  canvasKindFromHtml,
  exportCanvas,
  exportStem,
  formatsForKind,
  studioPictureSrc,
  type ExportFormat,
} from './studioExport';
import '@/theme/highlight.css';

export type { ArtifactKind, StudioCanvasSource };

type PendingCanvasFile = {
  filename: string;
  data?: string;
  url?: string;
  canvas?: boolean;
};

type Props = {
  source: StudioCanvasSource | null;
  thinking?: boolean;
  statusText?: string;
  compact?: boolean;
  expanded?: boolean;
  onToggleExpand?: () => void;
  onClose?: () => void;
  versions?: StudioCanvasSource[];
  onVersion?: (source: StudioCanvasSource) => void;
  artifacts?: ConversationArtifactEntry[];
  onSelectArtifact?: (source: StudioCanvasSource) => void;
  onEdit?: (prompt: string) => void;
};

function decodeHtmlFile(data: string): string {
  try {
    const bytes = atob(data);
    const chars = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i += 1) chars[i] = bytes.charCodeAt(i);
    return new TextDecoder('utf-8').decode(chars);
  } catch {
    return '';
  }
}

async function copyText(text: string) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  document.execCommand('copy');
  document.body.removeChild(textarea);
}

const canvasIconSx = {
  color: 'text.secondary',
  borderRadius: '10px',
  width: 32,
  height: 32,
  transition: 'color 140ms ease-out, background-color 140ms ease-out, transform 120ms cubic-bezier(0.23, 1, 0.32, 1)',
  '&:hover': { color: 'text.primary', bgcolor: 'var(--bt-overlay-faint)' },
  '&:active': { transform: 'scale(0.94)' },
  '&.Mui-disabled': { color: 'text.disabled' },
} as const;

const STAGE_W = 1600;
const STAGE_H = 900;

const KIND_META: Record<ArtifactKind, { label: string; Icon: typeof Globe; bg: string; color: string }> = {
  html: { label: 'HTML', Icon: Globe, bg: 'rgba(14, 165, 233, 0.14)', color: '#0ea5e9' },
  slides: { label: 'Слайды', Icon: PresentationChart, bg: 'rgba(245, 158, 11, 0.14)', color: '#d97706' },
  mermaid: { label: 'Схема', Icon: FlowArrow, bg: 'rgba(139, 92, 246, 0.14)', color: '#8b5cf6' },
  svg: { label: 'SVG', Icon: BezierCurve, bg: 'rgba(236, 72, 153, 0.14)', color: '#ec4899' },
  markdown: { label: 'Документ', Icon: FileText, bg: 'rgba(16, 185, 129, 0.14)', color: '#10b981' },
  code: { label: 'Код', Icon: Code, bg: 'rgba(99, 102, 241, 0.14)', color: '#6366f1' },
};

const REMARK_PLUGINS = [remarkGfm];
const REHYPE_PLUGINS = [rehypeHighlight];

function buildSvgSrcDoc(svgCode: string, isDark: boolean): string {
  const bg = isDark ? '#11161f' : '#ffffff';
  const fg = isDark ? '#e5e7eb' : '#111827';
  // Sandboxed opaque-origin iframe ensures embedded SVG scripts cannot access host DOM
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;padding:0;width:100%;height:100%;background:${bg};color:${fg};display:flex;align-items:center;justify-content:center;overflow:auto;font-family:system-ui,sans-serif;}
    svg{max-width:100%;max-height:100%;height:auto;display:block;padding:24px;box-sizing:border-box;}
  </style></head><body>${svgCode}</body></html>`;
}

async function svgStringToPngBlob(svgString: string): Promise<Blob> {
  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Не удалось преобразовать SVG в PNG'));
      el.src = url;
    });
    const w = Math.max(img.naturalWidth || 960, 480);
    const h = Math.max(img.naturalHeight || 640, 320);
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = w * scale;
    canvas.height = h * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas недоступен');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((out) => (out ? resolve(out) : reject(new Error('Не удалось сохранить PNG'))), 'image/png');
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function DesignCanvas({
  source,
  thinking = false,
  statusText = '',
  compact = false,
  expanded = false,
  onToggleExpand,
  onClose,
  versions = [],
  onVersion,
  artifacts = [],
  onSelectArtifact,
  onEdit,
}: Props) {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';
  const shellRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const textViewportRef = useRef<HTMLDivElement>(null);
  const renderedMermaidSvgRef = useRef('');

  const sourceKey = artifactContentKey(source);
  const [documentState, setDocumentState] = useState({ key: '', raw: '', html: '', loading: false, error: '' });
  const rawDoc = documentState.key === sourceKey ? documentState.raw : '';
  const doc = documentState.key === sourceKey ? documentState.html : '';
  const loadError = documentState.key === sourceKey ? documentState.error : '';
  const loading = Boolean(sourceKey) && (documentState.key !== sourceKey || documentState.loading);

  const kind: ArtifactKind = source ? inferArtifactKind(source, doc || rawDoc) : 'html';
  const kindMeta = KIND_META[kind];
  const KindIcon = kindMeta.Icon;
  const canPreview = kind !== 'code';

  const [viewMode, setViewMode] = useState<'preview' | 'code' | 'diff'>(canPreview ? 'preview' : 'code');
  const [reload, setReload] = useState(0);
  const [selecting, setSelecting] = useState(false);
  const [selection, setSelection] = useState<CanvasSelection | null>(null);
  const [change, setChange] = useState('');
  const [copied, setCopied] = useState(false);
  const [mobileFrame, setMobileFrame] = useState(false);
  const [svgZoom, setSvgZoom] = useState(1);
  const [menuEl, setMenuEl] = useState<HTMLElement | null>(null);
  const [versionMenuEl, setVersionMenuEl] = useState<HTMLElement | null>(null);
  const [artifactMenuEl, setArtifactMenuEl] = useState<HTMLElement | null>(null);
  const [diffBaseIdx, setDiffBaseIdx] = useState<number | null>(null);
  const [diffOnlyChanges, setDiffOnlyChanges] = useState(true);
  const [diffMenuEl, setDiffMenuEl] = useState<HTMLElement | null>(null);
  const textCacheRef = useRef<Map<string, string>>(new Map());
  const [diffTextsState, setDiffTextsState] = useState<{ pairKey: string; fromText: string; toText: string; loading: boolean; error: string }>({
    pairKey: '',
    fromText: '',
    toText: '',
    loading: false,
    error: '',
  });
  const [exporting, setExporting] = useState<string | null>(null);
  const [exportError, setExportError] = useState('');
  const [slideIndex, setSlideIndex] = useState(0);
  const [stageScale, setStageScale] = useState(1);

  const versionIndex = useMemo(() => {
    const idx = versions.findIndex((item) => artifactContentKey(item) === sourceKey);
    return idx >= 0 ? idx : Math.max(0, versions.length - 1);
  }, [versions, sourceKey]);
  const isLatest = versions.length <= 1 || versionIndex === versions.length - 1;

  // Keep viewMode synced when switching between code-only and previewable artifacts
  useEffect(() => {
    setViewMode((prev) => {
      if (prev === 'diff' && versions.length > 1) return 'diff';
      return kind === 'code' ? 'code' : 'preview';
    });
    setSvgZoom(1);
    setDiffBaseIdx(null);
    renderedMermaidSvgRef.current = '';
  }, [sourceKey, kind, versions.length]);

  useEffect(() => {
    if (viewMode === 'diff' && versions.length <= 1) {
      setViewMode(kind === 'code' ? 'code' : 'preview');
    }
  }, [viewMode, versions.length, kind]);

  const compareFromIdx = useMemo(() => {
    if (versions.length <= 1) return 0;
    if (diffBaseIdx !== null && diffBaseIdx >= 0 && diffBaseIdx < versions.length && diffBaseIdx !== versionIndex) {
      return diffBaseIdx;
    }
    return versionIndex > 0 ? versionIndex - 1 : 0;
  }, [versions.length, diffBaseIdx, versionIndex]);

  const compareToIdx = useMemo(() => {
    if (versions.length <= 1) return 0;
    if (diffBaseIdx === null && versionIndex === 0) return 1;
    if (versionIndex === compareFromIdx) return compareFromIdx > 0 ? 0 : 1;
    return versionIndex;
  }, [versions.length, diffBaseIdx, versionIndex, compareFromIdx]);

  const fromSource = versions[compareFromIdx] || null;
  const toSource = versions[compareToIdx] || null;
  const diffPairKey = `${artifactContentKey(fromSource)}->${artifactContentKey(toSource)}`;

  // Load both texts for Diff mode with in-memory URL caching
  useEffect(() => {
    if (viewMode !== 'diff' || versions.length <= 1 || !fromSource || !toSource) return;

    const controller = new AbortController();
    const resolveText = async (item: StudioCanvasSource): Promise<string> => {
      if (item.content && !item.url) return item.content;
      if (item.html && !item.url) return item.html;
      if (!item.url) return '';
      const cached = textCacheRef.current.get(item.url);
      if (cached !== undefined) return cached;
      const response = await fetch(item.url, { credentials: 'same-origin', signal: controller.signal });
      if (!response.ok) throw new Error(String(response.status));
      const text = await response.text();
      textCacheRef.current.set(item.url, text);
      return text;
    };

    const syncFrom = fromSource.url ? textCacheRef.current.get(fromSource.url) : (fromSource.content ?? fromSource.html ?? '');
    const syncTo = toSource.url ? textCacheRef.current.get(toSource.url) : (toSource.content ?? toSource.html ?? '');
    if (syncFrom !== undefined && syncTo !== undefined) {
      setDiffTextsState({ pairKey: diffPairKey, fromText: syncFrom, toText: syncTo, loading: false, error: '' });
      return;
    }

    setDiffTextsState({ pairKey: diffPairKey, fromText: '', toText: '', loading: true, error: '' });
    Promise.all([resolveText(fromSource), resolveText(toSource)])
      .then(([fromText, toText]) => {
        if (!controller.signal.aborted) {
          setDiffTextsState({ pairKey: diffPairKey, fromText, toText, loading: false, error: '' });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setDiffTextsState({ pairKey: diffPairKey, fromText: '', toText: '', loading: false, error: 'Не удалось загрузить версии для сравнения.' });
        }
      });

    return () => controller.abort();
  }, [viewMode, versions.length, fromSource, toSource, diffPairKey]);

  const diffResult = useMemo(() => {
    if (viewMode !== 'diff' || diffTextsState.pairKey !== diffPairKey || diffTextsState.loading || diffTextsState.error) {
      return null;
    }
    return computeLineDiff(diffTextsState.fromText, diffTextsState.toText);
  }, [viewMode, diffTextsState, diffPairKey]);

  const diffItems = useMemo(() => {
    if (!diffResult) return [];
    return diffOnlyChanges ? collapseDiffContext(diffResult.lines, 3) : diffResult.lines;
  }, [diffResult, diffOnlyChanges]);

  // Load artifact content (remote URL or inline HTML/code/markdown/svg/mermaid)
  useEffect(() => {
    setSelecting(false);
    setSelection(null);
    setChange('');
    setExportError('');
    setCopied(false);

    if (!source) {
      setDocumentState({ key: sourceKey, raw: '', html: '', loading: false, error: '' });
      return;
    }

    if (source.content && !source.url) {
      const htmlReady = kind === 'html' || kind === 'slides' ? ensureSlideRuntime(source.content) : '';
      setDocumentState({ key: sourceKey, raw: source.content, html: htmlReady, loading: false, error: '' });
      return;
    }

    if (source.html) {
      setDocumentState({ key: sourceKey, raw: source.html, html: ensureSlideRuntime(source.html), loading: false, error: '' });
      return;
    }

    if (!source.url) {
      setDocumentState({ key: sourceKey, raw: '', html: '', loading: false, error: '' });
      return;
    }

    const controller = new AbortController();
    setDocumentState({ key: sourceKey, raw: '', html: '', loading: true, error: '' });
    fetch(source.url, { credentials: 'same-origin', signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(String(response.status));
        return response.text();
      })
      .then((text) => {
        if (!text.trim() || !/<(?:html|body|section|div|svg)\b/i.test(text)) throw new Error('Empty canvas');
        if (source.url) textCacheRef.current.set(source.url, text);
        if (!controller.signal.aborted) {
          setDocumentState({ key: sourceKey, raw: text, html: ensureSlideRuntime(text), loading: false, error: '' });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setDocumentState({
            key: sourceKey,
            raw: '',
            html: '',
            loading: false,
            error: 'Не удалось открыть артефакт. Попробуйте загрузить его ещё раз.',
          });
        }
      });
    return () => controller.abort();
  }, [source?.html, source?.content, source?.url, sourceKey, reload, kind]);

  // Inject selection & deck runtime into HTML iframe
  useEffect(() => {
    const frame = iframeRef.current;
    if (!frame || viewMode !== 'preview' || (kind !== 'html' && kind !== 'slides')) return;
    frame.srcdoc = withCanvasSelection(doc);
    setSlideIndex(0);
  }, [doc, viewMode, kind]);

  // Listen to messages from HTML iframe (click select, direct text select, slide change)
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'bt-canvas-selection' && selecting && typeof data.text === 'string' && typeof data.tag === 'string' && /^[a-z][a-z0-9-]{0,20}$/.test(data.tag)) {
        setSelection({
          text: data.text.slice(0, 400),
          tag: data.tag,
          slide: Number.isInteger(data.slide) && data.slide > 0 && data.slide <= 200 ? data.slide : undefined,
          mode: 'element',
        });
      } else if (data.type === 'bt-canvas-text-selection' && !selecting && typeof data.text === 'string' && data.text.trim().length >= 3) {
        setSelection({
          text: data.text.trim().slice(0, 400),
          tag: typeof data.tag === 'string' && /^[a-z][a-z0-9-]{0,20}$/.test(data.tag) ? data.tag : 'text',
          slide: Number.isInteger(data.slide) && data.slide > 0 && data.slide <= 200 ? data.slide : undefined,
          mode: 'text',
        });
      } else if (data.type === 'bt-canvas-selection-clear' && !selecting) {
        setSelection((prev) => (prev?.mode === 'text' ? null : prev));
      } else if (data.type === 'bt-deck-at' && Number.isInteger(data.index) && data.index >= 0 && data.index < countSlides(doc)) {
        setSlideIndex(data.index);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [doc, selecting]);

  // Listen to native text selection in Markdown and Code views
  useEffect(() => {
    const box = textViewportRef.current;
    if (!box) return;
    let timer = 0;
    const inspect = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount !== 1) return;
      const range = sel.getRangeAt(0);
      if (!box.contains(range.commonAncestorContainer)) return;
      const text = sel.toString().trim();
      if (text.length < 3) return;
      setSelection({ text: text.slice(0, 400), tag: viewMode === 'code' ? 'code' : 'text', mode: 'text' });
    };
    const onUp = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(inspect, 60);
    };
    box.addEventListener('mouseup', onUp);
    box.addEventListener('keyup', onUp);
    return () => {
      window.clearTimeout(timer);
      box.removeEventListener('mouseup', onUp);
      box.removeEventListener('keyup', onUp);
    };
  }, [viewMode, kind, sourceKey]);

  const empty = !rawDoc && !doc && !thinking && !loading && !loadError;
  const htmlKind = canvasKindFromHtml(doc);
  const slideCount = kind === 'html' || kind === 'slides' ? countSlides(doc) : 0;
  const useStage = slideCount > 1 && viewMode === 'preview';

  useEffect(() => {
    if (!useStage) return;
    const box = stageRef.current;
    if (!box) return;
    const fit = () => {
      const next = Math.min(box.clientWidth / STAGE_W, box.clientHeight / STAGE_H);
      setStageScale(Number.isFinite(next) && next > 0.05 ? next : 1);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [useStage, doc, compact, mobileFrame, expanded]);

  const downloadOptions = useMemo(() => {
    if (kind === 'html' || kind === 'slides') {
      return doc && studioPictureSrc(doc) ? [{ id: 'png', label: 'Скачать PNG' }] : formatsForKind(htmlKind).map((f) => ({ id: f.id, label: f.label }));
    }
    if (kind === 'svg' || kind === 'mermaid') {
      return [
        { id: 'svg', label: 'SVG' },
        { id: 'png', label: 'PNG' },
        ...(kind === 'mermaid' ? [{ id: 'raw', label: 'Исходник (.mmd)' }] : []),
      ];
    }
    const ext = extensionForArtifact(kind, source?.language);
    return [{ id: 'raw', label: `Файл (.${ext})` }];
  }, [kind, doc, htmlKind, source?.language]);

  const titleText = source?.name?.replace(/\.html?$/i, '') || 'Артефакт';
  const statusLabel = latestActivityLabel(statusText);

  const handleCopy = async () => {
    const text = rawDoc || doc;
    if (!text) return;
    try {
      await copyText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setExportError('Не удалось скопировать содержимое.');
    }
  };

  const handleDownload = async (format: string) => {
    if ((!doc && !rawDoc) || exporting) return;
    setMenuEl(null);
    setExportError('');
    setExporting(format);
    const stem = exportStem(source?.name);
    try {
      if (kind === 'html' || kind === 'slides') {
        await exportCanvas(doc || rawDoc, format as ExportFormat, source?.name);
      } else if (format === 'raw') {
        const ext = extensionForArtifact(kind, source?.language);
        const mime = kind === 'markdown' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
        downloadBlob(new Blob([rawDoc], { type: mime }), `${stem}.${ext}`);
      } else if (format === 'svg') {
        const svgContent = kind === 'mermaid' ? renderedMermaidSvgRef.current : rawDoc;
        if (!svgContent) throw new Error('Схема ещё не готова к сохранению');
        downloadBlob(new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' }), `${stem}.svg`);
      } else if (format === 'png') {
        const svgContent = kind === 'mermaid' ? renderedMermaidSvgRef.current : rawDoc;
        if (!svgContent) throw new Error('Схема ещё не готова к сохранению');
        const pngBlob = await svgStringToPngBlob(svgContent);
        downloadBlob(pngBlob, `${stem}.png`);
      }
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Не удалось сохранить файл');
    } finally {
      setExporting(null);
    }
  };

  const fullscreen = async () => {
    const node = shellRef.current;
    if (!node) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => setExportError('Не удалось выйти из полноэкранного режима.'));
      return;
    }
    try {
      await node.requestFullscreen();
    } catch {
      setExportError('Браузер не разрешил полный экран. Можно развернуть панель или скачать файл.');
    }
  };

  const goSlide = (next: number) => {
    if (slideCount < 2) return;
    const at = Math.max(0, Math.min(slideCount - 1, next));
    setSlideIndex(at);
    iframeRef.current?.contentWindow?.postMessage({ type: 'bt-deck', index: at }, '*');
  };

  const clearSelection = () => {
    setSelection(null);
    iframeRef.current?.contentWindow?.postMessage({ type: 'bt-clear-selection' }, '*');
    if (window.getSelection && !window.getSelection()?.isCollapsed) {
      window.getSelection()?.removeAllRanges();
    }
  };

  const triggerQuickEdit = (action: QuickEditAction) => {
    if (!onEdit || !selection || thinking) return;
    const prompt = buildQuickEditPrompt(action, titleText, selection.text, undefined, selection.slide);
    onEdit(prompt);
    clearSelection();
  };

  const submitCustomEdit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = change.trim();
    if (!trimmed || !onEdit || thinking) return;
    const prompt = selection
      ? selection.mode === 'element'
        ? selectionPrompt(selection, trimmed)
        : buildQuickEditPrompt('custom', titleText, selection.text, trimmed, selection.slide)
      : buildQuickEditPrompt('custom', titleText, '', trimmed);
    onEdit(prompt);
    setChange('');
    clearSelection();
  };

  const navBtnSx = {
    ...canvasIconSx,
    width: compact ? 40 : 32,
    height: compact ? 40 : 32,
  } as const;

  const canSelectElement = (kind === 'html' || kind === 'slides') && viewMode === 'preview' && Boolean(doc) && Boolean(onEdit);

  return (
    <Box
      ref={shellRef}
      role="region"
      aria-label="Холст артефактов"
      sx={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        height: compact ? '100%' : undefined,
        bgcolor: 'var(--bt-bg)',
        color: 'text.primary',
        position: 'relative',
      }}
    >
      {/* Unified Sleek Header */}
      <Box
        data-liquid="artifact-header"
        sx={{
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          gap: compact ? 0.5 : 0.75,
          px: compact ? 1 : 1.5,
          py: 0.75,
          minHeight: compact ? 56 : 54,
          pt: compact ? 'max(8px, env(safe-area-inset-top))' : 0.75,
          borderBottom: '1px solid var(--bt-hairline)',
          bgcolor: 'var(--bt-panel)',
          zIndex: 3,
        }}
      >
        {/* Kind Badge + Title / Conversation Artifacts Switcher */}
        {artifacts.length > 1 && onSelectArtifact ? (
          <>
            <Button
              size="small"
              onClick={(e) => setArtifactMenuEl(e.currentTarget)}
              aria-label="Переключить артефакт беседы"
              aria-haspopup="menu"
              sx={{
                minWidth: 0,
                flex: '0 1 auto',
                maxWidth: compact ? '46%' : '50%',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 0.75,
                pl: 0.45,
                pr: 0.9,
                py: 0.4,
                borderRadius: '11px',
                textTransform: 'none',
                color: 'text.primary',
                justifyContent: 'flex-start',
                '&:hover': { bgcolor: 'var(--bt-overlay-faint)' },
              }}
            >
              <Box
                sx={{
                  width: 28,
                  height: 28,
                  borderRadius: '8px',
                  display: 'grid',
                  placeItems: 'center',
                  flexShrink: 0,
                  bgcolor: kindMeta.bg,
                  color: kindMeta.color,
                }}
                aria-hidden
              >
                <KindIcon size={16} weight="duotone" />
              </Box>
              <Box sx={{ minWidth: 0, textAlign: 'left' }}>
                <Box
                  title={titleText}
                  sx={{
                    fontSize: '0.84rem',
                    fontWeight: 600,
                    lineHeight: 1.15,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {thinking ? statusLabel : titleText}
                </Box>
                {!compact && !thinking && (
                  <Box sx={{ fontSize: '0.6875rem', color: 'text.secondary', lineHeight: 1.15, mt: 0.15 }}>
                    {exporting ? 'Сохраняю…' : `${kindMeta.label} · ${artifacts.length} арт.`}
                  </Box>
                )}
              </Box>
              <CaretDown size={13} weight="bold" style={{ flexShrink: 0, opacity: 0.65 }} />
            </Button>
            <Menu
              anchorEl={artifactMenuEl}
              open={Boolean(artifactMenuEl)}
              onClose={() => setArtifactMenuEl(null)}
              anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
              transformOrigin={{ vertical: 'top', horizontal: 'left' }}
              PaperProps={{
                sx: {
                  bgcolor: 'var(--bt-paper)',
                  backgroundImage: 'none',
                  border: '1px solid var(--bt-line)',
                  borderRadius: '14px',
                  mt: 0.75,
                  minWidth: 264,
                  maxWidth: 'min(340px, 90vw)',
                  maxHeight: 'min(420px, 65dvh)',
                },
              }}
            >
              {artifacts.map((entry) => {
                const entryMeta = KIND_META[entry.kind];
                const EntryIcon = entryMeta.Icon;
                const entryActive =
                  (entry.groupKey === 'server-canvas' && Boolean(source?.url)) ||
                  entry.groupKey === source?.groupKey ||
                  artifactContentKey(entry.source) === sourceKey;
                return (
                  <MenuItem
                    key={entry.groupKey}
                    selected={entryActive}
                    onClick={() => {
                      setArtifactMenuEl(null);
                      onSelectArtifact(entry.source);
                    }}
                    sx={{ minHeight: 48, borderRadius: '10px', mx: 0.5, gap: 1.25 }}
                  >
                    <Box
                      sx={{
                        width: 28,
                        height: 28,
                        borderRadius: '8px',
                        display: 'grid',
                        placeItems: 'center',
                        flexShrink: 0,
                        bgcolor: entryMeta.bg,
                        color: entryMeta.color,
                      }}
                      aria-hidden
                    >
                      <EntryIcon size={16} weight="duotone" />
                    </Box>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Box sx={{ fontSize: '0.84rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {entry.source.name.replace(/\.html?$/i, '')}
                      </Box>
                      <Box sx={{ fontSize: '0.72rem', color: 'text.secondary', display: 'flex', alignItems: 'center', gap: 0.6 }}>
                        <span>{entryMeta.label}</span>
                        {entry.versionCount > 1 && <span>· v1–v{entry.versionCount}</span>}
                      </Box>
                    </Box>
                    {entryActive && <Check size={16} weight="bold" style={{ flexShrink: 0 }} />}
                  </MenuItem>
                );
              })}
            </Menu>
            <Box sx={{ flex: 1, minWidth: 0 }} />
          </>
        ) : (
          <>
            <Box
              sx={{
                width: 30,
                height: 30,
                borderRadius: '9px',
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
                bgcolor: kindMeta.bg,
                color: kindMeta.color,
              }}
              aria-hidden
            >
              <KindIcon size={17} weight="duotone" />
            </Box>

            <Box sx={{ minWidth: 0, flex: '1 1 80px', display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <Box sx={{ minWidth: 0 }}>
                <Box
                  title={titleText}
                  sx={{
                    fontSize: '0.875rem',
                    fontWeight: 600,
                    lineHeight: 1.2,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {thinking ? statusLabel : titleText}
                </Box>
                {!compact && !thinking && (
                  <Box sx={{ fontSize: '0.6875rem', color: 'text.secondary', lineHeight: 1.2, mt: 0.15 }}>
                    {exporting
                      ? 'Сохраняю…'
                      : kind === 'code' && source?.language
                        ? `${kindMeta.label} · ${source.language.toUpperCase()}`
                        : kindMeta.label}
                  </Box>
                )}
              </Box>

              {slideCount > 1 && viewMode === 'preview' && (
                <Box
                  sx={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 0.1,
                    px: 0.25,
                    borderRadius: '999px',
                    bgcolor: 'var(--bt-overlay-faint)',
                    border: '1px solid var(--bt-hairline)',
                    flexShrink: 0,
                  }}
                >
                  <IconButton size="small" onClick={() => goSlide(slideIndex - 1)} disabled={slideIndex <= 0} aria-label="Предыдущий слайд" sx={{ width: 26, height: 26 }}>
                    <CaretLeft size={13} weight="bold" />
                  </IconButton>
                  <Box sx={{ fontVariantNumeric: 'tabular-nums', fontSize: '0.75rem', fontWeight: 500, px: 0.4 }}>
                    {slideIndex + 1}/{slideCount}
                  </Box>
                  <IconButton size="small" onClick={() => goSlide(slideIndex + 1)} disabled={slideIndex >= slideCount - 1} aria-label="Следующий слайд" sx={{ width: 26, height: 26 }}>
                    <CaretRight size={13} weight="bold" />
                  </IconButton>
                </Box>
              )}
            </Box>
          </>
        )}

        {/* Right Controls */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: compact ? 0.25 : 0.5, flexShrink: 0 }}>
          {/* Segmented Preview | Code | Diff Toggle */}
          {(canPreview || versions.length > 1) && (doc || rawDoc) && (
            <Box
              role="group"
              aria-label="Режим просмотра"
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                p: 0.25,
                borderRadius: '999px',
                bgcolor: 'var(--bt-overlay-faint)',
                border: '1px solid var(--bt-hairline)',
              }}
            >
              {canPreview && (
                <Button
                  size="small"
                  aria-pressed={viewMode === 'preview'}
                  onClick={() => setViewMode('preview')}
                  startIcon={!compact ? <Eye size={13} /> : undefined}
                  sx={{
                    minWidth: 0,
                    minHeight: 26,
                    px: compact ? 0.85 : 1.05,
                    py: 0,
                    borderRadius: '999px',
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    textTransform: 'none',
                    color: viewMode === 'preview' ? 'text.primary' : 'text.secondary',
                    bgcolor: viewMode === 'preview' ? 'var(--bt-elevated)' : 'transparent',
                    boxShadow: viewMode === 'preview' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                    '&:hover': { bgcolor: viewMode === 'preview' ? 'var(--bt-elevated)' : 'var(--bt-overlay)' },
                  }}
                >
                  {compact ? <Eye size={15} /> : 'Превью'}
                </Button>
              )}
              <Button
                size="small"
                aria-pressed={viewMode === 'code'}
                onClick={() => setViewMode('code')}
                startIcon={!compact ? <Code size={13} /> : undefined}
                sx={{
                  minWidth: 0,
                  minHeight: 26,
                  px: compact ? 0.85 : 1.05,
                  py: 0,
                  borderRadius: '999px',
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  textTransform: 'none',
                  color: viewMode === 'code' ? 'text.primary' : 'text.secondary',
                  bgcolor: viewMode === 'code' ? 'var(--bt-elevated)' : 'transparent',
                  boxShadow: viewMode === 'code' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                  '&:hover': { bgcolor: viewMode === 'code' ? 'var(--bt-elevated)' : 'var(--bt-overlay)' },
                }}
              >
                {compact ? <Code size={15} /> : 'Код'}
              </Button>
              {versions.length > 1 && (
                <Tooltip title="Что изменилось между версиями">
                  <Button
                    size="small"
                    aria-pressed={viewMode === 'diff'}
                    aria-label="Сравнить версии"
                    onClick={() => setViewMode('diff')}
                    startIcon={!compact ? <GitDiff size={13} /> : undefined}
                    sx={{
                      minWidth: 0,
                      minHeight: 26,
                      px: compact ? 0.85 : 1.05,
                      py: 0,
                      borderRadius: '999px',
                      fontSize: '0.75rem',
                      fontWeight: 600,
                      textTransform: 'none',
                      color: viewMode === 'diff' ? 'text.primary' : 'text.secondary',
                      bgcolor: viewMode === 'diff' ? 'var(--bt-elevated)' : 'transparent',
                      boxShadow: viewMode === 'diff' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                      '&:hover': { bgcolor: viewMode === 'diff' ? 'var(--bt-elevated)' : 'var(--bt-overlay)' },
                    }}
                  >
                    {compact ? <GitDiff size={15} /> : 'Правки'}
                  </Button>
                </Tooltip>
              )}
            </Box>
          )}

          {/* Compact Version Switcher: < v2/3 > */}
          {versions.length > 1 && onVersion && (
            <Box
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                borderRadius: '999px',
                bgcolor: 'var(--bt-overlay-faint)',
                border: '1px solid var(--bt-hairline)',
                px: 0.15,
              }}
            >
              {!compact && (
                <Tooltip title="Предыдущая версия">
                  <span>
                    <IconButton
                      size="small"
                      disabled={thinking || versionIndex <= 0}
                      onClick={() => onVersion(versions[versionIndex - 1])}
                      aria-label="Предыдущая версия"
                      sx={{ width: 26, height: 26 }}
                    >
                      <CaretLeft size={12} weight="bold" />
                    </IconButton>
                  </span>
                </Tooltip>
              )}
              <Button
                size="small"
                disabled={thinking}
                onClick={(e) => setVersionMenuEl(e.currentTarget)}
                aria-label="Выбрать версию"
                aria-haspopup="menu"
                endIcon={<CaretDown size={11} />}
                sx={{
                  minWidth: 0,
                  minHeight: 26,
                  px: 0.75,
                  py: 0,
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  fontVariantNumeric: 'tabular-nums',
                  color: 'text.primary',
                  textTransform: 'none',
                }}
              >
                v{versionIndex + 1}
              </Button>
              {!compact && (
                <Tooltip title="Следующая версия">
                  <span>
                    <IconButton
                      size="small"
                      disabled={thinking || versionIndex >= versions.length - 1}
                      onClick={() => onVersion(versions[versionIndex + 1])}
                      aria-label="Следующая версия"
                      sx={{ width: 26, height: 26 }}
                    >
                      <CaretRight size={12} weight="bold" />
                    </IconButton>
                  </span>
                </Tooltip>
              )}
              <Menu
                anchorEl={versionMenuEl}
                open={Boolean(versionMenuEl)}
                onClose={() => setVersionMenuEl(null)}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                transformOrigin={{ vertical: 'top', horizontal: 'right' }}
                PaperProps={{
                  sx: {
                    bgcolor: 'var(--bt-paper)',
                    backgroundImage: 'none',
                    border: '1px solid var(--bt-line)',
                    borderRadius: '14px',
                    mt: 0.75,
                    minWidth: 210,
                    maxHeight: 'min(340px, 60dvh)',
                  },
                }}
              >
                {versions.map((item, idx) => (
                  <MenuItem
                    key={artifactContentKey(item) || idx}
                    selected={idx === versionIndex}
                    onClick={() => {
                      setVersionMenuEl(null);
                      onVersion(item);
                    }}
                    sx={{ minHeight: 44, borderRadius: '10px', mx: 0.5, gap: 1.5, fontSize: '0.84rem' }}
                  >
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Box sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>Версия {idx + 1}</Box>
                      <Box sx={{ fontSize: '0.72rem', color: 'text.secondary', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {idx === versions.length - 1 ? 'Текущая' : item.name}
                      </Box>
                    </Box>
                    {idx === versionIndex && <Check size={16} weight="bold" />}
                  </MenuItem>
                ))}
              </Menu>
            </Box>
          )}

          {/* Copy */}
          <Tooltip title={copied ? 'Скопировано' : 'Копировать'}>
            <span>
              <IconButton
                size="small"
                disabled={!rawDoc && !doc}
                onClick={() => void handleCopy()}
                aria-label="Копировать артефакт"
                sx={{ ...navBtnSx, ...(copied && { color: 'var(--bt-success)' }) }}
              >
                {copied ? <Check size={16} weight="bold" /> : <Copy size={16} />}
              </IconButton>
            </span>
          </Tooltip>

          {/* Desktop/Mobile viewport toggle (HTML pages only) */}
          {!compact && (kind === 'html') && viewMode === 'preview' && !useStage && (
            <Tooltip title={mobileFrame ? 'Ширина десктопа' : 'Ширина телефона'}>
              <IconButton
                size="small"
                onClick={() => setMobileFrame((v) => !v)}
                aria-label="Переключить ширину предпросмотра"
                sx={{ ...navBtnSx, ...(mobileFrame && { bgcolor: 'var(--bt-glow)', color: 'primary.main' }) }}
              >
                {mobileFrame ? <Monitor size={16} /> : <DeviceMobile size={16} />}
              </IconButton>
            </Tooltip>
          )}

          {/* Download Menu */}
          <Tooltip title="Скачать">
            <span>
              <IconButton
                size="small"
                onClick={(e) => setMenuEl(e.currentTarget)}
                disabled={(!doc && !rawDoc) || Boolean(exporting)}
                aria-label="Скачать артефакт"
                aria-haspopup="menu"
                sx={navBtnSx}
              >
                {exporting ? <CircularProgress size={14} thickness={5} /> : <DownloadSimple size={16} />}
              </IconButton>
            </span>
          </Tooltip>
          <Menu
            anchorEl={menuEl}
            open={Boolean(menuEl)}
            onClose={() => setMenuEl(null)}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
            PaperProps={{
              sx: {
                bgcolor: 'var(--bt-paper)',
                backgroundImage: 'none',
                border: '1px solid var(--bt-line)',
                borderRadius: '14px',
                mt: 0.75,
                minWidth: 168,
              },
            }}
          >
            {downloadOptions.map((item) => (
              <MenuItem
                key={item.id}
                onClick={() => void handleDownload(item.id)}
                sx={{ fontSize: '0.84rem', minHeight: 40, borderRadius: '8px', mx: 0.5 }}
              >
                {item.label}
              </MenuItem>
            ))}
          </Menu>

          {/* Expand/Collapse split pane */}
          {!compact && onToggleExpand && (
            <Tooltip title={expanded ? 'Вернуть чат' : 'Развернуть'}>
              <IconButton
                size="small"
                onClick={onToggleExpand}
                aria-label={expanded ? 'Вернуть чат' : 'Развернуть холст'}
                sx={navBtnSx}
              >
                {expanded ? <ArrowsInSimple size={16} /> : <ArrowsOutSimple size={16} />}
              </IconButton>
            </Tooltip>
          )}

          {/* Fullscreen */}
          {!compact && (
            <Tooltip title="На весь экран">
              <span>
                <IconButton size="small" onClick={() => void fullscreen()} disabled={!doc && !rawDoc} aria-label="На весь экран" sx={navBtnSx}>
                  <ArrowsOut size={16} />
                </IconButton>
              </span>
            </Tooltip>
          )}

          {/* Close */}
          {onClose && (
            <Tooltip title="Закрыть холст">
              <IconButton size="small" onClick={onClose} aria-label="Закрыть холст" sx={navBtnSx}>
                <X size={17} />
              </IconButton>
            </Tooltip>
          )}
        </Box>
      </Box>

      {/* Main Artifact Stage */}
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          p: mobileFrame && !compact && viewMode === 'preview' && kind === 'html' ? { xs: 1.5, md: 2.5 } : 0,
          bgcolor: 'var(--bt-surface)',
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        {loadError && (
          <Box role="alert" sx={{ m: 'auto', p: 3, maxWidth: 360, textAlign: 'center' }}>
            <Box sx={{ mb: 1.5, color: 'text.secondary' }}>{loadError}</Box>
            <Button variant="outlined" onClick={() => setReload((v) => v + 1)}>
              Повторить загрузку
            </Button>
          </Box>
        )}

        {loading && (
          <Box role="status" sx={{ m: 'auto', display: 'flex', alignItems: 'center', gap: 1.5, color: 'text.secondary' }}>
            <CircularProgress size={18} />
            Открываем артефакт…
          </Box>
        )}

        {empty && (
          <Box sx={{ m: 'auto', p: 3, maxWidth: 360, textAlign: 'center' }}>
            <Box
              sx={{
                width: 48,
                height: 48,
                borderRadius: '16px',
                mx: 'auto',
                mb: 2,
                display: 'grid',
                placeItems: 'center',
                bgcolor: 'var(--bt-glow)',
                color: 'primary.main',
              }}
            >
              <Sparkle size={24} weight="duotone" />
            </Box>
            <Box sx={{ fontSize: '1.125rem', fontWeight: 600, mb: 0.75 }}>Интерактивный холст</Box>
            <Box sx={{ color: 'text.secondary', fontSize: '0.875rem', lineHeight: 1.55 }}>
              Здесь открываются HTML-прототипы, схемы Mermaid, SVG-графика, код и документы с версиями и точечными правками.
            </Box>
          </Box>
        )}

        {!empty && !loading && !loadError && (
          <Box
            ref={stageRef}
            sx={{
              width: mobileFrame && !useStage && kind === 'html' && viewMode === 'preview' ? { xs: '100%', md: 396 } : '100%',
              maxWidth: '100%',
              height: '100%',
              borderRadius: mobileFrame && !useStage && kind === 'html' && viewMode === 'preview' ? '26px' : 0,
              border: mobileFrame && !useStage && kind === 'html' && viewMode === 'preview' ? '1px solid var(--bt-line)' : 'none',
              overflow: 'hidden',
              boxShadow: mobileFrame && !useStage && kind === 'html' && viewMode === 'preview' ? 'var(--bt-shadow)' : 'none',
              bgcolor: viewMode === 'code' || viewMode === 'diff' ? 'var(--bt-panel)' : 'var(--bt-paper)',
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'width 220ms cubic-bezier(0.23, 1, 0.32, 1), border-radius 220ms cubic-bezier(0.23, 1, 0.32, 1)',
            }}
          >
            {/* DIFF VIEW */}
            {viewMode === 'diff' && versions.length > 1 && (
              <Box sx={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0, bgcolor: 'var(--bt-panel)' }}>
                <Box
                  sx={{
                    flexShrink: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 1,
                    px: { xs: 1.5, md: 2 },
                    py: 0.9,
                    borderBottom: '1px solid var(--bt-hairline)',
                    bgcolor: 'var(--bt-overlay-faint)',
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
                    {versions.length > 2 ? (
                      <>
                        <Button
                          size="small"
                          onClick={(e) => setDiffMenuEl(e.currentTarget)}
                          endIcon={<CaretDown size={11} />}
                          aria-label="Выбрать базовую версию"
                          sx={{
                            minHeight: 26,
                            px: 1,
                            py: 0,
                            borderRadius: '999px',
                            fontSize: '0.78rem',
                            fontWeight: 600,
                            fontVariantNumeric: 'tabular-nums',
                            color: 'text.primary',
                            bgcolor: 'var(--bt-elevated)',
                            border: '1px solid var(--bt-hairline)',
                            textTransform: 'none',
                          }}
                        >
                          v{compareFromIdx + 1}
                        </Button>
                        <Menu
                          anchorEl={diffMenuEl}
                          open={Boolean(diffMenuEl)}
                          onClose={() => setDiffMenuEl(null)}
                          PaperProps={{
                            sx: {
                              bgcolor: 'var(--bt-paper)',
                              backgroundImage: 'none',
                              border: '1px solid var(--bt-line)',
                              borderRadius: '12px',
                              minWidth: 130,
                            },
                          }}
                        >
                          {versions.map((_, idx) =>
                            idx === compareToIdx ? null : (
                              <MenuItem
                                key={idx}
                                selected={idx === compareFromIdx}
                                onClick={() => {
                                  setDiffMenuEl(null);
                                  setDiffBaseIdx(idx);
                                }}
                                sx={{ fontSize: '0.82rem', minHeight: 36, borderRadius: '8px', mx: 0.5, fontVariantNumeric: 'tabular-nums' }}
                              >
                                Версия {idx + 1}
                              </MenuItem>
                            ),
                          )}
                        </Menu>
                      </>
                    ) : (
                      <Box sx={{ fontSize: '0.8125rem', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                        v{compareFromIdx + 1}
                      </Box>
                    )}
                    <Box component="span" sx={{ color: 'text.secondary', fontSize: '0.8rem' }}>→</Box>
                    <Box sx={{ fontSize: '0.8125rem', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                      v{compareToIdx + 1}
                    </Box>
                    {diffResult && (
                      <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, ml: 0.5 }}>
                        <Box
                          component="span"
                          sx={{
                            px: 0.75,
                            py: 0.15,
                            borderRadius: '999px',
                            fontSize: '0.72rem',
                            fontWeight: 600,
                            fontVariantNumeric: 'tabular-nums',
                            bgcolor: 'rgba(16, 185, 129, 0.14)',
                            color: isDark ? '#34d399' : '#059669',
                          }}
                        >
                          +{diffResult.added}
                        </Box>
                        <Box
                          component="span"
                          sx={{
                            px: 0.75,
                            py: 0.15,
                            borderRadius: '999px',
                            fontSize: '0.72rem',
                            fontWeight: 600,
                            fontVariantNumeric: 'tabular-nums',
                            bgcolor: 'rgba(239, 68, 68, 0.14)',
                            color: isDark ? '#f87171' : '#dc2626',
                          }}
                        >
                          −{diffResult.removed}
                        </Box>
                      </Box>
                    )}
                  </Box>
                  <Button
                    size="small"
                    onClick={() => setDiffOnlyChanges((v) => !v)}
                    sx={{
                      minHeight: 26,
                      px: 1.1,
                      py: 0,
                      borderRadius: '999px',
                      fontSize: '0.75rem',
                      fontWeight: 500,
                      textTransform: 'none',
                      color: 'text.secondary',
                      bgcolor: 'var(--bt-elevated)',
                      border: '1px solid var(--bt-hairline)',
                    }}
                  >
                    {diffOnlyChanges ? 'Весь файл' : 'Только правки'}
                  </Button>
                </Box>

                <Box
                  sx={{
                    flex: 1,
                    minHeight: 0,
                    overflow: 'auto',
                    WebkitOverflowScrolling: 'touch',
                    pb: onEdit ? 13 : 4,
                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                    fontSize: '0.8rem',
                    lineHeight: 1.55,
                  }}
                >
                  {diffTextsState.loading && (
                    <Box sx={{ p: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1.25, color: 'text.secondary', fontFamily: 'inherit' }}>
                      <CircularProgress size={16} />
                      Сравниваем версии…
                    </Box>
                  )}
                  {diffTextsState.error && (
                    <Box sx={{ p: 4, textAlign: 'center', color: 'var(--bt-danger)' }}>
                      {diffTextsState.error}
                    </Box>
                  )}
                  {diffResult?.identical && (
                    <Box sx={{ p: 5, textAlign: 'center', color: 'text.secondary' }}>
                      Версии v{compareFromIdx + 1} и v{compareToIdx + 1} полностью совпадают.
                    </Box>
                  )}
                  {diffResult && !diffResult.identical && (
                    <Box sx={{ minWidth: 'max-content', width: '100%' }}>
                      {diffItems.map((item, idx) => {
                        if (item.type === 'skip') {
                          return (
                            <Box
                              key={`skip-${idx}`}
                              sx={{
                                px: 2,
                                py: 0.45,
                                fontSize: '0.72rem',
                                color: 'text.secondary',
                                bgcolor: 'var(--bt-overlay-faint)',
                                borderTop: '1px solid var(--bt-hairline)',
                                borderBottom: '1px solid var(--bt-hairline)',
                                userSelect: 'none',
                              }}
                            >
                              … {item.count} строк без изменений
                            </Box>
                          );
                        }
                        const isAdd = item.type === 'added';
                        const isRem = item.type === 'removed';
                        return (
                          <Box
                            key={`${idx}-${item.oldLine ?? ''}-${item.newLine ?? ''}`}
                            sx={{
                              display: 'grid',
                              gridTemplateColumns: '42px 42px 20px 1fr',
                              alignItems: 'stretch',
                              bgcolor: isAdd
                                ? isDark ? 'rgba(16, 185, 129, 0.14)' : 'rgba(16, 185, 129, 0.11)'
                                : isRem
                                  ? isDark ? 'rgba(239, 68, 68, 0.15)' : 'rgba(239, 68, 68, 0.10)'
                                  : 'transparent',
                            }}
                          >
                            <Box
                              sx={{
                                px: 0.75,
                                textAlign: 'right',
                                color: 'text.disabled',
                                fontSize: '0.72rem',
                                fontVariantNumeric: 'tabular-nums',
                                userSelect: 'none',
                              }}
                            >
                              {item.oldLine ?? ''}
                            </Box>
                            <Box
                              sx={{
                                px: 0.75,
                                textAlign: 'right',
                                color: 'text.disabled',
                                fontSize: '0.72rem',
                                fontVariantNumeric: 'tabular-nums',
                                userSelect: 'none',
                              }}
                            >
                              {item.newLine ?? ''}
                            </Box>
                            <Box
                              sx={{
                                textAlign: 'center',
                                fontWeight: 700,
                                userSelect: 'none',
                                color: isAdd
                                  ? isDark ? '#34d399' : '#059669'
                                  : isRem
                                    ? isDark ? '#f87171' : '#dc2626'
                                    : 'text.disabled',
                              }}
                            >
                              {isAdd ? '+' : isRem ? '−' : ' '}
                            </Box>
                            <Box
                              component="span"
                              sx={{
                                whiteSpace: 'pre',
                                pr: 2.5,
                                color: 'text.primary',
                              }}
                            >
                              {item.text || ' '}
                            </Box>
                          </Box>
                        );
                      })}
                    </Box>
                  )}
                </Box>
              </Box>
            )}

            {/* CODE VIEW */}
            {viewMode === 'code' && (
              <Box
                ref={textViewportRef}
                sx={{
                  width: '100%',
                  height: '100%',
                  overflow: 'auto',
                  WebkitOverflowScrolling: 'touch',
                  p: { xs: 2, md: 3 },
                  pb: onEdit ? 13 : 4,
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                  fontSize: '0.84rem',
                  lineHeight: 1.6,
                  userSelect: 'text',
                  '& pre': { m: 0, bgcolor: 'transparent', overflow: 'visible' },
                  '& .hljs': { background: 'transparent', padding: 0, color: 'inherit' },
                }}
              >
                <ReactMarkdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={REHYPE_PLUGINS}>
                  {`\`\`\`${source?.language || (kind === 'mermaid' ? 'mermaid' : kind === 'svg' ? 'xml' : kind === 'markdown' ? 'markdown' : 'html')}\n${rawDoc || doc}\n\`\`\``}
                </ReactMarkdown>
              </Box>
            )}

            {/* HTML / SLIDES PREVIEW */}
            {viewMode === 'preview' && (kind === 'html' || kind === 'slides') && doc && (
              useStage ? (
                <Box
                  sx={{
                    width: STAGE_W * stageScale,
                    height: STAGE_H * stageScale,
                    position: 'relative',
                    overflow: 'hidden',
                    flexShrink: 0,
                    bgcolor: 'var(--bt-paper)',
                    borderRadius: '10px',
                    boxShadow: 'var(--bt-shadow)',
                  }}
                >
                  <iframe
                    ref={iframeRef}
                    title="Холст"
                    sandbox="allow-scripts allow-downloads"
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: STAGE_W,
                      height: STAGE_H,
                      border: 0,
                      transform: `scale(${stageScale})`,
                      transformOrigin: '0 0',
                      background: 'var(--bt-paper)',
                    }}
                  />
                </Box>
              ) : (
                <iframe
                  ref={iframeRef}
                  title="Холст"
                  sandbox="allow-scripts allow-downloads"
                  style={{
                    width: '100%',
                    height: '100%',
                    border: 0,
                    background: 'var(--bt-paper)',
                    contain: 'strict',
                  }}
                />
              )
            )}

            {/* MERMAID PREVIEW */}
            {viewMode === 'preview' && kind === 'mermaid' && (
              <Box sx={{ width: '100%', height: '100%', pb: onEdit ? 10 : 0 }}>
                <MermaidView
                  code={rawDoc}
                  onSvgReady={(svg) => {
                    renderedMermaidSvgRef.current = svg;
                  }}
                />
              </Box>
            )}

            {/* SVG PREVIEW (sandboxed iframe so scripts inside untrusted SVGs never run in host origin) */}
            {viewMode === 'preview' && kind === 'svg' && (
              <Box sx={{ position: 'relative', width: '100%', height: '100%', overflow: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'center', p: 2, pb: onEdit ? 12 : 2 }}>
                <Box
                  sx={{
                    width: `${Math.round(svgZoom * 100)}%`,
                    height: `${Math.round(svgZoom * 100)}%`,
                    minWidth: 'min(100%, 320px)',
                    minHeight: 280,
                    maxWidth: svgZoom > 1 ? 'none' : '100%',
                    maxHeight: svgZoom > 1 ? 'none' : '100%',
                    borderRadius: '16px',
                    border: '1px solid var(--bt-hairline)',
                    overflow: 'hidden',
                    bgcolor: 'var(--bt-paper)',
                    boxShadow: 'var(--bt-shadow)',
                  }}
                >
                  <iframe
                    title="SVG предпросмотр"
                    sandbox=""
                    srcDoc={buildSvgSrcDoc(rawDoc, isDark)}
                    style={{ width: '100%', height: '100%', border: 0, display: 'block' }}
                  />
                </Box>
                <Box
                  sx={{
                    position: 'absolute',
                    top: 12,
                    right: 12,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 0.25,
                    p: 0.35,
                    borderRadius: '999px',
                    bgcolor: 'var(--bt-elevated)',
                    border: '1px solid var(--bt-line)',
                    boxShadow: 'var(--bt-shadow)',
                  }}
                >
                  <IconButton size="small" aria-label="Уменьшить SVG" disabled={svgZoom <= 0.5} onClick={() => setSvgZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))} sx={{ width: 28, height: 28 }}>
                    <MagnifyingGlassMinus size={14} />
                  </IconButton>
                  <Button size="small" onClick={() => setSvgZoom(1)} sx={{ minWidth: 44, minHeight: 26, fontSize: '0.75rem', fontVariantNumeric: 'tabular-nums', color: 'text.secondary' }}>
                    {Math.round(svgZoom * 100)}%
                  </Button>
                  <IconButton size="small" aria-label="Увеличить SVG" disabled={svgZoom >= 2} onClick={() => setSvgZoom((z) => Math.min(2, Number((z + 0.25).toFixed(2))))} sx={{ width: 28, height: 28 }}>
                    <MagnifyingGlassPlus size={14} />
                  </IconButton>
                </Box>
              </Box>
            )}

            {/* MARKDOWN PREVIEW */}
            {viewMode === 'preview' && kind === 'markdown' && (
              <Box
                ref={textViewportRef}
                sx={{
                  width: '100%',
                  height: '100%',
                  overflow: 'auto',
                  WebkitOverflowScrolling: 'touch',
                  px: { xs: 2.5, md: 5 },
                  py: { xs: 3, md: 4 },
                  pb: onEdit ? 14 : 6,
                  userSelect: 'text',
                }}
              >
                <Box
                  sx={{
                    maxWidth: 720,
                    mx: 'auto',
                    fontSize: '0.95rem',
                    lineHeight: 1.7,
                    color: 'text.primary',
                    '& h1': { fontSize: '1.65rem', fontWeight: 700, mt: 0, mb: 1.5, letterSpacing: '-0.02em' },
                    '& h2': { fontSize: '1.3rem', fontWeight: 650, mt: 2.5, mb: 1, letterSpacing: '-0.015em' },
                    '& h3': { fontSize: '1.08rem', fontWeight: 600, mt: 2, mb: 0.75 },
                    '& p': { my: 1 },
                    '& ul, & ol': { pl: 2.5, my: 1 },
                    '& li': { my: 0.35 },
                    '& table': { width: '100%', borderCollapse: 'collapse', my: 1.5, fontSize: '0.875rem' },
                    '& th, & td': { border: '1px solid var(--bt-hairline)', px: 1.25, py: 0.75, textAlign: 'left' },
                    '& th': { bgcolor: 'var(--bt-overlay-faint)', fontWeight: 600 },
                    '& blockquote': { m: '12px 0', px: 2, py: 1, borderRadius: '10px', bgcolor: 'var(--bt-overlay-faint)', color: 'text.secondary' },
                    '& code': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace', fontSize: '0.85em', bgcolor: 'var(--bt-overlay-faint)', px: 0.6, py: 0.15, borderRadius: '6px' },
                    '& pre': { bgcolor: 'var(--bt-panel)', border: '1px solid var(--bt-hairline)', borderRadius: '12px', p: 1.75, overflow: 'auto', my: 1.5 },
                    '& pre code': { bgcolor: 'transparent', p: 0 },
                  }}
                >
                  <ReactMarkdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={REHYPE_PLUGINS}>
                    {rawDoc}
                  </ReactMarkdown>
                </Box>
              </Box>
            )}

            {/* THINKING OVERLAY */}
            {thinking && (
              <Box
                sx={{
                  position: 'absolute',
                  ...(doc || rawDoc
                    ? { left: 16, right: 16, bottom: onEdit ? 84 : 16, display: 'flex', justifyContent: 'center' }
                    : { inset: 0, display: 'grid', placeItems: 'center', px: 2 }),
                  pointerEvents: 'none',
                  zIndex: 5,
                }}
              >
                <Box
                  data-liquid="artifact-pill"
                  sx={{
                    width: 'min(360px, 100%)',
                    px: 2.25,
                    py: 1.75,
                    borderRadius: '18px',
                    bgcolor: 'var(--bt-elevated)',
                    border: '1px solid var(--bt-line)',
                    boxShadow: 'var(--bt-shadow)',
                    pointerEvents: 'auto',
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                    <CircularProgress size={12} thickness={5} />
                    <Box sx={{ fontSize: '0.7rem', letterSpacing: '0.14em', textTransform: 'uppercase', color: 'text.secondary', fontWeight: 600 }}>
                      Обновляю артефакт
                    </Box>
                  </Box>
                  <ActivityFeed statusText={statusText || 'Думаю'} />
                </Box>
              </Box>
            )}
          </Box>
        )}

        {exportError && (
          <Box
            role="alert"
            sx={{
              position: 'absolute',
              bottom: onEdit ? 84 : 16,
              left: '50%',
              transform: 'translateX(-50%)',
              px: 1.75,
              py: 0.75,
              borderRadius: '999px',
              bgcolor: 'var(--bt-elevated)',
              border: '1px solid var(--bt-line)',
              color: 'var(--bt-danger)',
              fontSize: '0.8125rem',
              maxWidth: 'min(420px, 92%)',
              textAlign: 'center',
              boxShadow: 'var(--bt-shadow)',
              zIndex: 6,
            }}
          >
            {exportError}
          </Box>
        )}

        {/* Floating Bottom Quick-Edit + Edit Pill */}
        {(doc || rawDoc) && onEdit && (
          <Box
            sx={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              px: { xs: 1.25, sm: 2 },
              pb: compact ? 'max(10px, env(safe-area-inset-bottom))' : 1.75,
              pt: 3,
              background: 'linear-gradient(180deg, transparent 0%, var(--bt-fade) 42%, var(--bt-fade-solid) 100%)',
              pointerEvents: 'none',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 0.85,
              zIndex: 4,
            }}
          >
            {/* Older version chip */}
            {!isLatest && (
              <Box
                data-liquid="artifact-pill"
                sx={{
                  pointerEvents: 'auto',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 1,
                  px: 1.25,
                  py: 0.4,
                  borderRadius: '999px',
                  bgcolor: 'var(--bt-elevated)',
                  border: '1px solid var(--bt-line)',
                  boxShadow: 'var(--bt-shadow)',
                  fontSize: '0.78rem',
                  color: 'text.secondary',
                }}
              >
                <span>Просмотр v{versionIndex + 1}</span>
                <Button
                  size="small"
                  onClick={() => onVersion?.(versions[versions.length - 1])}
                  sx={{ minHeight: 24, px: 0.9, py: 0, borderRadius: '999px', fontSize: '0.75rem', fontWeight: 600 }}
                >
                  К последней
                </Button>
              </Box>
            )}

            {/* Selection Quick-Edit Toolbar */}
            {selection && (
              <Box
                data-liquid="artifact-pill"
                role="toolbar"
                aria-label="Быстрые правки выделенного фрагмента"
                sx={{
                  pointerEvents: 'auto',
                  width: 'min(640px, 100%)',
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 0.6,
                  px: 1,
                  py: 0.65,
                  borderRadius: '16px',
                  bgcolor: 'var(--bt-elevated)',
                  border: '1px solid var(--bt-line)',
                  boxShadow: 'var(--bt-shadow)',
                }}
              >
                <Box
                  sx={{
                    flex: '1 1 130px',
                    minWidth: 0,
                    px: 0.75,
                    fontSize: '0.75rem',
                    color: 'text.secondary',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  title={selection.text || selection.tag}
                >
                  «{selection.text || selection.tag}»
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.4, flexWrap: 'wrap' }}>
                  <Button
                    size="small"
                    disabled={thinking}
                    onClick={() => triggerQuickEdit('simplify')}
                    sx={{
                      minHeight: 28,
                      px: 1.1,
                      borderRadius: '999px',
                      fontSize: '0.75rem',
                      fontWeight: 600,
                      textTransform: 'none',
                      color: 'text.primary',
                      bgcolor: 'var(--bt-overlay-faint)',
                      border: '1px solid var(--bt-hairline)',
                      '&:hover': { bgcolor: 'var(--bt-glow)', borderColor: 'primary.main' },
                    }}
                  >
                    Упростить
                  </Button>
                  <Button
                    size="small"
                    disabled={thinking}
                    onClick={() => triggerQuickEdit('rewrite')}
                    sx={{
                      minHeight: 28,
                      px: 1.1,
                      borderRadius: '999px',
                      fontSize: '0.75rem',
                      fontWeight: 600,
                      textTransform: 'none',
                      color: 'text.primary',
                      bgcolor: 'var(--bt-overlay-faint)',
                      border: '1px solid var(--bt-hairline)',
                      '&:hover': { bgcolor: 'var(--bt-glow)', borderColor: 'primary.main' },
                    }}
                  >
                    Переписать
                  </Button>
                  <Button
                    size="small"
                    disabled={thinking}
                    onClick={() => triggerQuickEdit('verify-numbers')}
                    sx={{
                      minHeight: 28,
                      px: 1.1,
                      borderRadius: '999px',
                      fontSize: '0.75rem',
                      fontWeight: 600,
                      textTransform: 'none',
                      color: 'text.primary',
                      bgcolor: 'var(--bt-overlay-faint)',
                      border: '1px solid var(--bt-hairline)',
                      '&:hover': { bgcolor: 'var(--bt-glow)', borderColor: 'primary.main' },
                    }}
                  >
                    Проверить цифры
                  </Button>
                  <IconButton
                    size="small"
                    aria-label="Снять выделение"
                    onClick={clearSelection}
                    sx={{ width: 26, height: 26, color: 'text.secondary' }}
                  >
                    <X size={14} />
                  </IconButton>
                </Box>
              </Box>
            )}

            {/* Main Single-Row Floating Input Pill */}
            <Box
              component="form"
              data-liquid="artifact-pill"
              onSubmit={submitCustomEdit}
              sx={{
                pointerEvents: 'auto',
                width: 'min(640px, 100%)',
                display: 'flex',
                alignItems: 'center',
                gap: 0.75,
                pl: canSelectElement ? 0.65 : 1.75,
                pr: 0.65,
                py: 0.55,
                borderRadius: '999px',
                bgcolor: 'var(--bt-elevated)',
                border: '1px solid var(--bt-line)',
                boxShadow: 'var(--bt-shadow)',
                transition: 'border-color 140ms ease-out, box-shadow 140ms ease-out',
                '&:focus-within': {
                  borderColor: 'primary.main',
                  boxShadow: '0 0 0 3px var(--bt-glow-strong), var(--bt-shadow)',
                },
              }}
            >
              {canSelectElement && (
                <Tooltip title={selecting ? 'Выйти из режима выбора блока' : 'Выбрать блок в макете'}>
                  <IconButton
                    size="small"
                    disabled={thinking}
                    aria-pressed={selecting}
                    aria-label={selecting ? 'Завершить выбор блока' : 'Выбрать блок в макете'}
                    onClick={() => {
                      const next = !selecting;
                      setSelecting(next);
                      if (!next) setSelection(null);
                      iframeRef.current?.contentWindow?.postMessage({ type: 'bt-select-mode', enabled: next }, '*');
                    }}
                    sx={{
                      width: 34,
                      height: 34,
                      borderRadius: '999px',
                      flexShrink: 0,
                      color: selecting ? 'primary.contrastText' : 'text.secondary',
                      bgcolor: selecting ? 'primary.main' : 'transparent',
                      '&:hover': { bgcolor: selecting ? 'primary.dark' : 'var(--bt-overlay-faint)' },
                    }}
                  >
                    <CursorClick size={17} weight={selecting ? 'fill' : 'regular'} />
                  </IconButton>
                </Tooltip>
              )}
              <Box
                component="input"
                type="text"
                value={change}
                disabled={thinking}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setChange(e.target.value)}
                placeholder={
                  selection
                    ? 'Что изменить в выделенном фрагменте…'
                    : selecting
                      ? 'Нажмите на любой блок выше…'
                      : 'Что изменить в артефакте…'
                }
                aria-label="Что изменить в артефакте?"
                sx={{
                  flex: 1,
                  minWidth: 0,
                  border: 0,
                  outline: 'none',
                  bgcolor: 'transparent',
                  color: 'text.primary',
                  fontSize: '0.875rem',
                  fontFamily: 'inherit',
                  py: 0.7,
                  '&::placeholder': { color: 'text.secondary', opacity: 0.85 },
                }}
              />
              <Tooltip title="Применить правку">
                <span>
                  <IconButton
                    type="submit"
                    disabled={thinking || !change.trim()}
                    aria-label="Применить правку"
                    sx={{
                      width: 34,
                      height: 34,
                      borderRadius: '999px',
                      flexShrink: 0,
                      bgcolor: change.trim() && !thinking ? 'primary.main' : 'var(--bt-overlay-faint)',
                      color: change.trim() && !thinking ? 'primary.contrastText' : 'text.disabled',
                      '&:hover': { bgcolor: change.trim() && !thinking ? 'primary.dark' : 'var(--bt-overlay)' },
                      '&.Mui-disabled': { bgcolor: 'var(--bt-overlay-faint)', color: 'text.disabled' },
                    }}
                  >
                    <PaperPlaneTilt size={16} weight="fill" />
                  </IconButton>
                </span>
              </Tooltip>
            </Box>
          </Box>
        )}
      </Box>
    </Box>
  );
}

export function isHtmlAttachment(name?: string, url?: string, mime?: string) {
  if ((mime || '').includes('text/html')) return true;
  return /\.html?$/i.test(name || '') || /\.html?(?:\?|$)/i.test(url || '');
}

export function findStudioCanvas(
  messages: Array<{
    role?: string;
    attachment?: {
      name?: string;
      url?: string;
      mime_type?: string;
      canvas?: boolean;
      files?: Array<{ name?: string; url?: string; mime_type?: string; canvas?: boolean }>;
    };
    file?: PendingCanvasFile;
  }>,
): StudioCanvasSource | null {
  for (const message of [...messages].reverse()) {
    if (message.role && message.role !== 'assistant') continue;
    const attachment = message.attachment;
    if (attachment) {
      const items = [attachment, ...(attachment.files || [])];
      for (const item of items) {
        if (!isHtmlAttachment(item.name, item.url, item.mime_type) && !item.canvas) continue;
        if (item.url) return { url: item.url, name: item.name || 'maket.html' };
      }
    }
    const file = message.file;
    if (!file) continue;
    const htmlName = isHtmlAttachment(file.filename) || Boolean(file.canvas);
    if (!htmlName && !isHtmlAttachment(undefined, file.url)) continue;
    if (file.url) return { url: file.url, name: file.filename || 'maket.html' };
    const html = decodeHtmlFile(file.data || '');
    if (html) return { html, name: file.filename };
  }
  return null;
}

export function studioCanvasVersions(messages: Parameters<typeof findStudioCanvas>[0]): StudioCanvasSource[] {
  const result: StudioCanvasSource[] = [];
  const seen = new Set<string>();
  for (const message of messages) {
    const source = findStudioCanvas([message]);
    if (!source) continue;
    const key = source.url || source.html || '';
    if (!seen.has(key)) {
      seen.add(key);
      result.push(source);
    }
  }
  return result;
}
