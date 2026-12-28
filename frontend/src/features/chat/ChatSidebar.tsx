import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Collapse, Drawer, Dialog, DialogActions, DialogContent,
  DialogContentText, DialogTitle, Divider, IconButton, ListItemButton,
  ListItemIcon, Menu, MenuItem, TextField, Tooltip, Typography,
} from '@mui/material';
import type { ToolsMode } from './ConversationTools';
import { Desktop, PushPin, PushPinSlash, Plugs, SquaresFour } from '@phosphor-icons/react';
import { Archive, ArrowLeft, Check, CaretRight, DotsThree, FolderSimple, MagnifyingGlass, PencilSimple, Plus, Trash, Users, X } from '@phosphor-icons/react';
import { useReducedMotion } from 'framer-motion';
import { ComputerLink } from './ComputerLink';
import { BrandLink } from '@/components/BrandMark';
import { AccountMenu } from '@/components/AccountMenu';
import { ProjectActions, type ProjectDeleted } from './ProjectActions';
import { loadAppMarket, loadSkillsMarket, preloadMarket } from '@/navigation/preload';

const AppMarket = lazy(loadAppMarket);
const SkillsMarket = lazy(loadSkillsMarket);

export interface ConversationItem {
  id: string;
  title: string;
  message_count: number;
  is_active: boolean;
  shared?: boolean;
  role?: 'owner' | 'member';
  updated_at?: string;
  created_at?: string;
}

interface Props {
  hasMore?: boolean; loadingMore?: boolean; onLoadMore?: () => void;
  onTools?: (mode: ToolsMode, query?: string) => void;
  onOpenCommandPalette?: () => void;
  onOpenTasks?: () => void;
  pinnedIds: readonly string[];
  onTogglePin: (id: string) => void;
  conversations: ConversationItem[];
  activeId?: string;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => Promise<unknown>;
  onClose?: () => void;
  hasDesktopToggle?: boolean;
  onLibrary?: () => void;
  generatingIds?: string[];
  projects?: { id: string; name: string; chat_ids?: string[] }[];
  onMoveChat?: (id: string, projectId: string | null) => Promise<void>;
  activeProjectId?: string | null;
  onProject?: (id: string) => void;
  onCreateProject?: () => void;
  onCreateInProject?: (pid: string) => Promise<void>;
  onProjectDeleted?: ProjectDeleted;
}

const finePointer = '@media (min-width: 900px) and (hover: hover) and (pointer: fine)';
const actionSx = {
  width: { xs: 40, md: 32 }, height: { xs: 40, md: 32 }, flexShrink: 0,
  borderRadius: '8px', color: 'text.secondary',
  '@media (pointer: coarse)': { width: 44, height: 44 },
  '&:hover': { bgcolor: 'var(--bt-overlay)', color: 'text.primary' },
  '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 },
} as const;
const rowSx = {
  display: 'flex', alignItems: 'center', minWidth: 0, minHeight: { xs: 44, md: 40 },
  borderRadius: '8px', position: 'relative', transition: 'background-color 120ms ease-out',
  '&:hover, &:focus-within': { bgcolor: 'var(--bt-overlay-faint)' },
  [finePointer]: {
    '& .sidebar-row-action': {
      opacity: 0,
      transition: 'opacity 140ms ease-out',
    },
    '&:hover .sidebar-row-action, &:focus-within .sidebar-row-action, & .sidebar-row-action[data-open="true"]': { opacity: 1 },
  },
} as const;
const sectionSx = { px: 1, fontSize: '0.6875rem', fontWeight: 600, letterSpacing: '0.055em', textTransform: 'uppercase', color: 'text.muted', lineHeight: 1.5 } as const;
const INITIAL_RECENT = 7;

function timeValue(iso?: string): number {
  const value = iso ? Date.parse(iso) : Number.NaN;
  return Number.isNaN(value) ? 0 : value;
}

