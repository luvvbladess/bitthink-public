import { Widget } from './Widget';
import { createContext, isValidElement, memo, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Box, Button, Drawer, IconButton, Menu, MenuItem, TextField, Tooltip, useMediaQuery } from '@mui/material';
import { ArrowsClockwise, BookmarkSimple, Copy, Check, FlowArrow, ListBullets, PencilSimple, SlidersHorizontal, SpeakerHigh, Sparkle, SquareHalf, StopCircle, TextAlignLeft, X } from '@phosphor-icons/react';
import { useCanvasNavigation } from './CanvasNavigation';
import { canOpenCodeOnCanvas, inferArtifactTitle, kindFromLanguage, normalizeGroupKey } from './artifactExtractor';
import { MermaidView } from './MermaidView';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { downloadBlob } from '@/api/client';
import { DocumentAttachment, AttachmentInfo } from './DocumentAttachment';
import { canPreviewDocument } from '@/features/editor/DocumentPreview';
import { UserAvatar } from '@/components/UserAvatar';
import { BrandIcon } from '@/components/BrandMark';
import { BRAND_NAME } from '@/brand';
import { ChatImage } from './ChatImage';
import { CLARIFY_ACK, isClarifyReply, partialResultNote, splitSearch } from './clarify';
import { modeSwitchFromSearch } from './modeSwitch';
import { ModeSwitchCard } from './ModeSwitchCard';
import { parseSources } from './sources';
import { SourcesCountButton } from './SourcesPanel';
import { ReasoningTrace, SearchItem } from './ReasoningTrace';
import { normalizeMarkdown } from './markdownText';
import { isReplyText, useReplySnapshot, useRevealShown } from './replyReveal';
import { MarkdownResultTable } from './ResultTable';
import { resultReferences, type ProjectResultRef } from './projectResultLinks';
import { EvidenceLink, type ProjectCitation } from './EvidenceLink';
import { AnswerCallout, AnswerCard, AnswerCheckbox, AnswerGallery, AnswerPoll } from './RichAnswer';
import { displayResultRequest, type ResultTarget } from './ResultVersions';
import { AnswerUsage } from './AnswerUsage';
import { AnswerFeedback } from './AnswerFeedback';
import { copyableAnswer, parseAnswerCard, remarkAnswerCallouts, safeCardUrl, type AnswerGalleryData, type AnswerPollData } from './richAnswerData';
import '@/theme/highlight.css';

/** Module-level on purpose: a component created inside render is a new type on every
 *  render, React remounts it, and a table loses its horizontal scroll position. */
/** A price or a count must not break across lines: "59 315 ₽" stays in one piece. */
function keepNumbersTogether(node: ReactNode): ReactNode {
  if (typeof node === 'string') {
    return node.replace(/(\d) (?=\d{3}(?!\d))/g, '$1 ').replace(/(\d) (?=[₽$€%])/g, '$1 ');
  }
  if (Array.isArray(node)) return node.map(keepNumbersTogether);
  return node;
}

function MarkdownCell({ children, style }: { children?: ReactNode; style?: CSSProperties }) {
  return <td style={style}>{keepNumbersTogether(children)}</td>;
}

interface Props {
  feedbackTarget?: { conversationId: string; messageId: number };
  role: 'user' | 'assistant';
  content: string;
  file?: { filename: string; data: string; url?: string; canvas?: boolean };
  attachment?: AttachmentInfo;
  onRemoveAttachment?: () => void;
  reasoning?: string;
  search?: SearchItem[];
  isLastAssistant?: boolean;
  onRegenerate?: () => void;
  onEdit?: (newContent: string) => void;
  sourcesActive?: boolean;
  onOpenSources?: () => void;
  onEditResult?: (result: ProjectResultRef) => void;
  onOpenResult?: (target: ResultTarget, edit: boolean) => void;
  onOpenProjectCitation?: (citation: ProjectCitation) => void;
  onEditImage?: (url: string) => void;
  onAcceptMode?: (model: string) => void | Promise<unknown>;
  onBranch?: (text: string) => void;
  onPollDraft?: (text: string) => void;
  onQuickRefine?: (prompt: string) => void;
  bookmarked?: boolean;
  onToggleBookmark?: () => void;
  people?: boolean;
  author?: { name: string; avatar_url?: string | null } | null;
  mine?: boolean;
  /** The newest assistant message. If it is the reply that is arriving, its text is typed out. */
  revealTarget?: boolean;
  /** Phones have no hover: only the newest message of each side keeps its action buttons on screen. */
  touchActions?: boolean;
}

const ALLOWED_IMAGE_DATA_URI = /^data:image\/(png|jpe?g|gif|webp);base64,/i;

function sanitizeUrl(url: string, key: string): string {
  if (ALLOWED_IMAGE_DATA_URI.test(url)) return url;
  if (key === 'src') return safeCardUrl(url, true) || '';
  if (/^https?:\/\//i.test(url)) return url;
  if (/^mailto:/i.test(url)) return url;
  if (url.startsWith('#') && !/\.(xlsx|xls|csv|docx|pdf|zip)(\?|$)/i.test(url)) return url;
  if (url.startsWith('/uploads/')) return url;
  return '';
}

const DOWNLOAD_MIME: Record<string, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
  zip: 'application/zip',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

function downloadFile(filename: string, data: string) {
  const byteChars = atob(data);
  const byteNumbers = new Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) byteNumbers[i] = byteChars.charCodeAt(i);
  const ext = (filename.split('.').pop() || '').toLowerCase();
  const blob = new Blob([new Uint8Array(byteNumbers)], {
    type: DOWNLOAD_MIME[ext] || 'application/octet-stream',
  });
  downloadBlob(blob, filename || 'file');
}

function liveHtml(filename: string, data: string): string | undefined {
  if (!/\.html?$/i.test(filename) || !data) return undefined;
  try { return new TextDecoder().decode(Uint8Array.from(atob(data), char => char.charCodeAt(0))); }
  catch { return undefined; }
}

async function copyToClipboard(text: string) {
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

function speakableText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' блок кода. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 8000);
}

/** ChatGPT/Claude-style code block: language label + open-on-canvas + copy button above the
 * highlighted code. Overrides ReactMarkdown's default bare <pre><code>. */
