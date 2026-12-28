import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type MutableRefObject } from 'react';
import { createPortal } from 'react-dom';
import { Box, Button, IconButton, Tooltip, keyframes } from '@mui/material';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowsLeftRight,
  Bug,
  Calculator,
  Checks,
  Code,
  FlowArrow,
  ListChecks,
  MagnifyingGlass,
  Newspaper,
  Palette,
  Paperclip,
  Sparkle,
  Table,
  Warning,
  type Icon,
} from '@phosphor-icons/react';
import { useAuthStore } from '@/stores/authStore';
import { resultReferences, type ProjectResultRef } from './projectResultLinks';
import { SelectionClarify } from './SelectionClarify';
import { ChatMessage } from './ChatMessage';
import type { ResultTarget } from './ResultVersions';
import type { ProjectCitation } from './EvidenceLink';
import { ActivityFeed } from '@/components/ActivityFeed';
import { AttachmentInfo } from './DocumentAttachment';
import type { SearchItem } from './ReasoningTrace';
import { DialogueRail } from './DialogueRail';
import { type DialogueJumpFn, messageOffset, scrollToQuestion } from './dialogueNav';
import { CHAT_COL, CLARIFY_SCROLL_PAD, COMPOSER_SCROLL_PAD, HEADER_SCROLL_PAD } from './chatColumn';
import { isClarifyMessage, isClarifyReply } from './clarify';
import { CaretDown, CaretUp, Presentation } from '@phosphor-icons/react';
import { useModelsQuery, useSelectModel } from '@/components/ModelSelector';
import { DOCGEN_LABEL, PILOT_LABEL } from '@/constants/modes';
import { BrandMark } from '@/components/BrandMark';
import { followUpChips, followUpMode, type FollowUpIcon } from './followUps';

const FOLLOW_UP_ICONS: Record<FollowUpIcon, Icon> = {
  diagram: FlowArrow,
  table: Table,
  calc: Calculator,
  check: Checks,
  shorten: ListChecks,
  risks: Warning,
  code: Code,
  sparkle: Sparkle,
  search: MagnifyingGlass,
  style: Palette,
};
import { normalizeMarkdown } from './markdownText';
import { isReplyText, useReplySnapshot } from './replyReveal';
import { isOrchestratorProfile } from './conversationMode';
import { useLiquidGlassLens } from '@/theme/LiquidGlassFilters';

function JumpNavPill({
  showUp,
  showDown,
  onUp,
  onDown,
}: {
  showUp: boolean;
  showDown: boolean;
  onUp: () => void;
  onDown: () => void;
}) {
  const jumpPillRef = useRef<HTMLDivElement>(null);
  const { filterNode, lensStyle, pointerProps } = useLiquidGlassLens(jumpPillRef, {
    radius: 20,
    bezel: 12,
    scale: 26,
    blur: 1.6,
  });
  return (
    <>
      {filterNode}
      <Box
        ref={jumpPillRef}
        data-liquid="pill"
        style={lensStyle}
        {...pointerProps}
        sx={{
          display: 'flex',
          flexDirection: 'column',
          border: '1px solid var(--bt-hairline)',
          borderRadius: '999px',
          bgcolor: 'var(--bt-elevated)',
          boxShadow: '0 8px 24px rgba(0, 0, 0, 0.14)',
          overflow: 'hidden',
          transition: 'border-color 160ms ease-out, box-shadow 160ms ease-out',
          '&:hover': {
            borderColor: 'var(--bt-line)',
          },
        }}
      >
        {showUp && (
          <Tooltip title="К вопросу" placement="left" disableTouchListener>
            <IconButton
              size="small"
              onClick={onUp}
              aria-label="К вопросу"
              sx={{
                width: { xs: 42, md: 38 },
                height: { xs: 42, md: 38 },
                borderRadius: 0,
                color: 'text.secondary',
                transition: 'color 150ms ease-out, background-color 150ms ease-out, transform 140ms cubic-bezier(0.23, 1, 0.32, 1)',
                '&:hover': { color: 'text.primary', bgcolor: 'var(--bt-overlay-faint)' },
                '&:active': { transform: 'scale(0.92)' },
                '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:active': { transform: 'none' } },
              }}
            >
              <CaretUp size={18} weight="bold" />
            </IconButton>
          </Tooltip>
        )}
        {showUp && showDown && <Box sx={{ height: '1px', bgcolor: 'var(--bt-hairline)' }} />}
        {showDown && (
          <Tooltip title="К концу ответа" placement="left" disableTouchListener>
            <IconButton
              size="small"
              onClick={onDown}
              aria-label="К концу ответа"
              sx={{
                width: { xs: 42, md: 38 },
                height: { xs: 42, md: 38 },
                borderRadius: 0,
                color: 'text.secondary',
                transition: 'color 150ms ease-out, background-color 150ms ease-out, transform 140ms cubic-bezier(0.23, 1, 0.32, 1)',
                '&:hover': { color: 'text.primary', bgcolor: 'var(--bt-overlay-faint)' },
                '&:active': { transform: 'scale(0.92)' },
                '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:active': { transform: 'none' } },
              }}
            >
              <CaretDown size={18} weight="bold" />
            </IconButton>
          </Tooltip>
        )}
      </Box>
    </>
  );
}

