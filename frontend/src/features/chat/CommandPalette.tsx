import { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Dialog, IconButton, InputBase, Typography } from '@mui/material';
import {
  Bell,
  BellSlash,
  BookmarkSimple,
  ChatCircle,
  FileText,
  FolderSimple,
  MagnifyingGlass,
  Moon,
  Plus,
  PushPin,
  Question,
  SidebarSimple,
  Sun,
  X,
} from '@phosphor-icons/react';
import type { ConversationItem } from './ChatSidebar';
import type { SavedBookmark } from './bookmarks';
import { palettes, paletteIds, type PaletteId } from '@/theme/palettes';

interface CommandItem {
  id: string;
  section: 'actions' | 'bookmarks' | 'chats';
  label: string;
  subtitle?: string;
  shortcut?: string;
  active?: boolean;
  pinned?: boolean;
  icon: typeof Plus;
  run: () => void;
}

interface Props {
  open: boolean;
  onClose: () => void;
  conversations: ConversationItem[];
  pinnedIds: readonly string[];
  activeId?: string;
  darkMode: boolean;
  sidebarCollapsed: boolean;
  isMobile: boolean;
  onSelectConversation: (id: string) => void;
  onCreateChat: () => void;
  onToggleTheme: () => void;
  onOpenLibrary: () => void;
  onToggleSidebar: () => void;
  onOpenHelp?: () => void;
  onExportMarkdown?: () => void;
  activePalette?: PaletteId;
  onSelectPalette?: (id: PaletteId) => void;
  bookmarks?: SavedBookmark[];
  onOpenBookmark?: (bm: SavedBookmark) => void;
  soundEnabled?: boolean;
  onToggleSound?: () => void;
  onFullSearch: (query: string) => void;
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl ';

export function CommandPalette({
  open,
  onClose,
  conversations,
  pinnedIds,
  activeId,
  darkMode,
  sidebarCollapsed,
  isMobile,
  onSelectConversation,
  onCreateChat,
  onToggleTheme,
  onOpenLibrary,
  onToggleSidebar,
  onOpenHelp,
  onExportMarkdown,
  activePalette,
  onSelectPalette,
  bookmarks = [],
  onOpenBookmark,
  soundEnabled = true,
  onToggleSound,
  onFullSearch,
}: Props) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      const t = window.setTimeout(() => inputRef.current?.focus(), 30);
      return () => window.clearTimeout(t);
    }
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const q = query.trim().toLowerCase();
    const actions: CommandItem[] = [
      {
        id: 'act-new',
        section: 'actions',
        label: 'Новый чат',
        subtitle: 'Начать свежий диалог',
        shortcut: isMac ? '⌘⇧O' : 'Ctrl+Shift+O',
        icon: Plus,
        run: () => {
          onClose();
          onCreateChat();
        },
      },
      {
        id: 'act-search-all',
        section: 'actions',
        label: q ? `Искать «${query.trim()}» по сообщениям и файлам` : 'Поиск по сообщениям и файлам',
        subtitle: 'Глубокий поиск по всей истории переписки',
        icon: MagnifyingGlass,
        run: () => {
          onClose();
          onFullSearch(query.trim());
        },
      },
      {
        id: 'act-theme',
        section: 'actions',
        label: darkMode ? 'Включить светлую тему' : 'Включить тёмную тему',
        subtitle: 'Мгновенное переключение оформления',
        icon: darkMode ? Sun : Moon,
        run: () => {
          onClose();
          onToggleTheme();
        },
      },
      {
        id: 'act-library',
        section: 'actions',
        label: 'Библиотека файлов',
        subtitle: 'Все документы, изображения и результаты',
        icon: FolderSimple,
        run: () => {
          onClose();
          onOpenLibrary();
        },
      },
    ];
    if (!isMobile) {
      actions.push({
        id: 'act-sidebar',
        section: 'actions',
        label: sidebarCollapsed ? 'Развернуть боковую панель' : 'Свернуть боковую панель',
        subtitle: 'Больше места для чтения и кода',
        shortcut: isMac ? '⌘B' : 'Ctrl+B',
        icon: SidebarSimple,
        run: () => {
          onClose();
          onToggleSidebar();
        },
      });
    }
    if (onExportMarkdown) {
      actions.push({
        id: 'act-export-md',
        section: 'actions',
        label: 'Экспорт чата в Markdown (.md)',
        subtitle: 'Сохранить весь текущий диалог в файл',
        icon: FileText,
        run: () => {
          onClose();
          onExportMarkdown();
        },
      });
    }
    if (onToggleSound) {
      actions.push({
        id: 'act-sound',
        section: 'actions',
        label: soundEnabled ? 'Звук готовности ответа: Вкл' : 'Звук готовности ответа: Выкл',
        subtitle: 'Мягкий сигнал, когда ответ готов в фоновой вкладке',
        icon: soundEnabled ? Bell : BellSlash,
        run: () => {
          onToggleSound();
        },
      });
    }
    if (onOpenHelp) {
      actions.push({
        id: 'act-help',
        section: 'actions',
        label: 'Горячие клавиши и справка',
        subtitle: 'Шпаргалка по управлению с клавиатуры',
        icon: Question,
        run: () => {
          onClose();
          onOpenHelp();
        },
      });
    }

    const filteredActions = q
      ? actions.filter(
          (a) =>
            a.id === 'act-search-all' ||
            a.label.toLowerCase().includes(q) ||
            (a.subtitle || '').toLowerCase().includes(q),
        )
      : actions;

    const pinSet = new Set(pinnedIds);
    const matchingChats = conversations
      .filter((c) => !q || c.title.toLowerCase().includes(q))
      .slice(0, 8)
      .map<CommandItem>((c) => ({
        id: `chat-${c.id}`,
        section: 'chats',
        label: c.title,
        active: c.id === activeId,
        pinned: pinSet.has(c.id),
        icon: pinSet.has(c.id) ? PushPin : ChatCircle,
        run: () => {
          onClose();
          onSelectConversation(c.id);
        },
      }));

    const bookmarkItems: CommandItem[] = onOpenBookmark
      ? bookmarks
          .filter(
            (bm) =>
              !q ||
              bm.excerpt.toLowerCase().includes(q) ||
              bm.conversationTitle.toLowerCase().includes(q),
          )
          .slice(0, 6)
          .map((bm) => ({
            id: `bm-${bm.id}`,
            section: 'bookmarks',
            label: bm.excerpt,
            subtitle: bm.conversationTitle || 'Сохранённая закладка',
            pinned: true,
            icon: BookmarkSimple,
            run: () => {
              onClose();
              onOpenBookmark(bm);
            },
          }))
      : [];

    return [...filteredActions, ...bookmarkItems, ...matchingChats];
  }, [
    query,
    conversations,
    pinnedIds,
    activeId,
    darkMode,
    sidebarCollapsed,
    isMobile,
    bookmarks,
    onOpenBookmark,
    soundEnabled,
    onToggleSound,
    onClose,
    onCreateChat,
    onFullSearch,
    onToggleTheme,
    onOpenLibrary,
    onToggleSidebar,
    onExportMarkdown,
    onOpenHelp,
    onSelectConversation,
  ]);

  useEffect(() => {
    setSelectedIndex((prev) => (items.length === 0 ? 0 : Math.min(prev, items.length - 1)));
  }, [items.length]);

  useEffect(() => {
    itemRefs.current[selectedIndex]?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (items.length) setSelectedIndex((i) => (i + 1) % items.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length) setSelectedIndex((i) => (i - 1 + items.length) % items.length);
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      items[selectedIndex]?.run();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  const actionItems = items.filter((i) => i.section === 'actions');
  const bookmarkRows = items.filter((i) => i.section === 'bookmarks');
  const chatItems = items.filter((i) => i.section === 'chats');

  const renderRow = (item: CommandItem, globalIdx: number) => {
    const Icon = item.icon;
    const selected = globalIdx === selectedIndex;
    return (
      <Box
        key={item.id}
        component="button"
        type="button"
        ref={(el: HTMLButtonElement | null) => {
          itemRefs.current[globalIdx] = el;
        }}
        role="option"
        aria-selected={selected}
        onMouseEnter={() => setSelectedIndex(globalIdx)}
        onClick={item.run}
        sx={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: 1.25,
          px: 1.5,
          py: 1,
          borderRadius: '10px',
          border: 0,
          bgcolor: selected ? 'var(--bt-glow)' : 'transparent',
          color: selected ? 'text.primary' : 'text.secondary',
          textAlign: 'left',
          font: 'inherit',
          cursor: 'pointer',
          transition: 'background-color 120ms ease-out, color 120ms ease-out',
          '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 },
        }}
      >
        <Box
          sx={{
            width: 30,
            height: 30,
            borderRadius: '8px',
            flexShrink: 0,
            display: 'grid',
            placeItems: 'center',
            bgcolor: selected ? 'var(--bt-overlay)' : 'var(--bt-overlay-faint)',
            color: selected ? 'primary.light' : 'text.secondary',
          }}
        >
          <Icon size={16} weight={item.pinned ? 'fill' : 'regular'} />
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Box
            sx={{
              fontSize: '0.875rem',
              fontWeight: item.active || selected ? 600 : 500,
              color: selected || item.active ? 'text.primary' : 'text.secondary',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {item.label}
          </Box>
          {item.subtitle && (
            <Box
              sx={{
                fontSize: '0.75rem',
                color: 'text.muted',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {item.subtitle}
            </Box>
          )}
        </Box>
        {item.active && (
          <Box
            component="span"
            sx={{
              px: 0.85,
              py: 0.2,
              borderRadius: '999px',
              bgcolor: 'var(--bt-glow-strong)',
              color: 'primary.light',
              fontSize: '0.6875rem',
              fontWeight: 600,
              flexShrink: 0,
            }}
          >
            Открыт
          </Box>
        )}
        {item.shortcut && !isMobile && (
          <Box
            component="kbd"
            sx={{
              px: 0.7,
              py: 0.2,
              borderRadius: '6px',
              border: '1px solid var(--bt-hairline)',
              bgcolor: 'var(--bt-overlay-faint)',
              color: 'text.muted',
              fontSize: '0.6875rem',
              fontFamily: 'inherit',
              flexShrink: 0,
            }}
          >
            {item.shortcut}
          </Box>
        )}
      </Box>
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullWidth
      maxWidth="sm"
      aria-label="Поиск и команды"
      slotProps={{
        backdrop: {
          sx: {
            bgcolor: 'var(--bt-scrim)',
            backdropFilter: 'blur(4px)',
          },
        },
      }}
      PaperProps={{
        role: 'dialog',
        'aria-modal': true,
        sx: {
          mt: { xs: '10vh', sm: '12vh' },
          mb: 'auto',
          mx: { xs: 1.5, sm: 2 },
          borderRadius: '20px',
          border: '1px solid var(--bt-hairline)',
          bgcolor: 'var(--bt-panel)',
          backgroundImage: 'none',
          boxShadow: 'var(--bt-shadow-menu)',
          overflow: 'hidden',
        },
      }}
    >
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1.25,
          px: 2,
          py: 1.35,
          borderBottom: '1px solid var(--bt-hairline)',
        }}
      >
        <MagnifyingGlass size={20} weight="bold" style={{ color: 'var(--bt-ink-muted)', flexShrink: 0 }} />
        <InputBase
          inputRef={inputRef}
          fullWidth
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelectedIndex(0);
          }}
          onKeyDown={handleKeyDown}
          placeholder="Найти беседу или выполнить команду…"
          inputProps={{ 'aria-label': 'Поиск бесед и команд', autoComplete: 'off' }}
          sx={{
            fontSize: '0.9375rem',
            color: 'text.primary',
            '& input::placeholder': { color: 'text.muted', opacity: 1 },
          }}
        />
        {query && (
          <IconButton
            size="small"
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
            aria-label="Очистить"
            sx={{ color: 'text.muted', width: 32, height: 32 }}
          >
            <X size={16} />
          </IconButton>
        )}
        <Box
          component="kbd"
          sx={{
            display: { xs: 'none', sm: 'inline-block' },
            px: 0.75,
            py: 0.25,
            borderRadius: '6px',
            border: '1px solid var(--bt-hairline)',
            bgcolor: 'var(--bt-overlay-faint)',
            color: 'text.muted',
            fontSize: '0.6875rem',
            fontFamily: 'inherit',
            flexShrink: 0,
          }}
        >
          Esc
        </Box>
      </Box>

      <Box
        role="listbox"
        aria-label="Результаты"
        sx={{
          maxHeight: 'min(56vh, 420px)',
          overflowY: 'auto',
          p: 1,
          overscrollBehavior: 'contain',
          scrollbarWidth: 'thin',
        }}
      >
        {actionItems.length > 0 && (
          <Box sx={{ mb: chatItems.length ? 1.25 : 0 }}>
            <Typography
              sx={{
                px: 1.5,
                pt: 0.5,
                pb: 0.5,
                fontSize: '0.6875rem',
                fontWeight: 600,
                letterSpacing: '0.055em',
                textTransform: 'uppercase',
                color: 'text.muted',
              }}
            >
              Быстрые действия
            </Typography>
            {actionItems.map((item, idx) => renderRow(item, idx))}
          </Box>
        )}

        {bookmarkRows.length > 0 && (
          <Box sx={{ mb: chatItems.length ? 1.25 : 0 }}>
            <Typography
              sx={{
                px: 1.5,
                pt: 0.5,
                pb: 0.5,
                fontSize: '0.6875rem',
                fontWeight: 600,
                letterSpacing: '0.055em',
                textTransform: 'uppercase',
                color: 'text.muted',
              }}
            >
              Закладки
            </Typography>
            {bookmarkRows.map((item, idx) => renderRow(item, actionItems.length + idx))}
          </Box>
        )}

        {chatItems.length > 0 && (
          <Box>
            <Typography
              sx={{
                px: 1.5,
                pt: 0.5,
                pb: 0.5,
                fontSize: '0.6875rem',
                fontWeight: 600,
                letterSpacing: '0.055em',
                textTransform: 'uppercase',
                color: 'text.muted',
              }}
            >
              Недавние беседы
            </Typography>
            {chatItems.map((item, idx) => renderRow(item, actionItems.length + bookmarkRows.length + idx))}
          </Box>
        )}

        {items.length === 0 && (
          <Box sx={{ py: 4, textAlign: 'center', color: 'text.muted', fontSize: '0.875rem' }}>
            Ничего не найдено
          </Box>
        )}
      </Box>

      {onSelectPalette && (
        <Box
          sx={{
            px: 1.5,
            py: 1,
            borderTop: '1px solid var(--bt-hairline)',
            display: 'flex',
            alignItems: 'center',
            gap: 0.75,
            overflowX: 'auto',
            scrollbarWidth: 'none',
            '&::-webkit-scrollbar': { display: 'none' },
          }}
        >
          <Box
            component="span"
            sx={{
              fontSize: '0.6875rem',
              fontWeight: 600,
              letterSpacing: '0.05em',
              textTransform: 'uppercase',
              color: 'text.muted',
              flexShrink: 0,
              mr: 0.25,
            }}
          >
            Палитра
          </Box>
          {paletteIds.map((id) => {
            const info = palettes[id];
            const accent = info[darkMode ? 'dark' : 'light'].accent;
            const active = activePalette === id;
            return (
              <Box
                key={id}
                component="button"
                type="button"
                aria-pressed={active}
                onClick={() => onSelectPalette(id)}
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.55,
                  px: 1,
                  py: 0.4,
                  flexShrink: 0,
                  borderRadius: '999px',
                  border: '1px solid',
                  borderColor: active ? 'primary.main' : 'var(--bt-hairline)',
                  bgcolor: active ? 'var(--bt-glow)' : 'var(--bt-overlay-faint)',
                  color: active ? 'text.primary' : 'text.secondary',
                  font: 'inherit',
                  fontSize: '0.72rem',
                  fontWeight: active ? 600 : 500,
                  cursor: 'pointer',
                  transition: 'border-color 140ms ease-out, background-color 140ms ease-out, color 140ms ease-out',
                  '&:hover': { borderColor: 'var(--bt-line)', color: 'text.primary' },
                }}
              >
                <Box component="span" sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: accent, flexShrink: 0 }} />
                {info.label}
              </Box>
            );
          })}
        </Box>
      )}
      <Box
        sx={{
          display: { xs: 'none', sm: 'flex' },
          alignItems: 'center',
          justifyContent: 'space-between',
          px: 2,
          py: 1,
          borderTop: '1px solid var(--bt-hairline)',
          bgcolor: 'var(--bt-overlay-faint)',
          fontSize: '0.72rem',
          color: 'text.muted',
        }}
      >
        <span>↑↓ выбор · Enter открыть · Esc закрыть</span>
        <span>{MOD}K</span>
      </Box>
    </Dialog>
  );
}