function CodeBlock({ children, allowCanvas = false }: { children?: React.ReactNode; allowCanvas?: boolean }) {
  const preRef = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  const [wrapped, setWrapped] = useState(false);
  const openCanvas = useCanvasNavigation();

  const codeEl = Array.isArray(children) ? children[0] : children;
  const className: string = (codeEl as any)?.props?.className || '';
  const lang = /language-([\w+\-.]+)/.exec(className)?.[1] || '';
  const rawText = useMemo(() => textOf(children).replace(/\s+$/, ''), [children]);
  const showOpenCanvas = Boolean(allowCanvas && openCanvas && canOpenCodeOnCanvas(lang, rawText));

  const handleOpenCanvas = () => {
    if (!openCanvas) return;
    const kind = kindFromLanguage(lang, rawText);
    if (!kind) return;
    const name = inferArtifactTitle(lang, rawText);
    const groupKey = normalizeGroupKey(kind, name, lang);
    openCanvas({
      name,
      kind,
      language: lang || (kind === 'html' || kind === 'slides' ? 'html' : kind),
      content: rawText,
      html: kind === 'html' || kind === 'slides' ? rawText : undefined,
      groupKey,
    });
  };

  const handleCopy = async () => {
    try {
      await copyToClipboard(preRef.current?.textContent || rawText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Copy failed silently.
    }
  };

  return (
    <Box
      sx={{
        my: 1.5,
        maxWidth: '100%',
        borderRadius: '14px',
        border: '1px solid var(--bt-hairline)',
        boxShadow: '0 2px 10px rgba(0, 0, 0, 0.06)',
        bgcolor: 'var(--bt-panel)',
      }}
    >
      <Box
        sx={{
          position: 'sticky',
          top: 0,
          zIndex: 2,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1,
          px: 1.5,
          py: 0.5,
          borderTopLeftRadius: '13px',
          borderTopRightRadius: '13px',
          bgcolor: 'var(--bt-elevated)',
          borderBottom: '1px solid var(--bt-hairline)',
        }}
      >
        <Box
          component="span"
          sx={{
            fontSize: '0.75rem',
            fontWeight: 500,
            letterSpacing: '0.02em',
            color: 'text.muted',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
          }}
        >
          {lang || 'code'}
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <Button
            size="small"
            onClick={() => setWrapped(w => !w)}
            aria-label={wrapped ? 'Отключить перенос строк' : 'Включить перенос строк'}
            aria-pressed={wrapped}
            startIcon={<TextAlignLeft size={14} />}
            sx={{
              minWidth: 0,
              minHeight: { xs: 34, sm: 28 },
              px: 1,
              py: 0.25,
              borderRadius: '8px',
              fontSize: '0.75rem',
              fontWeight: 500,
              textTransform: 'none',
              color: wrapped ? 'primary.main' : 'text.secondary',
              bgcolor: wrapped ? 'var(--bt-glow)' : 'transparent',
              transition: 'color 160ms ease-out, background-color 160ms ease-out, transform 140ms cubic-bezier(0.23, 1, 0.32, 1)',
              '&:hover': { bgcolor: wrapped ? 'var(--bt-glow-strong)' : 'var(--bt-overlay)', color: wrapped ? 'primary.main' : 'text.primary' },
              '&:active': { transform: 'scale(0.95)' },
              '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:active': { transform: 'none' } },
            }}
          >
            Перенос
          </Button>
          {showOpenCanvas && (
            <Button
              size="small"
              onClick={handleOpenCanvas}
              aria-label="Открыть на холсте"
              startIcon={<SquareHalf size={14} weight="duotone" />}
              sx={{
                minWidth: 0,
                minHeight: { xs: 34, sm: 28 },
                px: 1,
                py: 0.25,
                borderRadius: '8px',
                fontSize: '0.75rem',
                fontWeight: 500,
                textTransform: 'none',
                color: 'primary.main',
                transition: 'background-color 160ms ease-out, transform 140ms cubic-bezier(0.23, 1, 0.32, 1)',
                '&:hover': { bgcolor: 'var(--bt-glow)' },
                '&:active': { transform: 'scale(0.95)' },
              }}
            >
              На холст
            </Button>
          )}
          <Button
            size="small"
            onClick={handleCopy}
            aria-label="Скопировать код"
            startIcon={copied ? <Check size={14} weight="bold" /> : <Copy size={14} />}
            sx={{
              minWidth: 0,
              minHeight: { xs: 34, sm: 28 },
              px: 1,
              py: 0.25,
              borderRadius: '8px',
              fontSize: '0.75rem',
              fontWeight: 500,
              textTransform: 'none',
              color: copied ? 'var(--bt-success)' : 'text.secondary',
              transition: 'color 160ms ease-out, background-color 160ms ease-out, transform 140ms cubic-bezier(0.23, 1, 0.32, 1)',
              '&:hover': { bgcolor: 'var(--bt-overlay)', color: copied ? 'var(--bt-success)' : 'text.primary' },
              '&:active': { transform: 'scale(0.95)' },
              '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:active': { transform: 'none' } },
            }}
          >
            {copied ? 'Скопировано' : 'Копировать'}
          </Button>
        </Box>
      </Box>
      <Box
        component="pre"
        ref={preRef}
        sx={{
          m: 0,
          bgcolor: 'transparent',
          color: 'text.primary',
          p: 2,
          pt: 1.5,
          overflow: 'auto',
          WebkitOverflowScrolling: 'touch',
          fontSize: '0.875rem',
          whiteSpace: wrapped ? 'pre-wrap' : 'pre',
          wordBreak: wrapped ? 'break-word' : 'normal',
          '& .hljs': { background: 'transparent', padding: 0, color: 'inherit' },
        }}
      >
        {children}
      </Box>
    </Box>
  );
}

const HIGHLIGHT = [rehypeHighlight];
const NO_PLUGINS: never[] = [];
const TypingMarkdown = createContext(false);
const PollDraftContext = createContext<Props['onPollDraft']>(undefined);
const SummaryTableContext = createContext(false);

function RichQuoteBlock(props: Parameters<typeof AnswerCallout>[0]) {
  const onDraft = useContext(PollDraftContext);
  const typing = useContext(TypingMarkdown);
  const poll = props.node?.properties?.['data-answer-poll'];
  const gallery = props.node?.properties?.['data-answer-gallery'];
  if (!typing && typeof poll === 'string') return <AnswerPoll key={poll} poll={JSON.parse(poll) as AnswerPollData} onDraft={onDraft} />;
  if (!typing && typeof gallery === 'string') return <AnswerGallery gallery={JSON.parse(gallery) as AnswerGalleryData} />;
  if (props.node?.properties?.['data-callout'] === 'summary') {
    return <SummaryTableContext.Provider value><AnswerCallout {...props} /></SummaryTableContext.Provider>;
  }
  return <AnswerCallout {...props} />;
}