export interface DisplayMessage {
  id: string;
  message_id?: number;
  role: 'user' | 'assistant';
  content: string;
  file?: { filename: string; data: string; url?: string; canvas?: boolean };
  attachment?: AttachmentInfo;
  reasoning?: string;
  search?: SearchItem[];
  author?: { name: string; avatar_url?: string | null } | null;
  mine?: boolean;
}

interface Props {
  hasOlder?: boolean; loadingOlder?: boolean; olderError?: boolean; onLoadOlder?: () => Promise<void>;
  hasNewer?: boolean; onLatest?: () => void;
  focusMessageId?: number;
  onStartScenario?: (prompt: string) => void;
  onOpenResult?: (target: ResultTarget, edit: boolean) => void;
  continueWork?: ReactNode;
  messages: DisplayMessage[];
  thinking: boolean;
  statusText: string;
  liveReasoning?: string;
  onRemoveAttachment?: (messageId: string) => void;
  onRegenerate?: () => void;
  onEditMessage?: (messageId: string, newContent: string) => void;
  onEditImage?: (url: string) => void;
  onSuggestion?: (text: string) => void;
  onEditResult?: (result: ProjectResultRef, selection?: string) => void;
  onBranch?: (text: string) => void;
  onClarifySelection?: (text: string) => void;
  bookmarkedIds?: ReadonlySet<string>;
  onToggleBookmark?: (msg: DisplayMessage) => void;
  hasCanvas?: boolean;
  people?: boolean;
  activeSourceId?: string;
  onOpenSources?: (messageId: string) => void;
  onOpenProjectCitation?: (citation: ProjectCitation) => void;
  clarifyDocked?: boolean;
  jumpRef?: MutableRefObject<DialogueJumpFn | null>;
  splitPane?: boolean;
  /** Empty chat only: a spacer under the heading. The page parks the (single) composer on top of it. */
  composerSlotRef?: (element: HTMLElement | null) => void;
  /** The open conversation: tells a reply that is being typed out which chat it belongs to. */
  convId?: string;
  /** Where the follow-up chips go: a slot in the composer dock, so they never end up under it. */
  chipsHost?: HTMLElement | null;
}

interface Suggestion {
  label: string;
  hint?: string;
  text: string;
  icon?: Icon;
}

const SUGGESTIONS: Suggestion[] = [
  { label: 'Что нового в мире', hint: 'Главное за день со ссылками', text: 'Что главное произошло сегодня в мире? Коротко и по источникам.', icon: Newspaper },
  { label: 'Разобрать документ', hint: 'Выводы, риски и таблица', text: 'Разбери прикреплённый документ: краткое содержание, ключевые выводы и вопросы, требующие внимания.', icon: Paperclip },
  { label: 'Сравнить предложения', hint: 'Цены, условия и плюсы', text: 'Сравни предложения из прикреплённых файлов по цене, условиям и рискам. Сначала уточни, чего не хватает для сравнения.', icon: ArrowsLeftRight },
  { label: 'Найти ошибку в коде', hint: 'Причина, фикс и проверка', text: 'Помоги найти ошибку в куске кода и как её чинить.', icon: Bug },
];

function greeting(name?: string): string {
  const hour = new Date().getHours();
  const hello = hour >= 5 && hour < 12 ? 'Доброе утро' : hour >= 12 && hour < 18 ? 'Добрый день' : hour >= 18 && hour < 23 ? 'Добрый вечер' : 'Доброй ночи';
  return name ? `${hello}, ${name}` : hello;
}

const COMPUTER_SUGGESTIONS: Suggestion[] = [
  { label: 'Место по фото', hint: 'Поиск источника снимка', text: 'По фото найди, где это снято, и открой источники, а не угадывай по виду.', icon: MagnifyingGlass },
  { label: 'Перескажи сайт', hint: 'Коротко и со ссылками', text: 'Зайди на сайт и кратко перескажи главное, со ссылками.', icon: Newspaper },
  { label: 'Подготовить презентацию', hint: 'Слайды по вашей теме', text: 'Создай презентацию. Тема: ', icon: Presentation },
  { label: 'Проверь почту', hint: 'Что требует ответа', text: 'Проверь непрочитанные письма в Gmail и скажи, что требует ответа.', icon: ListChecks },
];

const DOCGEN_SUGGESTIONS: Suggestion[] = [
  { label: 'По шаблону', hint: 'Сохранит структуру Word', text: 'Собери документ по шаблону из прикреплённых файлов. Остальные файлы — база знаний, не меняй структуру шаблона.', icon: Paperclip },
  { label: 'Комплект документов', hint: 'Несколько файлов сразу', text: 'Сделай отдельные документы по каждому шаблону, данные возьми из прикреплённых архивов.', icon: Table },
  { label: 'Большой том', hint: 'Сначала план и согласование', text: 'Собери полный документ по прикреплённым материалам. Перед генерацией покажи план и спроси подтверждение.', icon: ListChecks },
  { label: 'Сравнение и свод', hint: 'Единая таблица итогов', text: 'Собери сводный отчёт и сравнительную таблицу по прикреплённым материалам.', icon: ArrowsLeftRight },
];