/** Newest activity first. A brand-new chat shares updated_at with the one it replaced, so creation time breaks the tie. */
export function compareConversations(a: ConversationItem, b: ConversationItem): number {
  return timeValue(b.updated_at) - timeValue(a.updated_at)
    || timeValue(b.created_at) - timeValue(a.created_at)
    || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

function dateGroup(iso?: string): string {
  const then = iso ? new Date(iso) : null;
  if (!then || Number.isNaN(then.getTime())) return 'Недавние';
  const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((dayStart(new Date()) - dayStart(then)) / 86_400_000);
  if (days <= 0) return 'Сегодня';
  if (days === 1) return 'Вчера';
  if (days < 7) return 'На этой неделе';
  if (days < 30) return 'В этом месяце';
  return 'Раньше';
}

export function ChatSidebar({ hasMore, loadingMore, onLoadMore, onTools, onOpenCommandPalette, onOpenTasks, pinnedIds, onTogglePin, conversations, activeId, onSelect, onCreate, onDelete, onRename, onClose, hasDesktopToggle, onLibrary, generatingIds = [], projects = [], activeProjectId, onProject, onCreateProject, onMoveChat, onCreateInProject, onProjectDeleted }: Props) {
  const [computerOpen, setComputerOpen] = useState(false);
  const reduce = useReducedMotion();
  const [expanded, setExpanded] = useState<string | null | undefined>();
  useEffect(() => { setExpanded(undefined); }, [activeProjectId, activeId]);
  const [dragTarget, setDragTarget] = useState<string | null>(null);
  const [moveError, setMoveError] = useState('');
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveMenu, setMoveMenu] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState('');
  const editPending = useRef(false);
  const [confirmDelete, setConfirmDelete] = useState<ConversationItem | null>(null);
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [showRecent, setShowRecent] = useState(false);
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const [appsOpen, setAppsOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (searchOpen) searchInput.current?.focus();
  }, [searchOpen]);
  const [rowMenu, setRowMenu] = useState<{ el: HTMLElement; conv: ConversationItem } | null>(null);
  const renameInput = useRef<HTMLInputElement>(null);
  const rowActions = useRef(new Map<string, HTMLButtonElement>());
  const membership = useMemo(() => new Map(projects.flatMap(p => (p.chat_ids || []).map(id => [id, p.id] as const))), [projects]);
  const searching = Boolean(search.trim());
  const focused = !searching && activeProjectId && expanded !== null && (expanded ?? activeProjectId) === activeProjectId
    && projects.some(p => p.id === activeProjectId) && onProject;
  const pinned = pinnedIds.flatMap(id => {
    const match = conversations.find(conv => conv.id === id);
    return match ? [match] : [];
  });
  const filtered = conversations.filter(c => searching
    ? c.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()) : !membership.has(c.id) && !pinnedIds.includes(c.id));
  const ordered = [...filtered].sort(compareConversations);
  const recentLimit = onClose && !projects.length ? 15 : INITIAL_RECENT;
  const visibleRecent = searching || showRecent ? ordered : ordered.slice(0, recentLimit);
  const revealRecent = !searching && !showRecent && ordered.length > recentLimit;

  const closeSearch = () => {
    setSearch('');
    setSearchOpen(false);
    searchButton.current?.focus();
  };

  const move = async (id: string, pid: string | null) => {
    if (!onMoveChat || moveBusy || conversations.find(c => c.id === id)?.shared) return;
    setMoveBusy(true); setMoveError('');
    try { await onMoveChat(id, pid); if (pid) setExpanded(pid); }
    catch { setMoveError('Не удалось перенести беседу. Попробуйте ещё раз через её меню.'); }
    finally { setMoveBusy(false); }
  };
  const dragProps = (conv: ConversationItem) => ({
    draggable: Boolean(onMoveChat && !conv.shared && !moveBusy && editingId !== conv.id),
    onDragStart: (e: React.DragEvent) => { e.dataTransfer.setData('application/x-bitthink-chat', conv.id); e.dataTransfer.effectAllowed = 'move'; },
    onDragEnd: () => setDragTarget(null),
  });
  const dropProps = (pid: string | null) => ({
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes('application/x-bitthink-chat') && !moveBusy) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDragTarget(pid || 'unassigned'); } },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragTarget(null); },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); setDragTarget(null); const id = e.dataTransfer.getData('application/x-bitthink-chat'); if (conversations.some(c => c.id === id && !c.shared)) void move(id, pid); },
  });
  const startEdit = (conv: ConversationItem) => { if (editPending.current) return; setEditError(''); setEditingId(conv.id); setEditTitle(conv.title); };
  const focusAction = (id: string | null) => { if (id) window.requestAnimationFrame(() => rowActions.current.get(id)?.focus()); };
  const cancelEdit = () => { if (editPending.current) return; setEditError(''); focusAction(editingId); setEditingId(null); };
  const saveEdit = async () => {
    if (!editTitle.trim() || !editingId || editPending.current) return;
    const id = editingId;
    editPending.current = true; setEditBusy(true); setEditError('');
    try {
      await onRename(id, editTitle.trim());
      focusAction(id); setEditingId(null);
    } catch {
      setEditError('Не удалось сохранить название. Проверьте соединение и повторите сохранение.');
    } finally { editPending.current = false; setEditBusy(false); }
  };
  const closeMenu = () => { setRowMenu(null); setMoveMenu(false); };
  const chooseProject = (pid: string | null) => { const id = rowMenu?.conv.id; closeMenu(); if (id) void move(id, pid); };

  // One row and one editing flow for both project conversations and recent chats.
  const renderConversation = (conv: ConversationItem) => {
    const active = conv.id === activeId;
    const working = generatingIds.includes(conv.id);
    const menuOpen = rowMenu?.conv.id === conv.id;
    const projectName = searching ? projects.find(p => p.id === membership.get(conv.id))?.name : undefined;
    return <Box key={conv.id} {...dragProps(conv)} sx={{
      ...rowSx,
      bgcolor: active ? 'var(--bt-overlay)' : 'transparent',
      '&:hover, &:focus-within': { bgcolor: active ? 'var(--bt-overlay)' : 'var(--bt-overlay-faint)' },
      ...(active && {
        '&::before': {
          content: '""',
          position: 'absolute',
          left: 0,
          top: '22%',
          bottom: '22%',
          width: 3,
          borderRadius: '0 3px 3px 0',
          bgcolor: 'primary.main',
          pointerEvents: 'none',
        },
      }),
    }}>
      {editingId === conv.id ? <TextField
        autoFocus inputRef={renameInput} fullWidth size="small" value={editTitle} disabled={editBusy}
        onChange={e => setEditTitle(e.target.value)} inputProps={{ 'aria-label': 'Название беседы', maxLength: 255 }}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); }
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) saveEdit();
          if (e.key === 'Escape') cancelEdit();
        }}
        sx={{ '& .MuiInputBase-root': { px: 0.5, fontSize: '0.875rem', borderRadius: '8px' }, '& input': { px: 0.75, py: 1 } }}
        InputProps={{ endAdornment: <Box sx={{ display: 'flex' }}>
          <IconButton aria-label="Сохранить название" disabled={editBusy || !editTitle.trim()} onClick={() => void saveEdit()} sx={actionSx}><Check size={16} weight="bold" /></IconButton>
          <IconButton aria-label="Отменить редактирование" disabled={editBusy} onClick={cancelEdit} sx={actionSx}><X size={16} weight="bold" /></IconButton>
        </Box> }}
      /> : <>
        <ListItemButton component="button" aria-label={`Открыть беседу ${conv.title}`} aria-current={active ? 'page' : undefined} selected={active}
          onClick={() => onSelect(conv.id)}
          onDoubleClick={(e) => { if (conv.role !== 'member') { e.stopPropagation(); startEdit(conv); } }}
          sx={{ flex: 1, minWidth: 0, minHeight: { xs: 44, md: 40 }, px: 1, py: 0.75, gap: 0.75, borderRadius: '8px', textAlign: 'left', color: active ? 'text.primary' : 'text.secondary', '&.Mui-selected, &.Mui-selected:hover, &:hover': { bgcolor: 'transparent' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 } }}>
          {working && <Tooltip title="Готовится ответ"><Box component="span" role="status" aria-label="Готовится ответ" sx={{
            width: 7,
            height: 7,
            borderRadius: '50%',
            flexShrink: 0,
            bgcolor: 'primary.main',
            boxShadow: '0 0 0 0 var(--bt-glow-strong)',
            '@keyframes bt-sidebar-pulse': {
              '0%': { boxShadow: '0 0 0 0 var(--bt-glow-strong)' },
              '70%': { boxShadow: '0 0 0 6px rgba(33, 160, 206, 0)' },
              '100%': { boxShadow: '0 0 0 0 rgba(33, 160, 206, 0)' },
            },
            animation: 'bt-sidebar-pulse 1.8s cubic-bezier(0.23, 1, 0.32, 1) infinite',
            '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
          }} /></Tooltip>}
          <Box component="span" sx={{ flex: 1, minWidth: 0 }}>
            <Typography component="span" title={conv.title} sx={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '0.875rem', fontWeight: active ? 600 : 400, lineHeight: 1.45, color: 'inherit' }}>{conv.title}</Typography>
            {projectName && <Typography component="span" sx={{ display: 'block', fontSize: '0.75rem', color: 'text.muted', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{projectName}</Typography>}
          </Box>
          {conv.shared && <Tooltip title="Общая беседа"><Box component="span" aria-label="Общая беседа" sx={{ display: 'flex', flexShrink: 0, color: 'text.muted' }}><Users size={15} weight="bold" /></Box></Tooltip>}
        </ListItemButton>
        {conv.role !== 'member' && <Tooltip title="Действия с беседой"><IconButton className="sidebar-row-action" data-open={menuOpen || active || undefined}
          ref={node => { if (node) rowActions.current.set(conv.id, node); else rowActions.current.delete(conv.id); }}
          aria-label={`Действия с беседой ${conv.title}`} aria-haspopup="menu" aria-expanded={menuOpen} aria-controls={menuOpen ? 'sidebar-conversation-menu' : undefined}
          onClick={e => { setMoveMenu(false); setRowMenu({ el: e.currentTarget, conv }); }} sx={{ ...actionSx, mr: 0.25 }}><DotsThree size={20} weight="bold" /></IconButton></Tooltip>}
      </>}
  </Box>;
  };

  return <Box component="nav" aria-label="Беседы и проекты" sx={{ height: '100%', display: 'flex', flexDirection: 'column', width: { xs: '100%', md: 280 }, minWidth: 0, overflow: 'hidden', bgcolor: 'var(--bt-sidebar)', borderRight: onClose ? 'none' : '1px solid var(--bt-hairline)' }}>
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pl: 1.75, pr: hasDesktopToggle ? 6.25 : 1.75, minHeight: onClose ? 52 : 56, flexShrink: 0 }}>
      <BrandLink variant="sidebar" />
      <Box sx={{ display: 'flex', alignItems: 'center', gap: .25 }}>
        <Tooltip title="Поиск по названиям · Ctrl + K для поиска по сообщениям"><IconButton ref={searchButton} onClick={() => searchOpen ? closeSearch() : setSearchOpen(true)} aria-label="Поиск бесед" aria-expanded={searchOpen} sx={actionSx}><MagnifyingGlass size={18} /></IconButton></Tooltip>
        <Tooltip title="Ещё"><IconButton aria-label="Ещё разделы" aria-haspopup="menu" aria-expanded={Boolean(moreAnchor)} onClick={event => setMoreAnchor(event.currentTarget)} sx={actionSx}><DotsThree size={19} weight="bold" /></IconButton></Tooltip>
        {onClose && <IconButton onClick={onClose} aria-label="Закрыть меню" sx={actionSx}><X size={20} weight="bold" /></IconButton>}
      </Box>
    </Box>
    <Box sx={{ px: 1.5, pb: onClose ? 1 : 1.25, mb: onClose ? 0 : 0.75, borderBottom: '1px solid var(--bt-hairline)', display: 'flex', flexDirection: 'column', gap: 0.5, flexShrink: 0,
      '@media (max-height: 570px)': { maxHeight: '37dvh', overflowY: 'auto', '& > button': { flexShrink: 0 } },
      '@media (prefers-reduced-motion: no-preference)': {
        '& > button': { transition: 'background-color 160ms, color 160ms, transform 180ms ease-out', '&:active': { transform: 'scale(.98)' } },
        '& .MuiButton-startIcon': { transition: 'transform 200ms ease-out' },
        '@media (hover: hover)': { '& > button:hover .MuiButton-startIcon': { transform: 'translateX(2px)' } },
      } }}>
      <Button fullWidth startIcon={<Plus size={18} weight="bold" />} onClick={onCreate}
        sx={{ display: onClose && searchOpen ? 'none' : 'flex', minHeight: onClose ? 44 : 42, justifyContent: 'space-between', px: 1.25, borderRadius: '10px', border: '1px solid var(--bt-line)', bgcolor: 'var(--bt-glow)', color: 'text.primary', fontWeight: 600, fontSize: '0.875rem', '&:hover': { bgcolor: 'var(--bt-overlay)' }, '& .MuiButton-startIcon': { mr: 1 } }}>
        <Box component="span" sx={{ flex: 1, textAlign: 'left' }}>Новый вопрос</Box>
        <Box component="kbd" sx={{ display: { xs: 'none', md: 'inline' }, px: 0.6, py: 0.15, borderRadius: '5px', border: '1px solid var(--bt-hairline)', bgcolor: 'var(--bt-overlay-faint)', fontSize: '0.6875rem', fontWeight: 500, fontFamily: 'inherit', color: 'text.muted' }}>
          {/Mac/.test(navigator.platform) ? '⌘⇧O' : 'Ctrl⇧O'}
        </Box>
      </Button>
      <Button fullWidth startIcon={<MagnifyingGlass size={16} />} onClick={() => onOpenCommandPalette ? onOpenCommandPalette() : setSearchOpen(true)}
        aria-label="Поиск и команды"
        sx={{ display: onClose ? 'none' : 'flex', minHeight: { xs: 42, md: 36 }, justifyContent: 'space-between', px: 1.25, borderRadius: '9px', border: '1px solid var(--bt-hairline)', bgcolor: 'var(--bt-overlay-faint)', color: 'text.secondary', fontWeight: 400, fontSize: '0.8125rem', '&:hover': { bgcolor: 'var(--bt-overlay)', color: 'text.primary' }, '& .MuiButton-startIcon': { mr: 0.85 } }}>
        <Box component="span" sx={{ flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Поиск и команды…</Box>
        <Box component="kbd" sx={{ display: { xs: 'none', md: 'inline' }, px: 0.6, py: 0.1, borderRadius: '5px', border: '1px solid var(--bt-hairline)', fontSize: '0.6875rem', fontFamily: 'inherit', color: 'text.muted' }}>
          {/Mac/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}
        </Box>
      </Button>
      <Collapse in={searchOpen} timeout={reduce ? 0 : 160} unmountOnExit onEntered={() => searchInput.current?.focus()}>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
          <TextField inputRef={searchInput} value={search} onChange={e => setSearch(e.target.value)} placeholder="Найти беседу" size="small" fullWidth
            onKeyDown={event => {
              if (event.key === 'Escape') { event.stopPropagation(); closeSearch(); }
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && onTools) { event.preventDefault(); onTools('search', search.trim()); }
            }}
            inputProps={{ 'aria-label': 'Найти беседу', autoComplete: 'off' }}
            InputProps={{ startAdornment: <Box sx={{ display: 'flex', mr: 0.75, color: 'text.muted' }}><MagnifyingGlass size={17} weight="bold" /></Box>,
              endAdornment: search ? <IconButton aria-label="Очистить поиск" onClick={() => setSearch('')} sx={{ ...actionSx, width: 32, height: 32 }}><X size={15} weight="bold" /></IconButton> : undefined }}
            sx={{ '& .MuiOutlinedInput-root': { minHeight: 44, px: 1.25, borderRadius: '8px', bgcolor: 'var(--bt-overlay-faint)', fontSize: { xs: '1rem', md: '0.8125rem' }, '& fieldset': { borderColor: 'transparent' }, '&:hover fieldset': { borderColor: 'var(--bt-hairline)' }, '&.Mui-focused fieldset': { borderColor: 'primary.main' } }, '& input': { py: 1 }, '& input::placeholder': { color: 'text.muted', opacity: 1 } }} />
          {onTools && <Button onClick={() => onTools('search', search.trim())}
            aria-label="Искать в переписке и файлах" sx={{ minHeight: 40, px: 1, justifyContent: 'space-between', fontSize: 12, borderRadius: '8px' }}>
            Искать в переписке и файлах
            <Box component="kbd" sx={{ display:{xs:'none',md:'inline'}, border:'1px solid var(--bt-line)', borderRadius:'5px', px:.5, fontSize:11, color:'text.secondary' }}>
              {/Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}
            </Box>
          </Button>}
        </Box>
      </Collapse>
      <Box sx={{
        display: onClose ? 'none' : 'grid',
        gridTemplateColumns: onLibrary ? 'repeat(3, minmax(0, 1fr))' : 'repeat(2, minmax(0, 1fr))',
        gap: 0.65,
        mt: 0.25,
      }}>
        {onLibrary && (
          <Box
            component="button"
            type="button"
            onClick={onLibrary}
            sx={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 0.45,
              minHeight: 56,
              px: 0.5,
              py: 0.75,
              borderRadius: '11px',
              border: '1px solid var(--bt-hairline)',
              bgcolor: 'var(--bt-overlay-faint)',
              color: 'text.secondary',
              font: 'inherit',
              fontSize: '0.6875rem',
              fontWeight: 500,
              cursor: 'pointer',
              transition: 'background-color 150ms ease-out, border-color 150ms ease-out, color 150ms ease-out, transform 140ms cubic-bezier(0.23, 1, 0.32, 1)',
              '&:hover': { bgcolor: 'var(--bt-overlay)', borderColor: 'var(--bt-line)', color: 'text.primary' },
              '&:active': { transform: 'scale(0.96)' },
              '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 },
            }}
          >
            <Archive size={18} weight="duotone" />
            <span>Файлы</span>
          </Box>
        )}
        <Box
          component="button"
          type="button"
          aria-haspopup="dialog"
          onMouseEnter={() => preloadMarket('skills')}
          onFocus={() => preloadMarket('skills')}
          onClick={() => setSkillsOpen(true)}
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 0.45,
            minHeight: 56,
            px: 0.5,
            py: 0.75,
            borderRadius: '11px',
            border: '1px solid var(--bt-hairline)',
            bgcolor: 'var(--bt-overlay-faint)',
            color: 'text.secondary',
            font: 'inherit',
            fontSize: '0.6875rem',
            fontWeight: 500,
            cursor: 'pointer',
            transition: 'background-color 150ms ease-out, border-color 150ms ease-out, color 150ms ease-out, transform 140ms cubic-bezier(0.23, 1, 0.32, 1)',
            '&:hover': { bgcolor: 'var(--bt-overlay)', borderColor: 'var(--bt-line)', color: 'text.primary' },
            '&:active': { transform: 'scale(0.96)' },
            '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 },
          }}
        >
          <SquaresFour size={18} weight="duotone" />
          <span>Навыки</span>
        </Box>
        <Box
          component="button"
          type="button"
          aria-haspopup="dialog"
          onMouseEnter={() => preloadMarket('apps')}
          onFocus={() => preloadMarket('apps')}
          onClick={() => setAppsOpen(true)}
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 0.45,
            minHeight: 56,
            px: 0.5,
            py: 0.75,
            borderRadius: '11px',
            border: '1px solid var(--bt-hairline)',
            bgcolor: 'var(--bt-overlay-faint)',
            color: 'text.secondary',
            font: 'inherit',
            fontSize: '0.6875rem',
            fontWeight: 500,
            cursor: 'pointer',
            transition: 'background-color 150ms ease-out, border-color 150ms ease-out, color 150ms ease-out, transform 140ms cubic-bezier(0.23, 1, 0.32, 1)',
            '&:hover': { bgcolor: 'var(--bt-overlay)', borderColor: 'var(--bt-line)', color: 'text.primary' },
            '&:active': { transform: 'scale(0.96)' },
            '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 },
          }}
        >
          <Plugs size={18} weight="duotone" />
          <span>Сервисы</span>
        </Box>
      </Box>
      {appsOpen && <Suspense fallback={<Dialog open onClose={()=>setAppsOpen(false)}><DialogContent>Загружаю приложения…</DialogContent></Dialog>}>
        <AppMarket onClose={()=>setAppsOpen(false)}/>
      </Suspense>}
      {skillsOpen && <Suspense fallback={<Dialog open onClose={() => setSkillsOpen(false)}><DialogContent>Загружаю навыки…</DialogContent></Dialog>}>
        <SkillsMarket onClose={() => setSkillsOpen(false)} />
      </Suspense>}
      <Menu anchorEl={moreAnchor} open={Boolean(moreAnchor)} onClose={() => setMoreAnchor(null)}>
        {onClose && onOpenCommandPalette && <MenuItem onClick={() => { setMoreAnchor(null); onOpenCommandPalette(); }}><ListItemIcon><MagnifyingGlass size={18} /></ListItemIcon>Поиск и команды</MenuItem>}
        {onClose && onLibrary && <MenuItem onClick={() => { setMoreAnchor(null); onLibrary(); }}><ListItemIcon><Archive size={18} /></ListItemIcon>Файлы</MenuItem>}
        {onClose && <MenuItem onClick={() => { setMoreAnchor(null); setSkillsOpen(true); }}><ListItemIcon><SquaresFour size={18} /></ListItemIcon>Навыки</MenuItem>}
        {onClose && <MenuItem onClick={() => { setMoreAnchor(null); setAppsOpen(true); }}><ListItemIcon><Plugs size={18} /></ListItemIcon>Сервисы</MenuItem>}
        <MenuItem onClick={() => { setMoreAnchor(null); setComputerOpen(true); }}><ListItemIcon><Desktop size={18} /></ListItemIcon>Бит Клиент</MenuItem>
        {onTools && <MenuItem onClick={() => { setMoreAnchor(null); onTools('trash'); }}><ListItemIcon><Trash size={18} /></ListItemIcon>Корзина</MenuItem>}
      </Menu>
    </Box>
    <Box aria-label="Список бесед" sx={{ flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', overscrollBehavior: 'contain', px: 1, pb: 1.5, '&::-webkit-scrollbar': { width: 6 }, '&::-webkit-scrollbar-thumb': { bgcolor: 'var(--bt-overlay-strong)', borderRadius: 6 } }}>
      {!focused && !searching && pinned.length > 0 && <Box component="section" aria-label="Закреплённые беседы" sx={{ mb: 2 }}>
        <Typography component="h2" sx={{ ...sectionSx, pb: .75 }}>Закреплённые</Typography>
        {pinned.map(renderConversation)}
      </Box>}
      <Box {...dropProps(null)} sx={{ display: focused ? 'none' : undefined, mb: 2, minHeight: 44, borderRadius: '8px', bgcolor: dragTarget === 'unassigned' ? 'var(--bt-overlay-strong)' : 'transparent' }}>
        <Typography component="h2" sx={{ ...sectionSx, pt: 0.5, pb: 0.75 }}>{searching ? 'Результаты поиска' : 'Недавние'}</Typography>
        {searching && !ordered.length && <Typography sx={{ px: 1, py: 1, fontSize: '0.8125rem', color: 'text.secondary' }}>Беседа не найдена</Typography>}
        {!conversations.length && !searching && <Typography sx={{ px: 1, py: 0.75, fontSize: '0.8125rem', lineHeight: 1.5, color: 'text.secondary' }}>Здесь появятся ваши беседы.</Typography>}
        {visibleRecent.map((conv, i) => {
          const label = dateGroup(conv.updated_at);
          const showLabel = !searching && Boolean(conv.updated_at) && (i === 0 || label !== dateGroup(ordered[i - 1].updated_at));
          return <Fragment key={conv.id}>
            {showLabel && <Typography sx={{ ...sectionSx, pt: i ? 1.5 : 0.25, pb: 0.5 }}>{label}</Typography>}
            {renderConversation(conv)}
          </Fragment>;
        })}
        {(revealRecent || hasMore) && (
          <Button size="small" disabled={loadingMore}
            onClick={() => revealRecent ? setShowRecent(true) : onLoadMore?.()}
            sx={{ minHeight: 40, px: 1, color: 'text.secondary' }}>
            {loadingMore ? 'Загружаем…' : 'Показать ещё беседы'}
          </Button>
        )}
      </Box>
      {onProject && !searching && <Box sx={{ mb: 2 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pl: 1, mb: 0.25 }}>
          {focused ? <Button size="small" onClick={() => setExpanded(null)}>← Все проекты</Button> : <Typography component="h2" sx={{ ...sectionSx, px: 0 }}>Проекты</Typography>}
          {onCreateProject && <Tooltip title="Создать проект"><IconButton aria-label="Создать проект" onClick={onCreateProject} sx={actionSx}><Plus size={16} weight="bold" /></IconButton></Tooltip>}
        </Box>
        {projects.filter(p => !focused || p.id === activeProjectId).map(project => {
          const chats = conversations.filter(c => !c.shared && membership.get(c.id) === project.id).sort(compareConversations);
          const open = (expanded === undefined ? activeProjectId : expanded) === project.id;
          return <Box key={project.id} {...dropProps(project.id)} sx={{ borderRadius: '8px', bgcolor: dragTarget === project.id ? 'var(--bt-overlay-strong)' : 'transparent', outline: dragTarget === project.id ? '1px solid' : 'none', outlineColor: 'primary.main' }}>
            <Box sx={rowSx}>
              <IconButton aria-label={`${open ? 'Свернуть' : 'Показать'} беседы проекта ${project.name}`} aria-expanded={open}
                onClick={() => setExpanded(open ? null : project.id)} sx={{ ...actionSx, width: { xs: 32, md: 28 } }}>
                <CaretRight size={14} weight="bold" style={{ transform: open ? 'rotate(90deg)' : undefined, transition: reduce ? 'none' : 'transform 150ms ease-out' }} />
              </IconButton>
              <Button onClick={() => { setExpanded(project.id); onProject(project.id); }} aria-pressed={activeProjectId === project.id}
                sx={{ flex: 1, minWidth: 0, minHeight: { xs: 44, md: 40 }, justifyContent: 'flex-start', textAlign: 'left', px: 0.25, py: 0.75, gap: 0.5, borderRadius: '8px', color: activeProjectId === project.id ? 'text.primary' : 'text.secondary', fontWeight: 500, fontSize: '0.875rem', '&:hover': { bgcolor: 'transparent', color: 'text.primary' } }}>
                <Box component="span" title={project.name} sx={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{project.name}</Box>
                {chats.length > 0 && <Box component="span" sx={{ minWidth: 18, fontSize: '0.75rem', color: 'text.muted', fontVariantNumeric: 'tabular-nums', textAlign: 'center' }}>{chats.length}</Box>}
              </Button>
              <ProjectActions compact project={project} onDeleted={onProjectDeleted} />
            </Box>
            <Collapse in={open} timeout={reduce ? 0 : 150}>
              <Box sx={{ ml: 2, pl: 0.5, borderLeft: '1px solid var(--bt-hairline)', mb: 0.5 }}>
                {chats.filter(chat => focused || !pinnedIds.includes(chat.id)).map(renderConversation)}
                {onCreateInProject && <Button startIcon={<Plus size={14} weight="bold" />} aria-label={`Новая беседа в проекте ${project.name}`} onClick={() => { void onCreateInProject(project.id).catch(() => setMoveError('Не удалось создать беседу в проекте. Попробуйте ещё раз.')); }}
                  sx={{ minHeight: { xs: 44, md: 36 }, px: 1, justifyContent: 'flex-start', color: 'text.muted', fontWeight: 400, fontSize: '0.8125rem', borderRadius: '8px', '&:hover': { color: 'text.primary', bgcolor: 'var(--bt-overlay-faint)' } }}>Новая беседа</Button>}
                {!chats.length && !onCreateInProject && <Typography sx={{ px: 1, py: 1, fontSize: '0.8125rem', color: 'text.muted' }}>Нет бесед</Typography>}
              </Box>
            </Collapse>
          </Box>;
        })}
        {!projects.length && <Typography sx={{ px: 1, py: 0.75, fontSize: '0.8125rem', color: 'text.muted' }}>Проектов пока нет</Typography>}
      </Box>}
      {moveError && <Alert severity="error" closeText="Закрыть" onClose={() => setMoveError('')} sx={{ mb: 1 }} role="alert">{moveError}</Alert>}
      {editError && <Alert severity="error" closeText="Закрыть" onClose={() => setEditError('')} sx={{ mb: 1 }}>{editError}</Alert>}
    </Box>
    <Box sx={{ flexShrink: 0, borderTop: '1px solid var(--bt-hairline)', px: 1, pt: onClose ? 0.5 : 1, pb: onClose ? 'max(4px, env(safe-area-inset-bottom))' : 'max(8px, env(safe-area-inset-bottom))' }}><AccountMenu variant="row" onOpenTasks={onOpenTasks} /></Box>
    <Menu id="sidebar-conversation-menu" anchorEl={rowMenu?.el} open={Boolean(rowMenu)} onClose={closeMenu} disableRestoreFocus={Boolean(editingId || confirmDelete)}
      TransitionProps={{ onExited: () => renameInput.current?.focus() }}
      slotProps={{ paper: { sx: { minWidth: 220, maxWidth: 'calc(100vw - 24px)', borderRadius: '12px', '& .MuiMenuItem-root': { minHeight: 44, fontSize: '0.875rem' } } } }}>
      {moveMenu ? [
        <MenuItem key="back" onClick={() => setMoveMenu(false)}><ListItemIcon><ArrowLeft size={18} weight="bold" /></ListItemIcon>Назад</MenuItem>,
        <Divider key="divider" />,
        ...projects.map(p => <MenuItem key={p.id} selected={membership.get(rowMenu?.conv.id || '') === p.id} disabled={moveBusy} onClick={() => chooseProject(p.id)}><ListItemIcon><FolderSimple size={18} weight="bold" /></ListItemIcon><Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</Box></MenuItem>),
        membership.has(rowMenu?.conv.id || '') && <MenuItem key="unassigned" disabled={moveBusy} onClick={() => chooseProject(null)}>Убрать из проекта</MenuItem>,
      ] : [
        <MenuItem key="pin" onClick={() => { if (rowMenu) onTogglePin(rowMenu.conv.id); closeMenu(); }}>
          <ListItemIcon>{pinnedIds.includes(rowMenu?.conv.id || '') ? <PushPinSlash size={18} /> : <PushPin size={18} />}</ListItemIcon>
          {pinnedIds.includes(rowMenu?.conv.id || '') ? 'Открепить' : 'Закрепить'}
        </MenuItem>,
        <MenuItem key="rename" onClick={() => { const conv = rowMenu?.conv; closeMenu(); if (conv) startEdit(conv); }}><ListItemIcon><PencilSimple size={18} weight="bold" /></ListItemIcon>Переименовать</MenuItem>,
        !rowMenu?.conv.shared && onMoveChat && <MenuItem key="move" disabled={moveBusy || !projects.length} onClick={() => setMoveMenu(true)}><ListItemIcon><FolderSimple size={18} weight="bold" /></ListItemIcon>Переместить в проект…</MenuItem>,
        !rowMenu?.conv.shared && membership.has(rowMenu?.conv.id || '') && <MenuItem key="remove" disabled={moveBusy} onClick={() => chooseProject(null)}>Убрать из проекта</MenuItem>,
        <Divider key="divider" />,
        <MenuItem key="delete" sx={{ color: 'var(--bt-danger)' }} onClick={() => { const conv = rowMenu?.conv; closeMenu(); if (conv) setConfirmDelete(conv); }}><ListItemIcon sx={{ color: 'inherit' }}><Trash size={18} weight="bold" /></ListItemIcon>Удалить</MenuItem>,
      ]}
    </Menu>
    <Dialog open={!!confirmDelete} onClose={() => setConfirmDelete(null)} maxWidth="xs" fullWidth aria-labelledby="delete-conversation-title">
      <DialogTitle id="delete-conversation-title">Переместить беседу в корзину?</DialogTitle>
      <DialogContent><DialogContentText sx={{ overflowWrap: 'anywhere' }}>«{confirmDelete?.title}» можно будет восстановить в течение 30 дней.</DialogContentText></DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button autoFocus color="inherit" onClick={() => setConfirmDelete(null)}>Отмена</Button>
        <Button color="error" onClick={() => { if (confirmDelete) onDelete(confirmDelete.id); setConfirmDelete(null); }}>Удалить</Button>
      </DialogActions>
    </Dialog>
      <Drawer anchor="right" open={computerOpen} onClose={() => setComputerOpen(false)} PaperProps={{ sx: { width: { xs: '100%', sm: 440 }, maxWidth: '100%', bgcolor: 'background.paper', p: { xs: 2, sm: 3 } } }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}><Typography component="h2" sx={{ flex: 1, fontSize: 20, fontWeight: 600 }}>Бит Клиент</Typography><IconButton aria-label="Закрыть Бит Клиент" onClick={() => setComputerOpen(false)}><X size={22}/></IconButton></Box>
      <Typography sx={{ fontSize: 14, color: 'text.secondary', mb: 2 }}>Локальные беседы и задачи вашего компьютера. Подключение включается автоматически, когда приложение открыто.</Typography>
      <Box component="ol" sx={{ pl: 2.5, m: 0, mb: 2, fontSize: 14, lineHeight: 1.65 }}><li>Откройте Бит Клиент версии 0.9.8 или новее.</li><li>Войдите в тот же аккаунт, что и на сайте.</li><li>Откройте папку проекта. Здесь появятся его беседы Оркестратора.</li></Box>
      <Button component="a" href="/bitclient/" target="_blank" rel="noopener" variant="outlined" sx={{ alignSelf: 'flex-start', mb: 2 }}>Скачать Бит Клиент</Button>
      {computerOpen && <ComputerLink/>}
    </Drawer>
  </Box>;
}