function RichTable({ children }: { children?: ReactNode }) {
  const compact = useContext(SummaryTableContext);
  if (!compact) return <MarkdownResultTable>{children}</MarkdownResultTable>;
  return <Box sx={{
    overflowX: 'auto', '& table': { width: '100%', border: 0 }, '& th, & td': { px: 0, py: .6 },
    '& th:last-child:not(:first-child), & td:last-child:not(:first-child)': { textAlign: 'right', pl: 1.5 },
  }}><table>{children}</table></Box>;
}

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return isValidElement<{ children?: ReactNode }>(node) ? textOf(node.props.children) : '';
}

function InlineMermaidCard({ code }: { code: string }) {
  const openCanvas = useCanvasNavigation();
  const [copied, setCopied] = useState(false);
  const title = useMemo(() => inferArtifactTitle('mermaid', code), [code]);
  const handleOpen = () => {
    openCanvas?.({
      name: title,
      kind: 'mermaid',
      language: 'mermaid',
      content: code,
      groupKey: normalizeGroupKey('mermaid', title, 'mermaid'),
    });
  };
  const handleCopy = async () => {
    try {
      await copyToClipboard(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };
  return (
    <Box
      sx={{
        my: 1.75,
        borderRadius: '16px',
        overflow: 'hidden',
        border: '1px solid var(--bt-hairline)',
        bgcolor: 'var(--bt-panel)',
      }}
    >
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1,
          px: 1.5,
          py: 0.75,
          bgcolor: 'var(--bt-overlay-faint)',
          borderBottom: '1px solid var(--bt-hairline)',
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.9, minWidth: 0 }}>
          <Box
            sx={{
              width: 24,
              height: 24,
              borderRadius: '7px',
              display: 'grid',
              placeItems: 'center',
              bgcolor: 'rgba(139, 92, 246, 0.14)',
              color: '#8b5cf6',
              flexShrink: 0,
            }}
            aria-hidden
          >
            <FlowArrow size={14} weight="duotone" />
          </Box>
          <Box sx={{ fontSize: '0.8125rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {title}
          </Box>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.4, flexShrink: 0 }}>
          {openCanvas && (
            <Button
              size="small"
              onClick={handleOpen}
              startIcon={<SquareHalf size={14} weight="duotone" />}
              sx={{ minHeight: 28, px: 1, borderRadius: '8px', fontSize: '0.75rem', fontWeight: 500, textTransform: 'none', color: 'primary.main' }}
            >
              На холст
            </Button>
          )}
          <Button
            size="small"
            onClick={() => void handleCopy()}
            startIcon={copied ? <Check size={14} weight="bold" /> : <Copy size={14} />}
            sx={{ minHeight: 28, px: 0.9, borderRadius: '8px', fontSize: '0.75rem', fontWeight: 500, textTransform: 'none', color: copied ? 'var(--bt-success)' : 'text.secondary' }}
          >
            {copied ? 'Скопировано' : 'Код'}
          </Button>
        </Box>
      </Box>
      <MermaidView code={code} compact onOpenFull={openCanvas ? handleOpen : undefined} />
    </Box>
  );
}

function RichCodeBlock({ children }: { children?: ReactNode }) {
  const typing = useContext(TypingMarkdown);
  const code = Array.isArray(children) ? children[0] : children;
  const language = isValidElement<{ className?: string }>(code) ? code.props.className : '';
  const langList = language?.split(/\s+/) || [];
  if (langList.includes('language-bitthink-widget')) return typing ? <span>Оформляю…</span> : <Widget text={textOf(children)}/>;
  if (langList.includes('language-bitthink-card')) {
    const text = textOf(children);
    if (typing && !parseAnswerCard(text)) return <Box sx={{ py: 1, fontSize: '.875rem', color: 'text.secondary' }}>Оформляю карточку…</Box>;
    return <AnswerCard text={text} />;
  }
  if (langList.includes('language-mermaid')) {
    const text = textOf(children).replace(/\s+$/, '');
    if (typing) return <Box sx={{ py: 1, fontSize: '.875rem', color: 'text.secondary' }}>Строю схему…</Box>;
    return <InlineMermaidCard code={text} />;
  }
  return <CodeBlock allowCanvas={!typing}>{children}</CodeBlock>;
}

type MdNode = { type: string; value?: string; children?: MdNode[] };

/** A single newline is a line break in a chat ("two lines" must show as two lines), not a space. */
function softBreaks() {
  const walk = (node: MdNode) => {
    if (!node.children) return;
    node.children = node.children.flatMap((child): MdNode[] => {
      if (child.type !== 'text' || !child.value?.includes('\n')) {
        walk(child);
        return [child];
      }
      return child.value
        .split('\n')
        .flatMap((part, index): MdNode[] =>
          index ? [{ type: 'break' }, { type: 'text', value: part }] : [{ type: 'text', value: part }],
        );
    });
  };
  return walk;
}

const REMARK = [remarkGfm, remarkAnswerCallouts, softBreaks];
const PLAIN_REMARK = [remarkGfm, softBreaks];

function Markdown({ text, components, highlight = true, rich = true }: { text: string; components: Components; highlight?: boolean; rich?: boolean }) {
  return (
    <TypingMarkdown.Provider value={!highlight}><ReactMarkdown remarkPlugins={rich ? REMARK : PLAIN_REMARK} rehypePlugins={highlight ? HIGHLIGHT : NO_PLUGINS} urlTransform={sanitizeUrl} components={components}>
      {text}
    </ReactMarkdown></TypingMarkdown.Provider>
  );
}

/** The one place that follows the typing at ~30 fps; the rest of the chat does not re-render with it. */
function RevealedMarkdown({ full, components }: { full: string; components: Components }) {
  const shown = useRevealShown();
  const typing = shown < full.length;
  // Code is coloured once the text is complete: highlighting on every step is the costliest part of re-parsing.
  return <Markdown text={typing ? full.slice(0, shown) : full} components={components} highlight={!typing} />;
}