const rise = keyframes`
  from { opacity: 0; transform: translateY(7px) }
  to { opacity: 1; transform: none }
`;
const msgEnter = keyframes`
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: translateY(0); }
`;
const starterLabels = ['Новости', 'Документ', 'Сравнить', 'Ошибка в коде'];
const starterColors = ['#41b4dc','#bc92fa','#e99b53','#ec829b'];
const suggestionChipSx = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 0.8,
  textAlign: 'left' as const,
  py: 1,
  px: 1.35,
  border: '1px solid',
  borderColor: 'var(--bt-hairline)',
  borderRadius: '999px',
  bgcolor: 'var(--bt-overlay-faint)',
  color: 'text.secondary',
  font: 'inherit',
  fontSize: '0.8125rem',
  cursor: 'pointer',
  '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
  '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
  boxSizing: 'border-box',
  transition: 'color 0.18s cubic-bezier(0.23, 1, 0.32, 1), border-color 0.18s cubic-bezier(0.23, 1, 0.32, 1), background-color 0.18s cubic-bezier(0.23, 1, 0.32, 1), box-shadow 0.18s cubic-bezier(0.23, 1, 0.32, 1)',
  '&:hover': {
    color: 'text.primary',
    borderColor: 'primary.main',
    bgcolor: 'var(--bt-glow)',
    boxShadow: '0 4px 14px rgba(0, 0, 0, 0.08)',
  },
};