function AnswerSections({ headings }: { headings: HTMLHeadingElement[] }) {
  const [open, setOpen] = useState(false);
  const target = useRef<HTMLHeadingElement | null>(null);
  const mobile = useMediaQuery('(max-width:899.95px)');
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const jump = () => {
    const heading = target.current;
    target.current = null;
    if (!heading?.isConnected) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    const scroller = heading.closest<HTMLElement>('[data-chat-scroll]');
    if (scroller) scroller.scrollTo({
      top: scroller.scrollTop + heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 80,
      behavior: reduced ? 'instant' : 'smooth',
    });
  };
  const topLevel = Math.min(...headings.map(heading => Number(heading.tagName[1])));
  return <>
    <Button size="small" startIcon={<ListBullets size={18} />} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} sx={{ minHeight: 44, px: 1, mb: .75, color: 'text.secondary' }}>Разделы</Button>
    <Drawer anchor={mobile ? 'bottom' : 'right'} open={open} onClose={() => setOpen(false)}
      transitionDuration={reduced ? 0 : undefined} SlideProps={{ onExited: jump }} PaperProps={{
        role: 'dialog', 'aria-label': 'Разделы ответа', 'aria-modal': true,
        sx: { width: { xs: '100%', md: 360 }, maxWidth: '100%', maxHeight: { xs: 'min(70dvh, 560px)', md: '100%' }, bgcolor: 'background.paper', backgroundImage: 'none', borderRadius: { xs: '20px 20px 0 0', md: 0 }, px: 2, pt: 1, pb: 'max(12px, env(safe-area-inset-bottom))' },
      }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pl: 1, fontWeight: 600 }}>Разделы ответа
        <IconButton aria-label="Закрыть разделы" onClick={() => setOpen(false)} sx={{ width: 44, height: 44 }}><X size={18} /></IconButton>
      </Box>
      <Box component="nav" aria-label="Оглавление ответа" sx={{ minHeight: 0, overflowY: 'auto' }}>
        {headings.map((heading, index) => <Button key={index} fullWidth color="inherit" onClick={() => { target.current = heading; setOpen(false); }}
          sx={{ minHeight: 44, justifyContent: 'flex-start', pl: 1 + (Number(heading.tagName[1]) - topLevel), textAlign: 'left', overflowWrap: 'anywhere' }}>
          {heading.textContent?.trim()}
        </Button>)}
      </Box>
    </Drawer>
  </>;
}

const ChatMessageView = memo(function ChatMessageView({
  feedbackTarget,
  role,
  content,
  file,
  attachment,
  onRemoveAttachment,
  reasoning,
  search,
  isLastAssistant,
  onRegenerate,
  onEdit,
  sourcesActive,
  onOpenSources,
  onOpenProjectCitation,
  onEditResult,
  onOpenResult,
  onEditImage,
  onAcceptMode,
  onBranch,
  onPollDraft,
  onQuickRefine,
  bookmarked = false,
  onToggleBookmark,
  people = false,
  author,
  mine = false,
  revealTarget = false,
  touchActions = false,
}: Props) {
  const isUser = role === 'user';
  const alignEnd = people ? isUser && mine : isUser;
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [refineAnchor, setRefineAnchor] = useState<HTMLElement | null>(null);
  const [editing, setEditing] = useState(false);
  const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  useEffect(() => () => {
    if (speaking && ttsSupported) window.speechSynthesis.cancel();
  }, [speaking, ttsSupported]);
  const [editValue, setEditValue] = useState(content);
  const parsedSources = useMemo(() => parseSources(splitSearch(search).sources), [search]);
  const editableResults = useMemo(() => resultReferences(search), [search]);
  const modeSwitch = !isUser ? modeSwitchFromSearch(search) : null;
  // Stable between renders (scrolling re-renders the list): see MarkdownTable.
  const mdComponents = useMemo(
    () =>
      ({
        pre: isUser ? CodeBlock : RichCodeBlock,
        blockquote: isUser ? 'blockquote' : RichQuoteBlock,
        input: isUser ? 'input' : AnswerCheckbox,
        table: RichTable,
        td: MarkdownCell,
        p: ({ node, children }) => node?.children.some(child => child.type === 'element' && child.tagName === 'img')
          ? <div>{children}</div> : <p>{children}</p>,
        a: ({ href, children }) => <EvidenceLink href={href} sources={parsedSources} onProject={onOpenProjectCitation}>{children}</EvidenceLink>,
        img: ({ src, alt }: { src?: string | Blob; alt?: string }) =>
          typeof src === 'string' && src ? (
            <ChatImage
              src={src}
              alt={alt}
              onEdit={src.startsWith('/uploads/') && onEditImage ? () => onEditImage(src) : undefined}
            />
          ) : null,
      }) as Components,
    [onEditImage, parsedSources, onOpenProjectCitation, isUser],
  );
  const isAttachedImage = !isUser && attachment?.type === 'image' && attachment.url && content.trim().endsWith(`(${attachment.url})`);
  const visibleContent = isUser && isClarifyReply(content) ? CLARIFY_ACK : isAttachedImage ? '' : isUser ? displayResultRequest(content) : content;
  // A reply can carry several files (Pilot writes a set of documents); every one
  // gets its own card. Only the first one used to be drawn.
  const attachmentItems: AttachmentInfo[] = attachment ? (attachment.files?.length ? attachment.files : [attachment]) : [];
  // An upload's message text is just the file name; a reply's text is the answer
  // itself and belongs above its files.
  const trimmedContent = (visibleContent || '').trim();
  const textBesideFiles = Boolean(trimmedContent) && !attachmentItems.some((item) => item.name === trimmedContent);
  // Typed on the cleaned text, so the source list cut off at the end never flashes mid-reply.
  const cleanContent = useMemo(() => normalizeMarkdown(visibleContent, isUser ? 'user' : 'assistant'), [visibleContent, isUser]);
  const reply = useReplySnapshot(revealTarget && !isUser);
  const revealing = revealTarget && !isUser && isReplyText(cleanContent, reply);
  const typing = revealing && reply.typing;
  const partialResult = !isUser && !typing ? partialResultNote(search) : undefined;
  const answerBody = useRef<HTMLDivElement>(null);
  const [headings, setHeadings] = useState<HTMLHeadingElement[]>([]);
  useEffect(() => {
    if (isUser || typing || !answerBody.current) return;
    const nodes = Array.from(answerBody.current.querySelectorAll<HTMLHeadingElement>(':scope > h1, :scope > h2, :scope > h3, :scope > h4'))
      .filter(heading => Boolean(heading.textContent?.trim()));
    setHeadings(nodes.length >= 3 ? nodes : []);
  }, [isUser, cleanContent, typing]);

  const handleCopy = async () => {
    try {
      await copyToClipboard(isUser ? visibleContent : copyableAnswer(visibleContent));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Copy failed silently.
    }
  };

  const handleSpeak = () => {
    if (!ttsSupported) return;
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const plain = speakableText(copyableAnswer(visibleContent));
    if (!plain) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(plain);
    utterance.lang = /[а-яё]/i.test(plain) ? 'ru-RU' : 'en-US';
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };

  const startEdit = () => {
    setEditValue(content);
    setEditing(true);
  };

  const saveEdit = () => {
    const trimmed = editValue.trim();
    setEditing(false);
    if (trimmed && trimmed !== content) onEdit?.(trimmed);
  };

  const resultAction = (name: string, edit: boolean) => {
    if (!isUser && feedbackTarget && onOpenResult) onOpenResult({ ...feedbackTarget, name }, edit);
  };
  const resultButtons = (name: string) => !isUser && feedbackTarget && onOpenResult && <Box sx={{ display: 'flex', gap: .5, flexWrap: 'wrap' }}>
    <Button size="small" sx={{ minHeight: 44 }} onClick={() => resultAction(name, true)}>Попросить правку</Button>
    <Button size="small" sx={{ minHeight: 44, color: 'text.secondary' }} onClick={() => resultAction(name, false)}>Версии</Button>
  </Box>;
  const attachments = <>
      {attachmentItems.length > 0 && (
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: alignEnd ? 'flex-end' : 'flex-start',
            gap: 1,
            mt: textBesideFiles && !editing ? 1.25 : 0,
            width: '100%',
            minWidth: 0,
          }}
        >
          {attachmentItems.map((item, index) =>
            item.type === 'image' && item.status === 'done' && item.url ? (
              <Box key={`${item.url}-${index}`} sx={{ maxWidth: '100%' }}>
              <ChatImage
                src={item.url}
                alt={item.name}
                onEdit={item.url.startsWith('/uploads/') && onEditImage ? () => onEditImage(item.url!) : undefined}
                onRemove={attachmentItems.length === 1 ? onRemoveAttachment : undefined}
              />
              {!isUser && item.url?.startsWith('/uploads/') && resultButtons(item.name)}
              </Box>
            ) : (
              <DocumentAttachment
                key={`${item.name}-${index}`}
                {...item}
                type={!isUser && /\.html?$/i.test(item.name) ? 'generated' : item.type}
                onRevise={!isUser && feedbackTarget && onOpenResult && item.status === 'done' && item.url?.startsWith('/uploads/') ? () => resultAction(item.name, true) : undefined}
                onVersions={!isUser && feedbackTarget && onOpenResult && item.status === 'done' && item.url?.startsWith('/uploads/') ? () => resultAction(item.name, false) : undefined}
                onRemoveFromContext={attachmentItems.length === 1 ? onRemoveAttachment : undefined}
              />
            ),
          )}
        </Box>
      )}
      {file && canPreviewDocument(file.filename) && !attachmentItems.some(item => item.name === file.filename) && (
        <Box sx={{ mt: 1.25 }}><DocumentAttachment name={file.filename} status="done" type="generated" url={file.url} canvas={file.canvas} previewHtml={liveHtml(file.filename, file.data)} /></Box>
      )}
  </>;

  return (
    <Box
      className="chat-message-row"
      sx={{
        '@media (pointer: coarse)': { '& .MuiIconButton-root': { minWidth: 44, minHeight: 44 } },
        display: 'flex',
        flexDirection: 'column',
        alignItems: alignEnd ? 'flex-end' : 'flex-start',
        width: '100%',
        minWidth: 0,
        // Clip only user bubbles; assistant lists need room for 10.+ markers.
        overflowX: isUser ? 'clip' : 'visible',
        mb: isUser ? 1.5 : 2,
      }}
    >
      {people && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 0.5, flexDirection: alignEnd ? 'row-reverse' : 'row' }}>
          {isUser ? (
            <UserAvatar user={{ first_name: author?.name, avatar_url: author?.avatar_url }} sx={{ width: 28, height: 28, fontSize: '0.8rem' }} />
          ) : (
            <BrandIcon size={28} />
          )}
          <Box component="span" sx={{ fontSize: '0.75rem', fontWeight: 600, color: 'text.secondary' }}>
            {isUser ? (author?.name || 'Участник') : BRAND_NAME}
          </Box>
        </Box>
      )}
      {partialResult && (
        <Box sx={{ mb: 1, display: 'flex', flexWrap: 'wrap', columnGap: 0.75, alignItems: 'baseline',
          color: 'text.secondary', fontSize: '.8125rem' }}>
          <Box component="strong" sx={{ fontWeight: 600, color: 'text.primary' }}>Частичный результат</Box>
          <Box component="span">{partialResult}</Box>
        </Box>
      )}
      {!people && !isUser && (() => {
        const words = !typing ? cleanContent.trim().split(/\s+/).filter(Boolean).length : 0;
        const mins = words >= 180 ? Math.max(1, Math.round(words / 180)) : 0;
        return (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 0.65, width: '100%' }}>
          <Box sx={{
            width: 22,
            height: 22,
            borderRadius: '7px',
            display: 'grid',
            placeItems: 'center',
            bgcolor: 'var(--bt-glow)',
            border: '1px solid var(--bt-line)',
            flexShrink: 0,
          }}>
            <BrandIcon size={13} />
          </Box>
          <Box component="span" sx={{ fontSize: '0.78rem', fontWeight: 600, letterSpacing: '-0.01em', color: 'text.secondary' }}>
            {BRAND_NAME}
          </Box>
          {mins > 0 && (
            <Box component="span" sx={{
              ml: 'auto',
              fontSize: '0.7rem',
              color: 'text.muted',
              fontVariantNumeric: 'tabular-nums',
            }}>
              ~{mins} мин чтения · {words} слов
            </Box>
          )}
        </Box>
        );
      })()}
      {!isUser && <ReasoningTrace reasoning={reasoning} />}
      {!isUser && !typing && headings.length >= 3 && <AnswerSections headings={headings} />}
      {attachment && !textBesideFiles ? null : editing ? (
        <Box sx={{ width: '100%', maxWidth: { xs: '92%', md: '78%' } }}>
          <TextField
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            fullWidth
            multiline
            autoFocus
            minRows={1}
            maxRows={10}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                saveEdit();
              }
              if (e.key === 'Escape') setEditing(false);
            }}
          />
          <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1, mt: 1 }}>
            <IconButton size="small" onClick={() => setEditing(false)} aria-label="Отменить редактирование" sx={{ color: 'text.muted' }}>
              <X size={16} />
            </IconButton>
            <IconButton size="small" onClick={saveEdit} aria-label="Отправить исправленное сообщение" sx={{ color: 'primary.contrastText', bgcolor: 'primary.main', borderRadius: 1, '&:hover': { bgcolor: 'primary.dark' } }}>
              <Check size={16} />
            </IconButton>
          </Box>
        </Box>
      ) : (
        <Box
          ref={answerBody}
          data-liquid={isUser ? 'bubble' : undefined}
          className={typing ? 'bt-typing' : undefined}
          data-clarify-text={!isUser && !typing ? 'true' : undefined}
          aria-busy={typing || undefined}
          sx={{
            minWidth: 0,
            width: isUser ? 'auto' : '100%',
            maxWidth: isUser ? { xs: '88%', md: '70%' } : '100%',
            px: isUser ? 1.85 : 0,
            py: isUser ? 1.15 : 0.25,
            borderRadius: isUser ? '20px 20px 6px 20px' : 0,
            backgroundColor: isUser ? 'background.paper' : 'transparent',
            color: 'text.primary',
            fontSize: isUser ? '0.9375rem' : '1rem',
            fontWeight: 400,
            letterSpacing: 'normal',
            lineHeight: isUser ? 1.5 : 1.72,
            overflowWrap: 'anywhere',
            border: isUser ? '1px solid var(--bt-hairline)' : 'none',
            boxShadow: isUser ? '0 1px 3px rgba(0, 0, 0, 0.05)' : 'none',
            '& p': { m: 0, lineHeight: 'inherit' },
            '& p + p': { mt: 1.35 },
            '& code': {
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
              fontSize: '0.875em',
            },
            '& :not(pre) > code': {
              bgcolor: 'color-mix(in srgb, var(--bt-accent) 8%, var(--bt-overlay-faint))',
              border: '1px solid var(--bt-hairline)',
              px: 0.6,
              py: 0.14,
              borderRadius: '6px',
              fontWeight: 500,
            },
            // Reading rhythm for longer answers: clear heading steps, quiet quotes, no side stripes.
            '& h1, & h2, & h3, & h4': { fontWeight: 600, letterSpacing: '-0.015em', lineHeight: 1.3, color: 'text.primary' },
            '& h1': { fontSize: '1.375rem', fontWeight: 700, mt: 2.75, mb: 1.1 },
            '& h2': { fontSize: '1.15rem', fontWeight: 650, mt: 2.5, mb: 1, pb: 0.55, borderBottom: '1px solid var(--bt-hairline)' },
            '& h3': { fontSize: '1.02rem', fontWeight: 600, mt: 2, mb: 0.65 },
            '& h4': { fontSize: '0.98rem', mt: 1.75, mb: 0.5 },
            '& > :first-child': { mt: 0 },
            '& strong': { fontWeight: 600 },
            '& a': { color: 'primary.light', fontWeight: 500, textDecorationColor: 'var(--bt-line)', textUnderlineOffset: '3px', transition: 'color 140ms ease, text-decoration-color 140ms ease' },
            '& a:hover': { textDecorationColor: 'currentColor' },
            '& blockquote': {
              m: 0,
              my: 1.5,
              px: 2,
              py: 1.25,
              borderRadius: '12px',
              border: '1px solid var(--bt-hairline)',
              bgcolor: 'var(--bt-overlay-faint)',
              color: 'text.secondary',
            },
            '& blockquote > :first-child': { mt: 0 },
            '& blockquote > :last-child': { mb: 0 },
            '& hr': { border: 0, borderTop: '1px solid var(--bt-hairline)', my: 2.5, opacity: 0.7 },
            '& li::marker': { color: 'var(--bt-accent)', fontWeight: 600 },
            '& ul': { pl: 2.5, my: 1.1 },
            // Outside markers + room for two-digit (and short three-digit) numbers.
            '& ol': { pl: 3.5, my: 1.1, listStylePosition: 'outside' },
            '& li': { mb: 0.55 },
            '& li > strong:first-child': { color: 'text.primary' },
            '& .contains-task-list': { listStyle: 'none', pl: 0 },
            '& .task-list-item': { pl: 0 },
            '& li:empty, & li:has(> p:only-child:empty)': { display: 'none' },
            // overflow-wrap:anywhere (set above) shrinks cell min-width to one letter and
            // splits words mid-way. Cells wrap only when a word really cannot fit.
            '& table': {
              width: '100%',
              borderCollapse: 'collapse',
              fontSize: '0.875rem',
              lineHeight: 1.5,
            },
            '& th, & td': {
              borderBottom: '1px solid var(--bt-hairline)',
              px: 1.5,
              py: 1,
              textAlign: 'left',
              verticalAlign: 'top',
              overflowWrap: 'break-word',
              wordBreak: 'normal',
            },
            '& th': { bgcolor: 'var(--bt-overlay-faint)', fontWeight: 600, whiteSpace: 'nowrap' },
            '& tr:last-child td': { borderBottom: 'none' },
            // Typing caret: solid, and only while the text is being laid out. It rides the last text block.
            '&.bt-typing > :is(p, h1, h2, h3, h4):last-child::after, &.bt-typing > :is(ul, ol):last-child > li:last-child::after, &.bt-typing > blockquote:last-child > p:last-child::after': {
              content: '""',
              display: 'inline-block',
              width: '2px',
              height: '1.05em',
              ml: '3px',
              verticalAlign: '-0.17em',
              borderRadius: '1px',
              bgcolor: 'primary.main',
            },
          }}
        >
          <PollDraftContext.Provider value={onPollDraft}>
            {revealing ? (
              <RevealedMarkdown full={reply.full} components={mdComponents} />
            ) : (
              <Markdown text={cleanContent} components={mdComponents} rich={!isUser} />
            )}
          </PollDraftContext.Provider>
          {modeSwitch && onAcceptMode && (
            <ModeSwitchCard suggestion={modeSwitch} onAccept={() => onAcceptMode(modeSwitch.model)} />
          )}
        </Box>
      )}
      {attachments}
      {visibleContent && !editing && (() => {
        const keepVisible = !isUser && isLastAssistant && !typing;
        return (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 0.5,
            mt: 0.5,
            opacity: keepVisible ? 1 : { xs: touchActions ? 1 : 0, md: 0 },
            pointerEvents: keepVisible ? 'auto' : { xs: touchActions ? 'auto' : 'none', md: 'none' },
            transition: 'opacity 160ms cubic-bezier(0.23, 1, 0.32, 1)',
            '.chat-message-row:hover &, .chat-message-row:focus-within &': {
              opacity: 1,
              pointerEvents: 'auto',
            },
          }}
        >
          {isUser ? (
            <>
              <Tooltip title={copied ? 'Скопировано' : 'Скопировать'}>
                <IconButton
                  size="small"
                  onClick={handleCopy}
                  aria-label="Скопировать сообщение"
                  sx={{
                    color: copied ? 'var(--bt-success)' : 'text.muted',
                    borderRadius: '8px',
                    p: { xs: 1.1, md: 0.5 },
                    transition: 'color 160ms ease-out, background-color 160ms ease-out, transform 140ms cubic-bezier(0.23, 1, 0.32, 1)',
                    '&:hover': { color: copied ? 'var(--bt-success)' : 'text.primary', bgcolor: 'var(--bt-overlay)' },
                    '&:active': { transform: 'scale(0.92)' },
                    '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:active': { transform: 'none' } },
                  }}
                >
                  {copied ? <Check size={14} weight="bold" /> : <Copy size={14} />}
                </IconButton>
              </Tooltip>
              {onEdit && !isClarifyReply(content) && (
                <Tooltip title="Изменить">
                  <IconButton
                    size="small"
                    onClick={startEdit}
                    aria-label="Изменить сообщение"
                    className="bt-edit"
                    sx={{
                      color: 'text.muted',
                      borderRadius: '8px',
                      p: { xs: 1.1, md: 0.5 },
                      transition: 'color 160ms ease-out, background-color 160ms ease-out, transform 140ms cubic-bezier(0.23, 1, 0.32, 1)',
                      '&:hover': { color: 'text.primary', bgcolor: 'var(--bt-overlay)' },
                      '&:active': { transform: 'scale(0.92)' },
                      '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:active': { transform: 'none' } },
                    }}
                  >
                    <PencilSimple size={14} />
                  </IconButton>
                </Tooltip>
              )}
            </>
          ) : (
            <>
              <Tooltip title={copied ? 'Скопировано' : 'Скопировать'}>
                <IconButton
                  size="small"
                  onClick={handleCopy}
                  aria-label="Скопировать сообщение"
                  sx={{
                    color: copied ? 'var(--bt-success)' : 'text.muted',
                    borderRadius: '8px',
                    p: { xs: 1.1, md: 0.5 },
                    transition: 'color 160ms ease-out, background-color 160ms ease-out, transform 140ms cubic-bezier(0.23, 1, 0.32, 1)',
                    '&:hover': { color: copied ? 'var(--bt-success)' : 'text.primary', bgcolor: 'var(--bt-overlay)' },
                    '&:active': { transform: 'scale(0.92)' },
                    '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:active': { transform: 'none' } },
                  }}
                >
                  {copied ? <Check size={14} weight="bold" /> : <Copy size={14} />}
                </IconButton>
              </Tooltip>
              {ttsSupported && !typing && (
                <Tooltip title={speaking ? 'Остановить озвучку' : 'Озвучить ответ'}>
                  <IconButton
                    size="small"
                    onClick={handleSpeak}
                    aria-label={speaking ? 'Остановить озвучку' : 'Озвучить ответ'}
                    aria-pressed={speaking}
                    sx={{
                      color: speaking ? 'primary.main' : 'text.muted',
                      bgcolor: speaking ? 'var(--bt-glow)' : 'transparent',
                      borderRadius: '8px',
                      p: { xs: 1.1, md: 0.5 },
                      transition: 'color 160ms ease-out, background-color 160ms ease-out, transform 140ms cubic-bezier(0.23, 1, 0.32, 1)',
                      '&:hover': { color: speaking ? 'primary.main' : 'text.primary', bgcolor: speaking ? 'var(--bt-glow-strong)' : 'var(--bt-overlay)' },
                      '&:active': { transform: 'scale(0.92)' },
                      '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:active': { transform: 'none' } },
                    }}
                  >
                    {speaking ? <StopCircle size={14} weight="fill" /> : <SpeakerHigh size={14} />}
                  </IconButton>
                </Tooltip>
              )}
              {!typing && onToggleBookmark && (
                <Tooltip title={bookmarked ? 'Убрать из закладок' : 'Сохранить в закладки (Ctrl+K)'}>
                  <IconButton
                    size="small"
                    onClick={onToggleBookmark}
                    aria-label={bookmarked ? 'Убрать из закладок' : 'Сохранить в закладки'}
                    aria-pressed={bookmarked}
                    sx={{
                      color: bookmarked ? 'primary.main' : 'text.muted',
                      bgcolor: bookmarked ? 'var(--bt-glow)' : 'transparent',
                      borderRadius: '8px',
                      p: { xs: 1.1, md: 0.5 },
                      transition: 'color 160ms ease-out, background-color 160ms ease-out, transform 140ms cubic-bezier(0.23, 1, 0.32, 1)',
                      '&:hover': { color: bookmarked ? 'primary.main' : 'text.primary', bgcolor: bookmarked ? 'var(--bt-glow-strong)' : 'var(--bt-overlay)' },
                      '&:active': { transform: 'scale(0.92)' },
                      '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:active': { transform: 'none' } },
                    }}
                  >
                    <BookmarkSimple size={14} weight={bookmarked ? 'fill' : 'regular'} />
                  </IconButton>
                </Tooltip>
              )}
              {!typing && isLastAssistant && onRegenerate && !modeSwitch && (
                <Tooltip title="Повторить ответ">
                  <IconButton
                    size="small"
                    onClick={onRegenerate}
                    aria-label="Повторить ответ"
                    sx={{
                      color: 'text.muted',
                      borderRadius: '8px',
                      p: { xs: 1.1, md: 0.5 },
                      transition: 'color 160ms ease-out, background-color 160ms ease-out, transform 140ms cubic-bezier(0.23, 1, 0.32, 1)',
                      '&:hover': { color: 'text.primary', bgcolor: 'var(--bt-overlay)' },
                      '&:active': { transform: 'scale(0.92)' },
                      '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:active': { transform: 'none' } },
                    }}
                  >
                    <ArrowsClockwise size={14} />
                  </IconButton>
                </Tooltip>
              )}
              {!typing && isLastAssistant && onQuickRefine && !modeSwitch && !content.startsWith('❌') && (
                <>
                  <Tooltip title="Уточнить ответ">
                    <IconButton
                      size="small"
                      onClick={(e) => setRefineAnchor(e.currentTarget)}
                      aria-label="Уточнить ответ"
                      aria-haspopup="menu"
                      aria-expanded={Boolean(refineAnchor)}
                      sx={{
                        color: refineAnchor ? 'primary.main' : 'text.muted',
                        bgcolor: refineAnchor ? 'var(--bt-glow)' : 'transparent',
                        borderRadius: '8px',
                        p: { xs: 1.1, md: 0.5 },
                        transition: 'color 160ms ease-out, background-color 160ms ease-out, transform 140ms cubic-bezier(0.23, 1, 0.32, 1)',
                        '&:hover': { color: 'text.primary', bgcolor: 'var(--bt-overlay)' },
                        '&:active': { transform: 'scale(0.92)' },
                        '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:active': { transform: 'none' } },
                      }}
                    >
                      <SlidersHorizontal size={14} />
                    </IconButton>
                  </Tooltip>
                  <Menu
                    anchorEl={refineAnchor}
                    open={Boolean(refineAnchor)}
                    onClose={() => setRefineAnchor(null)}
                    PaperProps={{
                      sx: {
                        borderRadius: '14px',
                        border: '1px solid var(--bt-hairline)',
                        bgcolor: 'var(--bt-panel)',
                        boxShadow: 'var(--bt-shadow-menu)',
                        minWidth: 180,
                        '& .MuiMenuItem-root': { fontSize: '0.84rem', minHeight: 40, borderRadius: '8px', mx: 0.5 },
                      },
                    }}
                  >
                    {[
                      ['Короче', 'Сократи предыдущий ответ в 2–3 раза, оставив только главное.'],
                      ['Подробнее', 'Раскрой предыдущий ответ подробнее с конкретными примерами и деталями.'],
                      ['Проще', 'Объясни предыдущий ответ простыми словами, как новичку, на понятном примере.'],
                      ['В таблицу', 'Оформи ключевую информацию из предыдущего ответа в компактную таблицу.'],
                    ].map(([label, prompt]) => (
                      <MenuItem
                        key={label}
                        onClick={() => {
                          setRefineAnchor(null);
                          onQuickRefine(prompt);
                        }}
                      >
                        {label}
                      </MenuItem>
                    ))}
                  </Menu>
                </>
              )}
              {!typing && <AnswerUsage search={search}
                onBranch={onBranch && !modeSwitch && cleanContent.trim() && !content.startsWith('❌') ? () => onBranch(copyableAnswer(cleanContent)) : undefined}
                onDraft={isLastAssistant && !modeSwitch && content.trim() && !content.startsWith('❌') ? onPollDraft : undefined}
                onDownload={file ? () => downloadFile(file.filename, file.data) : undefined}
                onRegenerate={isLastAssistant && !modeSwitch ? onRegenerate : undefined} />}
              {!typing && feedbackTarget && <AnswerFeedback key={feedbackTarget.messageId} {...feedbackTarget} />}
            </>
          )}
        </Box>
        );
      })()}
      {!isUser && !editing && !typing && onEditResult && editableResults.length > 0 && <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: .75, mt: 1.5, minWidth: 0 }}>
        {editableResults.map(result => <Box key={result.entryId} sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', minWidth: 0 }}>
          <Box sx={{ fontSize: 12, color: 'text.secondary', overflowWrap: 'anywhere' }}>{result.title}</Box>
          <Button size="small" startIcon={<Sparkle size={16} />} onClick={() => onEditResult(result)}>Изменить с ИИ</Button>
        </Box>)}
      </Box>}
      {!isUser && !editing && parsedSources.length > 0 && (
        <Box sx={{ display: 'flex', alignItems: 'center', mt: 0.85 }}>
          <SourcesCountButton count={parsedSources.length} sources={parsedSources} active={sourcesActive} onClick={() => onOpenSources?.()} />
        </Box>
      )}
    </Box>
  );
});