export function ChatWindow({
  hasOlder, loadingOlder, olderError, onLoadOlder, hasNewer, onLatest, onStartScenario, onOpenResult, continueWork, focusMessageId,
  messages,
  thinking,
  statusText,
  liveReasoning,
  onRemoveAttachment,
  onRegenerate,
  onEditMessage,
  onEditImage,
  onSuggestion,
  onBranch,
  onClarifySelection,
  bookmarkedIds,
  onToggleBookmark,
  onEditResult,
  hasCanvas = false,
  people = false,
  activeSourceId,
  onOpenSources,
  onOpenProjectCitation,
  clarifyDocked = false,
  jumpRef,
  splitPane = false,
  composerSlotRef,
  convId,
  chipsHost,
}: Props) {
  const loadOlder = async () => {
    const element = scrollerRef.current;
    const height = element?.scrollHeight || 0;
    const top = element?.scrollTop || 0;
    pinToBottomRef.current = false;
    await onLoadOlder?.();
    requestAnimationFrame(() => { if (element) element.scrollTop = top + element.scrollHeight - height; });
  };
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const pinToBottomRef = useRef(true);
  const appliedFocus = useRef<number>();
  const skipPinUpdateRef = useRef(false);
  const jumpTimer = useRef<number>();
  useEffect(() => () => window.clearTimeout(jumpTimer.current), []);
  const scrollGeometryRef = useRef({ height: 0, viewport: 0 });
  // Editing is locked while a reply is generated. Read through a ref and a CSS class, not a prop:
  // a prop that flips with `thinking` re-renders (and re-parses) every user message twice per turn.
  const thinkingRef = useRef(thinking);
  thinkingRef.current = thinking;
  const reduce = useReducedMotion();
  const user = useAuthStore((s) => s.user);
  const firstName = user?.first_name || undefined;
  const [scrollerNode, setScrollerNode] = useState<HTMLDivElement | null>(null);
  const [arriveId, setArriveId] = useState<string | null>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const visibleMessages = messages.filter((msg) => !isClarifyMessage(msg.search));
  // The reply that is being typed out. Its state lives outside this component (see
  // replyReveal.ts), so the live copy being swapped for the saved message cannot cut it off.
  const reply = useReplySnapshot();
  const newestAssistant = [...visibleMessages].reverse().find((msg) => msg.role === 'assistant');
  // Between `done` and the refetch the saved message is not in the list yet; keep the reply on screen.
  const showGhost =
    Boolean(convId) &&
    reply.convId === convId &&
    reply.typing &&
    !(newestAssistant && isReplyText(normalizeMarkdown(newestAssistant.content), reply));
  const listMessages: DisplayMessage[] = showGhost
    ? [...visibleMessages, { id: 'reply-ghost', role: 'assistant', content: reply.raw }]
    : visibleMessages;
  const questionTicks = useMemo(
    () =>
      visibleMessages
        .filter((msg) => msg.role === 'user' && !isClarifyReply(msg.content) && msg.content.trim())
        .map((msg) => ({ id: msg.id, label: msg.content })),
    [visibleMessages]
  );
  const lastAssistantId = [...listMessages].reverse().find((m) => m.role === 'assistant')?.id;
  const lastUser = [...visibleMessages].reverse().find((m) => m.role === 'user');
  const lastUserId = lastUser?.id;
  const lastUserText = lastUser?.content || '';
  const lastAssistantText = [...listMessages].reverse().find((m) => m.role === 'assistant')?.content || '';
  const { data: models } = useModelsQuery();
  const selectModel = useSelectModel();
  const isComputer = models?.selected === 'director';
  const isDocgen = models?.selected === 'docgen';
  const suggestions = isDocgen
    ? DOCGEN_SUGGESTIONS
    : isComputer
        ? COMPUTER_SUGGESTIONS
        : SUGGESTIONS;
  const suggestionActions = (
    <Box
      role="group"
      aria-label="С чего начать"
      sx={{
        display: 'grid',
        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
        gap: { xs: 1, sm: 1.25 },
        maxWidth: 620,
        mx: 'auto',
      }}
    >
      {suggestions.map((s: Suggestion, i) => {
        const accent = starterColors[i % starterColors.length];
        return (
          <Box
            key={s.label}
            component="button"
            type="button"
            aria-label={s.label}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
              e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
            }}
            onClick={() => {
              const prepareDraft = !isComputer && !isDocgen && onStartScenario;
              if (prepareDraft) prepareDraft(s.text);
              else onSuggestion?.(s.text);
            }}
            sx={{
              position: 'relative',
              overflow: 'hidden',
              display: 'flex',
              alignItems: 'flex-start',
              gap: { xs: 1, sm: 1.25 },
              p: { xs: 1.25, sm: 1.5 },
              minHeight: { xs: 68, sm: 76 },
              borderRadius: '16px',
              border: '1px solid var(--bt-hairline)',
              bgcolor: 'var(--bt-panel)',
              textAlign: 'left',
              font: 'inherit',
              color: 'text.primary',
              cursor: 'pointer',
              boxSizing: 'border-box',
              '&::before': {
                content: '""',
                position: 'absolute',
                inset: 0,
                background: 'radial-gradient(220px circle at var(--mx, 50%) var(--my, 50%), var(--bt-glow-strong), transparent 70%)',
                opacity: 0,
                transition: 'opacity 220ms ease-out',
                pointerEvents: 'none',
              },
              '& > *': { position: 'relative', zIndex: 1 },
              '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
              '@media (prefers-reduced-motion: reduce)': { '&::before': { display: 'none' } },
              '@media (prefers-reduced-motion: no-preference)': {
                animation: `${rise} 320ms cubic-bezier(.2,.8,.2,1) ${70 + i * 45}ms backwards`,
                transition: 'transform 180ms cubic-bezier(0.23, 1, 0.32, 1), border-color 180ms ease-out, background-color 180ms ease-out, box-shadow 180ms ease-out',
                '@media (hover: hover) and (pointer: fine)': {
                  '&:hover': {
                    transform: 'translateY(-2px)',
                    borderColor: 'var(--bt-line)',
                    bgcolor: 'var(--bt-elevated)',
                    boxShadow: '0 8px 22px rgba(0, 0, 0, 0.1)',
                    '&::before': { opacity: 0.75 },
                  },
                },
                '&:active': { transform: 'scale(0.98)' },
              },
            }}
          >
            {s.icon && (
              <Box
                component="span"
                sx={{
                  width: 32,
                  height: 32,
                  borderRadius: '10px',
                  flexShrink: 0,
                  display: 'grid',
                  placeItems: 'center',
                  bgcolor: `color-mix(in srgb, ${accent} 14%, transparent)`,
                  color: accent,
                  'html[data-theme=light] &': { filter: 'brightness(.72)' },
                }}
              >
                <s.icon size={17} weight="duotone" aria-hidden />
              </Box>
            )}
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Box sx={{ fontSize: { xs: '0.8125rem', sm: '0.875rem' }, fontWeight: 600, lineHeight: 1.3, color: 'text.primary' }}>
                {isComputer || isDocgen ? s.label : (
                  <>
                    <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>{s.label}</Box>
                    <Box component="span" sx={{ display: { xs: 'inline', sm: 'none' } }}>{starterLabels[i] || s.label}</Box>
                  </>
                )}
              </Box>
              {s.hint && (
                <Box
                  sx={{
                    mt: 0.35,
                    fontSize: '0.75rem',
                    lineHeight: 1.35,
                    color: 'text.secondary',
                    display: { xs: 'none', sm: 'block' },
                    '@media (min-width: 360px)': { display: 'block' },
                  }}
                >
                  {s.hint}
                </Box>
              )}
            </Box>
          </Box>
        );
      })}
    </Box>
  );
  const nextChips = !thinking && !reply.typing && !clarifyDocked
    ? followUpChips(lastUserText, lastAssistantText, followUpMode(models?.selected), hasCanvas)
    : [];
  const snappedTurnRef = useRef(false);
  const [jump, setJump] = useState({ up: false, down: false });
  // Same value, same state: a growing reply must not re-render the whole chat on every frame.
  const applyJump = (next: { up: boolean; down: boolean }) =>
    setJump((prev) => (prev.up === next.up && prev.down === next.down ? prev : next));

  const scrollToBottom = () => {
    const node = scrollerRef.current;
    if (!node || (!messages.length && !thinking)) return;
    skipPinUpdateRef.current = true;
    pinToBottomRef.current = true;
    node.scrollTop = node.scrollHeight;
    scrollGeometryRef.current = { height: node.scrollHeight, viewport: node.clientHeight };
    requestAnimationFrame(() => {
      node.scrollTop = node.scrollHeight;
      skipPinUpdateRef.current = false;
      const gap = node.scrollHeight - node.scrollTop - node.clientHeight;
      const questionTop = lastUserId ? messageOffset(node, lastUserId) : 0;
      applyJump({
        down: gap > 64,
        up: node.scrollTop > questionTop + 56,
      });
    });
  };

  const measureJump = () => {
    const node = scrollerRef.current;
    if (!node) {
      applyJump({ up: false, down: false });
      return;
    }
    const gap = node.scrollHeight - node.scrollTop - node.clientHeight;
    const questionTop = lastUserId ? messageOffset(node, lastUserId) : 0;
    applyJump({
      down: gap > 64,
      up: node.scrollTop > questionTop + 56,
    });
  };

  const updatePin = () => {
    if (skipPinUpdateRef.current) return;
    const node = scrollerRef.current;
    if (!node) return;
    // Expanding the composer changes padding below the reply. Browser scroll
    // anchoring can emit a scroll event before the resize observer follows it;
    // that layout change must not be mistaken for the reader scrolling away.
    const geometry = scrollGeometryRef.current;
    if (geometry.height === node.scrollHeight && geometry.viewport === node.clientHeight) {
      pinToBottomRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 160;
    }
    measureJump();
  };

  useLayoutEffect(() => {
    if (!thinking) {
      snappedTurnRef.current = false;
      return;
    }
    if (snappedTurnRef.current || !lastUserId) return;
    const node = scrollerRef.current;
    if (!node) return;
    snappedTurnRef.current = true;
    pinToBottomRef.current = false;
    skipPinUpdateRef.current = true;
    scrollToQuestion(node, lastUserId, Boolean(reduce));
    const timer = window.setTimeout(() => {
      skipPinUpdateRef.current = false;
      measureJump();
    }, 80);
    return () => { window.clearTimeout(timer); skipPinUpdateRef.current = false; };
  }, [thinking, lastUserId, reduce]);

  useLayoutEffect(() => {
    if (!messages.length && !thinking) {
      if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
      applyJump({ up: false, down: false });
      return;
    }
    if (focusMessageId) {
      const message = messages.find(item => item.message_id === focusMessageId);
      const node = scrollerRef.current;
      if (message && node && appliedFocus.current !== focusMessageId) {
        appliedFocus.current = focusMessageId;
        pinToBottomRef.current = false;
        scrollToQuestion(node, message.id, true);
        setArriveId(message.id);
      }
      return;
    }
    if (!pinToBottomRef.current) {
      measureJump();
      return;
    }
    scrollToBottom();
  }, [messages, thinking, statusText, liveReasoning, nextChips.length, focusMessageId]);

  useLayoutEffect(() => {
    setScrollerNode(scrollerRef.current);
  }, []);

  // A reply that types itself out grows without `messages` changing, so the scroll
  // arrows and the pinned-to-bottom state follow the column's real height instead.
  const followRef = useRef<() => void>(() => undefined);
  followRef.current = () => {
    const node = scrollerRef.current;
    if (node) scrollGeometryRef.current = { height: node.scrollHeight, viewport: node.clientHeight };
    if (pinToBottomRef.current) scrollToBottom();
    else measureJump();
  };
  useEffect(() => {
    const column = columnRef.current;
    if (!column || typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        followRef.current();
      });
    });
    // Composer growth changes the column's bottom padding, so observe the
    // border box too; content-box measurements miss that extra reserved space.
    observer.observe(column, { box: 'border-box' });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  const jumpToQuestion = useCallback((id: string) => {
    const node = scrollerRef.current;
    if (!node) return;
    pinToBottomRef.current = false;
    skipPinUpdateRef.current = true;
    setArriveId(reduce ? null : id);
    scrollToQuestion(node, id, Boolean(reduce));
    window.clearTimeout(jumpTimer.current);
    jumpTimer.current = window.setTimeout(() => {
      skipPinUpdateRef.current = false;
      setArriveId((current) => (current === id ? null : current));
      const gap = node.scrollHeight - node.scrollTop - node.clientHeight;
      const questionTop = messageOffset(node, id);
      applyJump({
        down: gap > 64,
        up: node.scrollTop > questionTop + 56,
      });
    }, reduce ? 0 : 860);
  }, [reduce]);

  useLayoutEffect(() => {
    if (!jumpRef) return;
    jumpRef.current = jumpToQuestion;
    return () => {
      jumpRef.current = null;
    };
  }, [jumpRef, jumpToQuestion]);

  // On phones, suggestions scroll with the answer instead of covering it.
  const followUps = nextChips.length > 0 && (
    <Box
      key={lastAssistantId}
      sx={{
        display: 'flex',
        gap: 0.75,
        ...(chipsHost ? {} : {
          maskImage: 'linear-gradient(to right, black calc(100% - 24px), transparent)',
          pr: 3,
          scrollSnapType: 'x proximity',
          '& > button': { scrollSnapAlign: 'start' },
        }),
        // Keep suggestions in one horizontally scrollable row.
        flexWrap: 'nowrap',
        overflowX: 'auto',
        scrollbarWidth: 'none',
        '&::-webkit-scrollbar': { display: 'none' },
        pb: 1,
        pl: { xs: 0, sm: 0.5 },
        '@keyframes bt-chips-in': { from: { opacity: 0, transform: 'translateY(4px)' }, to: { opacity: 1, transform: 'none' } },
      }}
    >
      {nextChips.map((chip, index) => {
        const ChipIcon = chip.icon ? FOLLOW_UP_ICONS[chip.icon] : null;
        return (
        <Box
          key={chip.label}
          component="button"
          type="button"
          data-liquid="artifact-pill"
          onClick={() => onSuggestion?.(chip.text)}
          sx={{
            ...suggestionChipSx,
            flexShrink: 0,
            whiteSpace: 'nowrap',
            bgcolor: 'var(--bt-panel)',
            gap: 0.65,
            py: 0.75,
            px: 1.25,
            '@media (prefers-reduced-motion: no-preference)': {
              animation: reduce ? 'none' : `bt-chips-in 220ms cubic-bezier(0.23, 1, 0.32, 1) ${index * 35}ms backwards`,
              transition: 'transform 160ms cubic-bezier(0.23, 1, 0.32, 1), color 180ms cubic-bezier(0.23, 1, 0.32, 1), border-color 180ms cubic-bezier(0.23, 1, 0.32, 1), background-color 180ms cubic-bezier(0.23, 1, 0.32, 1)',
              '@media (hover: hover) and (pointer: fine)': {
                '&:hover': { transform: 'translateY(-1px)' },
              },
              '&:active': { transform: 'scale(0.97)' },
            },
          }}
        >
          {ChipIcon && <ChipIcon size={14} weight="duotone" aria-hidden style={{ opacity: 0.85, flexShrink: 0 }} />}
          <span>{chip.label}</span>
        </Box>
        );
      })}
    </Box>
  );

  return (
    <Box sx={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', position: 'relative' }}>
    <Box
      ref={scrollerRef}
      data-chat-scroll
      className={thinking ? 'bt-generating' : undefined}
      onScroll={updatePin}
      onWheel={(event) => {
        if (event.deltaY < 0) pinToBottomRef.current = false;
      }}
      sx={{
        flex: 1,
        minHeight: 0,
        overflowY: 'auto',
        overflowX: 'hidden',
        overscrollBehavior: 'contain',
        display: 'flex',
        flexDirection: 'column',
        scrollbarWidth: 'thin',
        scrollbarColor: 'var(--bt-overlay-strong) transparent',
        '&::-webkit-scrollbar': { width: 8 },
        '&::-webkit-scrollbar-track': { background: 'transparent' },
        '&::-webkit-scrollbar-thumb': { bgcolor: 'var(--bt-overlay-strong)', borderRadius: 8, border: '2px solid transparent', backgroundClip: 'padding-box' },
        '&::-webkit-scrollbar-button': { display: 'none', width: 0, height: 0 },
        '&.bt-generating .bt-edit': { display: 'none' },
        '@keyframes dialogue-arrive': {
          '0%': { boxShadow: '0 0 0 0 var(--bt-glow-strong)' },
          '35%': { boxShadow: '0 0 0 8px var(--bt-glow)' },
          '100%': { boxShadow: '0 0 0 0 transparent' },
        },
      }}
    >
      <Box ref={columnRef} sx={{
        ...CHAT_COL,
        ...(splitPane ? { maxWidth: '100%', px: { xs: 1.25, sm: 1.75 }, pr: { md: 6 } } : {}),
        pt: HEADER_SCROLL_PAD,
        // Empty desktop chat already reserves the dock in its heading slot.
        // Replies use bottom padding instead, so a growing composer is counted once.
        pb: composerSlotRef && messages.length === 0 && !thinking
          ? 2
          : clarifyDocked
          ? { xs: `var(--bt-composer-h-pad, ${CLARIFY_SCROLL_PAD.xs})`, md: `var(--bt-composer-h-pad, ${CLARIFY_SCROLL_PAD.md})` }
          : { xs: `var(--bt-composer-h-pad, ${COMPOSER_SCROLL_PAD.xs})`, md: `var(--bt-composer-h-pad, ${COMPOSER_SCROLL_PAD.md})` },
        flexGrow: 1,
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
      }}>
        {hasOlder && <Box sx={{ textAlign: 'center', pt: 2 }}><Button disabled={loadingOlder} onClick={() => void loadOlder()}>{loadingOlder ? 'Загружаем…' : olderError ? 'Повторить загрузку предыдущих сообщений' : 'Предыдущие сообщения'}</Button></Box>}
      {hasNewer && <Box sx={{ textAlign: 'center', pt: 1 }}><Button onClick={onLatest}>К последним сообщениям</Button></Box>}
      {messages.length === 0 && !thinking && (
          <Box component="section" aria-labelledby="chat-start-title" sx={{ m: 'auto', width: '100%', py: { xs: 2, sm: 3 },
            '@media (max-height: 640px)': { py: 1, '& .start-brand': { display:'none' }, '& #chat-start-title': {fontSize: 26} },
            '@media (max-height: 460px)': { '& .start-greeting': {display:'none'} },
          }}>
            <motion.div
              initial={reduce ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: reduce ? 0 : 0.35, ease: [0.23, 1, 0.32, 1] }}
            >
              <Box sx={{ mx: 'auto', maxWidth: '36rem', textAlign: 'center' }}>
                <Box className="start-brand" sx={{ mb: 2.5, display: 'flex', justifyContent: 'center', position: 'relative' }}>
                  <Box aria-hidden="true" sx={{
                    position: 'absolute',
                    width: 140,
                    height: 140,
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                    borderRadius: '50%',
                    background: 'radial-gradient(circle, var(--bt-glow-strong) 0%, transparent 72%)',
                    pointerEvents: 'none',
                  }} />
                  <Box sx={{ position: 'relative' }}>
                    <BrandMark variant="empty" />
                  </Box>
                </Box>
                <Box className="start-greeting" sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  px: 1.35,
                  py: 0.4,
                  mb: 1.5,
                  borderRadius: '999px',
                  border: '1px solid var(--bt-hairline)',
                  bgcolor: isComputer || isDocgen ? 'var(--bt-glow)' : 'var(--bt-overlay-faint)',
                  color: isComputer || isDocgen ? 'primary.light' : 'text.secondary',
                  fontSize: '.8125rem',
                  fontWeight: 500,
                }}>
                  {isDocgen ? DOCGEN_LABEL : isComputer ? PILOT_LABEL : greeting(firstName)}
                </Box>
                <Box id="chat-start-title" component="h1" sx={{ fontSize: { xs: 'clamp(1.75rem, 7vw, 2.125rem)', md: '2.75rem' }, fontWeight: 600, letterSpacing: '-0.04em', m: 0, lineHeight: 1.15, textWrap: 'balance' }}>
                  {isDocgen ? 'Что собрать?' : isComputer ? 'Над чем поработаем?' : 'С чего начнём?'}
                </Box>
                {(isComputer || isDocgen) && (
                  <Box component="p" sx={{ mx: 'auto', mt: 1.5, mb: 0, maxWidth: '44ch', color: 'text.secondary', fontSize: '.9375rem', lineHeight: 1.6, textWrap: 'pretty' }}>
                    {isDocgen ? 'Прикрепите шаблон и материалы. Перед сборкой Word-документа покажу план.' : 'Опишите результат и приложите материалы. Ход работы и готовые файлы появятся в чате.'}
                  </Box>
                )}
              </Box>
              {composerSlotRef && (
                <Box ref={composerSlotRef} aria-hidden sx={{ height: 'var(--bt-composer-h, 112px)', mt: { xs: 2, sm: 3 } }} />
              )}
              <Box sx={{ mt: { xs: 2, sm: 3 }, mx: 'auto', maxWidth: 620 }}>
                {continueWork || suggestionActions}
              </Box>
            </motion.div>
          </Box>
        )}

        {listMessages.map((msg, index) => {
          const isRecent = index >= listMessages.length - 2;
          const isTypingLive = msg.id === lastAssistantId && isReplyText(normalizeMarkdown(msg.content), reply);
          const animateEnter = !reduce && isRecent && !isTypingLive;
          const animation =
            !reduce && arriveId === msg.id
              ? 'dialogue-arrive 0.85s cubic-bezier(0.22, 1, 0.36, 1)'
              : animateEnter
                ? `${msgEnter} 180ms cubic-bezier(0.23, 1, 0.32, 1) both`
                : 'none';
          const virtualize = index < listMessages.length - 4;
          return (
          <Box
            key={msg.id}
            data-dialogue-id={msg.id}
            sx={{
              minWidth: 0,
              width: '100%',
              borderRadius: '18px',
              animation,
              ...(virtualize && {
                contentVisibility: 'auto',
                containIntrinsicSize: 'auto 160px',
              }),
            }}
          >
            <ChatMessage
              feedbackTarget={msg.role === 'assistant' && convId && msg.message_id ? { conversationId: convId, messageId: msg.message_id } : undefined}
              role={msg.role}
              content={msg.content}
              file={msg.file}
              attachment={msg.attachment}
              onRemoveAttachment={msg.role === 'user' && msg.attachment && (msg.mine || !people) ? () => onRemoveAttachment?.(msg.id) : undefined}
              reasoning={msg.reasoning}
              search={msg.search}
              isLastAssistant={!thinking && msg.role === 'assistant' && msg.id === lastAssistantId}
              sourcesActive={msg.id === activeSourceId}
              onOpenSources={() => onOpenSources?.(msg.id)}
              onOpenProjectCitation={onOpenProjectCitation}
              onEditResult={!thinking ? onEditResult : undefined}
              onOpenResult={!thinking ? onOpenResult : undefined}
              onRegenerate={onRegenerate}
              onEdit={msg.role === 'user' && !isClarifyReply(msg.content) ? (text) => { if (!thinkingRef.current) onEditMessage?.(msg.id, text); } : undefined}
              onEditImage={onEditImage}
              onAcceptMode={(model) => selectModel.mutateAsync(model)}
              onBranch={!people && !thinking ? onBranch : undefined}
              onPollDraft={!people && !thinking ? onStartScenario : undefined}
              onQuickRefine={!people && !thinking ? onSuggestion : undefined}
              bookmarked={Boolean(bookmarkedIds?.has(msg.id))}
              onToggleBookmark={msg.role === 'assistant' && !people && onToggleBookmark ? () => onToggleBookmark(msg) : undefined}
              people={people}
              author={msg.author}
              mine={msg.mine}
              revealTarget={msg.id === lastAssistantId}
              touchActions={msg.id === lastAssistantId || msg.id === lastUserId}
            />
          </Box>
          );
        })}

        <AnimatePresence initial={false}>
          {thinking && (
            <motion.div
              key="activity"
              initial={reduce ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0, transition: { duration: reduce ? 0 : 0.22, ease: [0.23, 1, 0.32, 1] } }}
              // The status folds away while the answer starts, so the text slides up into its place.
              exit={{ opacity: 0, height: 0, overflow: 'hidden', transition: { duration: reduce ? 0 : 0.18, ease: [0.23, 1, 0.32, 1] } }}
              style={{ overflow: 'visible' }}
            >
              <Box sx={{ mb: 1.5 }}>
                <ActivityFeed statusText={statusText} reasoning={liveReasoning} cloud={isComputer} chatOnly={!isOrchestratorProfile(models?.selected)} />
              </Box>
            </motion.div>
          )}
        </AnimatePresence>

        {chipsHost ? createPortal(followUps, chipsHost) : followUps}
        <div ref={bottomRef} />
        {onClarifySelection && !thinking && <SelectionClarify rootRef={scrollerRef} onClarify={onClarifySelection} canEdit={pick => resultReferences(listMessages.find(msg => msg.id === pick.messageId)?.search).filter(ref => ref.type === 'report').length === 1} onEdit={onEditResult ? pick => { const ref = resultReferences(listMessages.find(msg => msg.id === pick.messageId)?.search).filter(ref => ref.type === 'report'); if (ref.length === 1) onEditResult(ref[0], pick.text); } : undefined} />}
      </Box>
    </Box>
    <DialogueRail splitPane={splitPane} scroller={scrollerNode} questions={questionTicks} onJump={jumpToQuestion} />
    <AnimatePresence>
      {visibleMessages.length > 0 && jump.down && (
        <Box
          sx={{
            position: 'absolute',
            zIndex: 3,
            left: '50%',
            transform: 'translateX(-50%)',
            bottom: {
              xs: 'calc(var(--bt-composer-h, 140px) + 12px)',
              md: 'calc(var(--bt-composer-h, 148px) + 12px)',
            },
            pointerEvents: 'none',
          }}
        >
          <motion.div
            key="scroll-bottom-center"
            initial={reduce ? false : { opacity: 0, y: 8, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.92 }}
            transition={{ duration: reduce ? 0 : 0.16, ease: [0.23, 1, 0.32, 1] }}
            style={{ pointerEvents: 'auto' }}
          >
            <Tooltip title="Вниз" placement="top" disableTouchListener>
              <IconButton
                size="small"
                onClick={scrollToBottom}
                aria-label="Прокрутить вниз"
                sx={{
                  width: 38,
                  height: 38,
                  borderRadius: '50%',
                  border: '1px solid var(--bt-hairline)',
                  bgcolor: 'var(--bt-elevated)',
                  color: 'text.primary',
                  boxShadow: '0 6px 20px rgba(0, 0, 0, 0.16)',
                  transition: 'border-color 150ms ease-out, background-color 150ms ease-out, transform 140ms cubic-bezier(0.23, 1, 0.32, 1)',
                  '&:hover': { borderColor: 'var(--bt-line)', bgcolor: 'var(--bt-panel)' },
                  '&:active': { transform: 'scale(0.92)' },
                  '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:active': { transform: 'none' } },
                }}
              >
                <CaretDown size={18} weight="bold" />
              </IconButton>
            </Tooltip>
          </motion.div>
        </Box>
      )}
    </AnimatePresence>
    <Box
      sx={{
        position: 'absolute',
        zIndex: 3,
        display: { xs: 'none', md: 'block' },
        right: splitPane ? 12 : { xs: 12, md: 'max(12px, calc((100% - var(--bt-column, 768px)) / 2 - 4px))' },
        bottom: {
          xs: 'calc(var(--bt-composer-h, 140px) + 8px)',
          md: 'calc(var(--bt-composer-h, 148px) + 8px)',
        },
        pointerEvents: 'none',
      }}
    >
      {(() => {
        const showUp = Boolean(jump.up && lastUserId);
        return (
      <AnimatePresence>
        {visibleMessages.length > 0 && showUp && (
          <motion.div
            key="jump-nav"
            initial={reduce ? false : { opacity: 0, transform: 'translateY(8px) scale(0.95)' }}
            animate={{ opacity: 1, transform: 'translateY(0px) scale(1)' }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, transform: 'translateY(6px) scale(0.95)' }}
            transition={{ duration: reduce ? 0 : 0.16, ease: [0.23, 1, 0.32, 1] }}
            style={{ pointerEvents: 'auto' }}
          >
            <JumpNavPill
              showUp={showUp}
              showDown={false}
              onUp={() => lastUserId && jumpToQuestion(lastUserId)}
              onDown={scrollToBottom}
            />
          </motion.div>
        )}
      </AnimatePresence>
        );
      })()}
    </Box>
    </Box>
  );
}