/**
 * The list re-renders on every state change around a reply (sent, answered, saved, refetched).
 * Without this each of those re-parsed the markdown of every message in the chat. The handlers
 * the parent passes are new functions on every render, so the view gets stable ones that call
 * the latest through a ref; only whether a handler exists (it decides which buttons show) is
 * passed down as a prop.
 */
export function ChatMessage(props: Props) {
  const latest = useRef(props);
  latest.current = props;
  const call = useMemo(
    () => ({
      onRemoveAttachment: () => latest.current.onRemoveAttachment?.(),
      onRegenerate: () => latest.current.onRegenerate?.(),
      onEdit: (text: string) => latest.current.onEdit?.(text),
      onOpenSources: () => latest.current.onOpenSources?.(),
      onEditResult: (result: ProjectResultRef) => latest.current.onEditResult?.(result),
      onOpenResult: (target: ResultTarget, edit: boolean) => latest.current.onOpenResult?.(target, edit),
      onOpenProjectCitation: (citation: ProjectCitation) => latest.current.onOpenProjectCitation?.(citation),
      onEditImage: (url: string) => latest.current.onEditImage?.(url),
      onAcceptMode: (model: string) => latest.current.onAcceptMode?.(model),
      onBranch: (text: string) => latest.current.onBranch?.(text),
      onPollDraft: (text: string) => latest.current.onPollDraft?.(text),
      onQuickRefine: (prompt: string) => latest.current.onQuickRefine?.(prompt),
      onToggleBookmark: () => latest.current.onToggleBookmark?.(),
    }),
    [],
  );
  const fbConv = props.feedbackTarget?.conversationId;
  const fbMsg = props.feedbackTarget?.messageId;
  const feedbackTarget = useMemo(
    () => (fbConv && fbMsg ? { conversationId: fbConv, messageId: fbMsg } : undefined),
    [fbConv, fbMsg],
  );
  return (
    <ChatMessageView
      {...props}
      feedbackTarget={feedbackTarget}
      onRemoveAttachment={props.onRemoveAttachment && call.onRemoveAttachment}
      onRegenerate={props.onRegenerate && call.onRegenerate}
      onEdit={props.onEdit && call.onEdit}
      onOpenSources={props.onOpenSources && call.onOpenSources}
      onEditResult={props.onEditResult && call.onEditResult}
      onOpenResult={props.onOpenResult && call.onOpenResult}
      onOpenProjectCitation={props.onOpenProjectCitation && call.onOpenProjectCitation}
      onEditImage={props.onEditImage && call.onEditImage}
      onAcceptMode={props.onAcceptMode && call.onAcceptMode}
      onBranch={props.onBranch && call.onBranch}
      onPollDraft={props.onPollDraft && call.onPollDraft}
      onQuickRefine={props.onQuickRefine && call.onQuickRefine}
      onToggleBookmark={props.onToggleBookmark && call.onToggleBookmark}
    />
  );
}
