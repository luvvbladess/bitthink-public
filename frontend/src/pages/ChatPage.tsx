import { snippet, type Mention } from '../features/chat/PromptAssist';
import { useSearchParams } from 'react-router-dom';
import { DocumentPreview, useDocumentPreview } from '@/features/editor/DocumentPreview';
import { ResizablePanel } from '@/components/ResizablePanel';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Box, Button, Snackbar, Alert, Dialog, DialogActions, DialogContent, DialogTitle, Drawer, SwipeableDrawer, IconButton, Tooltip, MenuList, MenuItem, ListItemIcon, ListItemText, useMediaQuery, useTheme } from '@mui/material';
import { List as ListIcon, FileArrowDown, FileText, MagnifyingGlass, WarningCircle, SquareHalf, Users, ChatsCircle, FolderSimple, DotsThree, Plus, SidebarSimple, Sun, Moon, X, CaretRight } from '@phosphor-icons/react';
import { useColorMode } from '@/theme/ColorMode';
import { headerGroupBtnSx, headerGroupSx, headerIconBtnSx } from '@/theme/effects';
import { useQuery, useQueries, useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { ConversationTools, type ToolsMode } from '@/features/chat/ConversationTools';
import { useConversationHistory } from '@/features/chat/useConversationHistory';
import { measure } from '@/api/performance';
import { submissionId, confirmSubmission } from '@/features/chat/submissionReceipt';
import { useModePreferencesBusy, useModelsQuery, withSelectedMode } from '@/components/ModelSelector';
import { WorkspaceModeSwitch } from '@/components/WorkspaceModeSwitch';
import { useConversationNavigation } from '@/features/chat/useConversationNavigation';
import { ChatSidebar, type ConversationItem } from '@/features/chat/ChatSidebar';
import { CommandPalette } from '@/features/chat/CommandPalette';
import { loadBookmarks, toggleBookmark, type SavedBookmark } from '@/features/chat/bookmarks';
import { isChimeEnabled, playCompletionChime, setChimeEnabled } from '@/features/chat/completionChime';
import { AccountMenu } from '@/components/AccountMenu';
import { ChatWindow, DisplayMessage } from '@/features/chat/ChatWindow';
import { CanvasNavigation, canvasVisibility, rememberCanvasVisibility } from '@/features/chat/CanvasNavigation';
import { DesignCanvas, findStudioCanvas, studioCanvasVersions, type StudioCanvasSource } from '@/features/chat/DesignCanvas';
import { artifactContentKey, listConversationArtifacts, versionsForArtifact } from '@/features/chat/artifactExtractor';
import { ResultVersions, displayResultRequest, type ResultTarget, type ResultVersion } from '@/features/chat/ResultVersions';
import { MessageInput } from '@/features/chat/MessageInput';
import { chatHasLocalDraft, adoptNewComposerDraft } from '@/features/chat/useComposerDraft';
import { AttachmentInfo } from '@/features/chat/DocumentAttachment';
import { lastChatImageUrl } from '@/features/chat/chatImages';
import { useChatGeneration } from '@/features/chat/useChatGeneration';
import { projectConversation } from '@/features/chat/conversationProjection';
import { apiBlob, apiFetch, apiFormData, apiFormDataProgress, downloadBlob, exportDocx as requestDocx } from '@/api/client';
import { useAuthStore } from '@/stores/authStore';
import { CHAT_COL } from '@/features/chat/chatColumn';
import { QuotaNotice } from '@/features/chat/QuotaNotice';
import { ClarifyCard } from '@/features/chat/ClarifyCard';
import { isClarifyMessage, isClarifyReply, splitSearch } from '@/features/chat/clarify';
import { collectDialogueSources, parseSources, sourcesLabel } from '@/features/chat/sources';
import { SourcesSheet } from '@/features/chat/SourcesPanel';
import { dropJob } from '@/features/chat/liveJobs';
import { DialogueJumpChip, DialogueJumpSheet } from '@/features/chat/DialogueJumpSheet';
import { MIN_DIALOGUE_QUESTIONS, type DialogueJumpFn } from '@/features/chat/dialogueNav';
import { BRAND_NAME, NEW_CHAT_TITLE } from '@/brand';
import { ShareDialog } from '@/features/chat/ShareDialog';
import { DocumentEditorDialog } from '@/features/editor/DocumentEditor';
import { ConversationFilesDrawer, type ConversationFile, type FilesScope } from '@/features/editor/ConversationFiles';
import { RoomChat } from '@/features/chat/RoomChat';
import { ProjectWorkspace, type ProjectItem, type ProjectSpace } from '@/features/chat/ProjectWorkspace';
import { ProjectContextControl } from '@/features/chat/ProjectContextControl';
import type { CloudTask } from '@/features/chat/CloudTaskBar';
import type { ResultEditRequest } from '@/features/chat/projectResultLinks';
import type { ProjectCitation } from '@/features/chat/EvidenceLink';
import { applyPageMeta } from '@/seo';
import { useVisualViewport } from '@/features/chat/useVisualViewportHeight';
import { useWorkspaceWidth } from '@/features/chat/workspaceWidth';
import { isOrchestratorProfile, ConversationModeContext, useConversationMode, conversationMode, rememberConversationMode, visibleConversationMode } from '@/features/chat/conversationMode';
import { takeFirstQuestion } from '@/features/chat/firstQuestion';

function keepLiveUploads(current: DisplayMessage[], derived: DisplayMessage[]): DisplayMessage[] {
  const uploads = current.filter((message) => (
    message.attachment?.status === 'uploading' && !derived.some((item) => item.id === message.id)
  ));
  return uploads.length ? [...derived, ...uploads] : derived;
}

export default function ChatPage() {
  const [toolsMode, setToolsMode] = useState<ToolsMode | null>(null);
  const [toolsQuery, setToolsQuery] = useState('');
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const composerAddFilesRef = useRef<((files: FileList | File[]) => void) | null>(null);
  const [globalDragOver, setGlobalDragOver] = useState(false);
  const globalDragDepthRef = useRef(0);
  const [starterPrompt, setStarterPrompt] = useState<string | null>(null);
  const [deletedChat, setDeletedChat] = useState<string | null>(null);
  const deliveryRef = useRef({ payload: '', key: '' });
  const navigationTime = useRef<number | null>(null);
  const [locationParams] = useSearchParams();
  const hasProfile = useAuthStore((state) => Boolean(state.user));
  const [projectPanel, setProjectPanel] = useState<string | null>(null);
  const { activeConvId, setActiveConvId, activeConvRef, selectionRequestRef, openNewChat, setSearchParams,
    conversationsQuery, conversations, activateMutation } = useConversationNavigation({
      onExternalSelection: () => setProjectPanel(null),
      onPersistError: text => setProjectNotice({ text, warning: true }),
    });
  const { height: visualViewportHeight, offsetTop: visualViewportTop } = useVisualViewport();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const compactCanvas = useMediaQuery(theme.breakpoints.down('lg'));
  const { file: previewFile, close: closePreview } = useDocumentPreview();
  const [panelExpanded, setPanelExpanded] = useState(false);
  const previewConversation = previewFile?.conversationId || activeConvId;
  const documentPanel = Boolean(previewFile && projectPanel === null);
  useEffect(() => { setPanelExpanded(false); }, [previewFile, activeConvId]);
  useEffect(() => { closePreview(); }, [activeConvId, closePreview]);
  // Sources dock beside the reply only when the 768px reading column plus its
  // gutters still fit next to the sidebar and a 292px panel. Narrower screens
  // open them from the header instead of squeezing the text.
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem('bt-sidebar-collapsed') === 'true'; } catch { return false; }
  });
  const changeSidebar = (collapsed: boolean) => {
    setSidebarCollapsed(collapsed);
    try { localStorage.setItem('bt-sidebar-collapsed', String(collapsed)); } catch { /* Storage is optional. */ }
  };
  const [sourcesSheetOpen, setSourcesSheetOpen] = useState(false);
  const [chipsHost, setChipsHost] = useState<HTMLElement | null>(null);
  const [dialogueSheetOpen, setDialogueSheetOpen] = useState(false);
  useEffect(() => {
    if (previewFile) { setProjectPanel(null); }
  }, [previewFile]);
  const dialogueJumpRef = useRef<DialogueJumpFn | null>(null);
  const [sourceMessageId, setSourceMessageId] = useState<string | undefined>();
  const branchQuote = useRef<string | null>(null);
  const [selectionQuote, setSelectionQuote] = useState<{ text: string } | null>(null);
  const sendingRef = useRef(new Set<string>());
  const [sendFailures, setSendFailures] = useState<Record<string, string>>({});
  const uploadedFilesRef = useRef(new WeakMap<File, Set<string>>());
  const [resultTarget, setResultTarget] = useState<{ target: ResultTarget; edit: boolean } | null>(null);
  const [resultEdit, setResultEdit] = useState<ResultEditRequest | null>(null);
  const [projectCitation, setProjectCitation] = useState<ProjectCitation | null>(null);
  const taskEnrollmentRef = useRef({ payload: '', key: '' });
  const lastCloudState = useRef<{ id: string; status: string } | null>(null);
  const prevThinkingRef = useRef(false);
  const [projectOpenError, setProjectOpenError] = useState('');
  const [projectExpanded, setProjectExpanded] = useState(false);
  const projectRequestRef = useRef(0);
  const projectsQuery = useQuery<ProjectItem[]>({ queryKey: ['projects'], queryFn: () => apiFetch('/projects') });

  useEffect(() => {
    applyPageMeta({
      title: `Чат – ${BRAND_NAME}`,
      canonicalPath: '/chat',
      noindex: true,
    });
  }, []);
  const [displayMessages, setDisplayMessages] = useState<DisplayMessage[]>([]);
  const [displayConversationId, setDisplayConversationId] = useState<string | undefined>();
  const [forcedEditUrl, setForcedEditUrl] = useState<string | null>(null);
  const [skipLastImage, setSkipLastImage] = useState(false);
  const [imageModeRequest, setImageModeRequest] = useState(0);
  const { data: accountModels } = useModelsQuery();
  const modeAccount = useAuthStore(state => state.user?.id || state.user?.email || 'anonymous');
  const [bookmarks, setBookmarks] = useState<SavedBookmark[]>(() => loadBookmarks(modeAccount));
  const [bookmarkToast, setBookmarkToast] = useState('');
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => isChimeEnabled());
  useEffect(() => { setBookmarks(loadBookmarks(modeAccount)); }, [modeAccount]);
  const bookmarkedIds = useMemo(() => new Set(bookmarks.map((b) => b.id)), [bookmarks]);
  const handleToggleBookmark = (msg: DisplayMessage) => {
    if (!activeConvId) return;
    const excerpt = msg.content.replace(/[#>*_`~]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Ответ Bit Think';
    const { items, saved } = toggleBookmark(modeAccount, {
      id: msg.id,
      conversationId: activeConvId,
      conversationTitle: activeConversation?.title || 'Диалог',
      messageId: msg.message_id,
      excerpt,
    });
    setBookmarks(items);
    setBookmarkToast(saved ? 'Сохранено в закладки · открыть в Ctrl+K' : 'Убрано из закладок');
  };
  const pinKey = `bt:pinned-chats:${modeAccount}`;
  const [pinChange, setPinChange] = useState<{ key: string; ids: string[] }>();
  const pinnedIds = useMemo(() => {
    if (pinChange?.key === pinKey) return pinChange.ids;
    try {
      const value: unknown = JSON.parse(localStorage.getItem(pinKey) || '[]');
      return Array.isArray(value) ? Array.from(new Set(value.filter((id): id is string => typeof id === 'string' && Boolean(id)))) : [];
    } catch { return []; }
  }, [pinChange, pinKey]);
  const togglePin = (id: string) => {
    const ids = pinnedIds.includes(id) ? pinnedIds.filter(item => item !== id) : [id, ...pinnedIds];
    setPinChange({ key: pinKey, ids });
    try { localStorage.setItem(pinKey, JSON.stringify(ids)); } catch { /* retain the change for this session */ }
  };
  const pinnedDetails = useQueries({
    queries: conversationsQuery.isFetched ? pinnedIds.filter(id => !conversations.some(chat => chat.id === id)).map(id => ({
      queryKey: ['conversation-summary', id],
      queryFn: ({ signal }: { signal: AbortSignal }) => apiFetch(`/conversations/${encodeURIComponent(id)}/summary`, { signal, timeoutMs: 15000 }) as Promise<ConversationItem>,
      staleTime: 30_000,
      retry: false,
    })) : [],
  });
  const sidebarConversations = [...conversations, ...pinnedDetails.flatMap(item => item.data?.id && !item.isError ? [item.data] : [])];
  const draftModeKey = `${modeAccount}:draft`;
  const modeKey = activeConvId ? `${modeAccount}:chat:${activeConvId}` : draftModeKey;
  const initialModeChat = useRef(activeConvId);
  const savedMode = useConversationMode(modeKey, activeConvId);
  const isInitialChat = !!activeConvId && activeConvId === initialModeChat.current;
  const preferredMode = visibleConversationMode(savedMode ?? (isInitialChat ? accountModels?.selected : undefined) ?? 'auto');
  const selectedMode = (preferredMode === 'docgen' && !accountModels?.docgenAvailable)
    || accountModels?.models.some(model => model.id === preferredMode && !model.available) ? 'auto' : preferredMode;
  const workspaceWidth = useWorkspaceWidth(isOrchestratorProfile(selectedMode));
  const models = accountModels && withSelectedMode(accountModels, selectedMode);
  useEffect(() => {
    if (isInitialChat && accountModels && !conversationMode(modeKey, activeConvId)) {
      rememberConversationMode(modeKey, accountModels.selected || 'auto');
    }
  }, [accountModels, modeKey, activeConvId, isInitialChat]);
  const preferencesBusy = useModePreferencesBusy();
  const isDocgen = models?.selected === 'docgen';
  const modelsRef = useRef(models);
  modelsRef.current = models;
  const latestCanvas = useMemo(() => displayConversationId === activeConvId ? findStudioCanvas(displayMessages) : null, [displayMessages, displayConversationId, activeConvId]);
  const serverCanvasVersions = useMemo(() => displayConversationId === activeConvId ? studioCanvasVersions(displayMessages) : [], [displayMessages, displayConversationId, activeConvId]);
  const [selectedCanvas, setSelectedCanvas] = useState<StudioCanvasSource | null>(null);
  const canvasSource = displayConversationId === activeConvId ? (selectedCanvas || latestCanvas) : null;
  const canvasVersions = useMemo(
    () => displayConversationId === activeConvId ? versionsForArtifact(displayMessages, canvasSource, serverCanvasVersions) : [],
    [displayMessages, displayConversationId, activeConvId, canvasSource, serverCanvasVersions],
  );
  const conversationArtifacts = useMemo(
    () => displayConversationId === activeConvId ? listConversationArtifacts(displayMessages, serverCanvasVersions) : [],
    [displayMessages, displayConversationId, activeConvId, serverCanvasVersions],
  );
  // Track latest inline artifact version count so edits automatically advance to the newest version
  const prevInlineLenRef = useRef<{ groupKey: string; count: number }>({ groupKey: '', count: 0 });
  useEffect(() => {
    if (!selectedCanvas || selectedCanvas.url || !selectedCanvas.groupKey) {
      prevInlineLenRef.current = { groupKey: '', count: 0 };
      return;
    }
    const gKey = selectedCanvas.groupKey;
    const count = canvasVersions.length;
    if (prevInlineLenRef.current.groupKey === gKey && count > prevInlineLenRef.current.count && count > 0) {
      const newest = canvasVersions[count - 1];
      if (newest && artifactContentKey(newest) !== artifactContentKey(selectedCanvas)) {
        setSelectedCanvas(newest);
      }
    }
    prevInlineLenRef.current = { groupKey: gKey, count };
  }, [selectedCanvas, canvasVersions]);
  useEffect(() => setSelectedCanvas(null), [activeConvId, latestCanvas?.url, latestCanvas?.html]);
  const [canvasVisibleById, setCanvasVisibleById] = useState(canvasVisibility);
  const canvasVisible = Boolean(canvasSource && activeConvId && canvasVisibleById[activeConvId] !== false);
  const closeCanvas = () => {
    setPanelExpanded(false);
    if (activeConvId) setCanvasVisibleById(current => rememberCanvasVisibility(current, activeConvId, false));
  };
  const openCanvas = (source: StudioCanvasSource) => {
    closePreview();
    setProjectPanel(null);
    setPanelExpanded(false);
    setSelectedCanvas(source);
    if (activeConvId) setCanvasVisibleById(current => rememberCanvasVisibility(current, activeConvId, true));
  };
  const [exporting, setExporting] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [roomOpenById, setRoomOpenById] = useState<Record<string, boolean>>({});
  const [helpOpen, setHelpOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [filesScope, setFilesScope] = useState<FilesScope>('chat');
  useEffect(() => {
    const externalResult = Number(locationParams.get('result'));
    const name = locationParams.get('file');
    const showLibrary = locationParams.get('library') === '1';
    const openExternalResult = Boolean(activeConvId && activeConvId === locationParams.get('c') && Number.isSafeInteger(externalResult) && externalResult > 0 && name && name.length <= 255);
    if (!showLibrary && !openExternalResult) return;
    if (showLibrary) { setFilesScope('all'); setFilesOpen(true); }
    if (openExternalResult && activeConvId && name) {
      setResultTarget({ target: { conversationId: activeConvId, messageId: externalResult, name }, edit: locationParams.get('edit') === '1' });
    }
    const params = new URLSearchParams(locationParams);
    for (const key of ['library', 'result', 'file', 'edit']) params.delete(key);
    setSearchParams(params, { replace: true });
  }, [activeConvId, locationParams, setSearchParams]);
  const [moreOpen, setMoreOpen] = useState(false);
  // The composer floats over the message list and grows (long drafts, the mode
  // hint under it, the clarify card). Publish its real height so the list's
  // bottom padding and the scroll arrows follow it instead of a fixed guess.
  const composerDockRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const dock = composerDockRef.current;
    const column = dock?.parentElement;
    if (!dock || !column || typeof ResizeObserver === 'undefined') return;
    const publish = () => {
      const height = Math.ceil(dock.getBoundingClientRect().height);
      column.style.setProperty('--bt-composer-h', `${height}px`);
      // The dock already includes its fade strip on top; a small gap is enough.
      column.style.setProperty('--bt-composer-h-pad', `${height + 16}px`);
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(dock);
    return () => observer.disconnect();
  }, []);
  // Keep the same composer as it moves from the opening screen to the bottom dock.
  const [slotEl, setSlotEl] = useState<HTMLElement | null>(null);
  const [slotTop, setSlotTop] = useState<number | null>(null);
  const [hasComposerDraft, setHasComposerDraft] = useState(false);
  useLayoutEffect(() => {
    const dock = composerDockRef.current;
    const column = dock?.parentElement;
    if (!slotEl || !dock || !column) {
      setSlotTop(null);
      return;
    }
    const measure = () => {
      const top = slotEl.getBoundingClientRect().top - column.getBoundingClientRect().top;
      const fits = top + dock.getBoundingClientRect().height <= column.getBoundingClientRect().height - 8;
      const next = fits ? top : null;
      setSlotTop((prev) => (prev === next || (prev !== null && next !== null && Math.abs(prev - next) < 0.5) ? prev : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(slotEl);
    if (slotEl.parentElement) observer.observe(slotEl.parentElement);
    observer.observe(column);
    // The placeholder can move when the greeting scrolls on a short screen.
    // Keep the parked composer aligned with it, not only when sizes change.
    column.addEventListener('scroll', measure, true);
    return () => { observer.disconnect(); column.removeEventListener('scroll', measure, true); };
  }, [slotEl]);
  const composerInSlot = slotEl !== null && slotTop !== null;
  const colorMode = useColorMode();
  // Id of the assistant message currently being replaced by a regenerate — hidden
  // from `base` below so the old answer doesn't flash alongside the new one while
  // the server hasn't confirmed the deletion/replacement yet.
  const [regeneratingId, setRegeneratingId] = useState<number | null>(null);
  const queryClient = useQueryClient();
  const { setJobs, jobErrors, setJobErrors, pendingContent, thinking, statusText, generatingIds,
    patchJob, finishJob, send, submit, wsStatus, waitUntilReady, ignoreByConvRef, imageAbortRef, imageBaselineRef, httpJobsRef } = useChatGeneration({
      activeConvId, setActiveConvId, setSearchParams, setRegeneratingId, setDisplayMessages,
    });


  const activeConversation = conversations.find((conversation) => conversation.id === activeConvId);
  const sharedRoom = Boolean(activeConversation?.shared);
  useEffect(() => {
    const baseTitle = activeConversation?.title ? `${activeConversation.title} · ${BRAND_NAME}` : `Чат – ${BRAND_NAME}`;
    if (thinking) {
      document.title = `⏳ Думает… · ${BRAND_NAME}`;
    } else if (prevThinkingRef.current && document.hidden) {
      document.title = `✓ Ответ готов · ${BRAND_NAME}`;
      if (soundEnabled) playCompletionChime();
    } else {
      document.title = baseTitle;
    }
    prevThinkingRef.current = thinking;
  }, [thinking, activeConversation?.title, soundEnabled]);
  useEffect(() => {
    const onVisibility = () => {
      if (!document.hidden && !thinking) {
        document.title = activeConversation?.title ? `${activeConversation.title} · ${BRAND_NAME}` : `Чат – ${BRAND_NAME}`;
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [thinking, activeConversation?.title]);
  const projectBinding = useQuery<{ project_id: string | null }>({ queryKey: ['project-chat', activeConvId], queryFn: () => apiFetch(`/projects/chat/${activeConvId}`), enabled: !!activeConvId && !sharedRoom });
  const cloudTasks = useQuery<CloudTask[]>({ queryKey: ['computer-tasks'], queryFn: () => apiFetch('/computer/tasks'), enabled: !sharedRoom,
    refetchInterval: query => query.state.data?.some(t => ['queued', 'running'].includes(t.status)) ? 3000 : 15000 });
  const openConversationTools = (mode: ToolsMode, query = '') => {
    setToolsQuery(query);
    setToolsMode(mode);
    if (isMobile) setSidebarOpen(false);
  };
  const handleCreateRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    const handleShortcuts = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || document.querySelector('[aria-modal="true"]')) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && (event.key.toLowerCase() === 'k' || event.code === 'KeyK')) {
        event.preventDefault();
        setCommandPaletteOpen(prev => !prev);
        setSidebarOpen(false);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && (event.key.toLowerCase() === 'o' || event.code === 'KeyO')) {
        event.preventDefault();
        handleCreateRef.current?.();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && (event.key.toLowerCase() === 'b' || event.code === 'KeyB')) {
        if (!isMobile) {
          event.preventDefault();
          changeSidebar(!sidebarCollapsed);
        }
        return;
      }
      const active = document.activeElement as HTMLElement | null;
      const tag = active?.tagName;
      const typingInField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(active?.isContentEditable);
      if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
        if (typingInField) return;
        const composerInput = document.querySelector<HTMLTextAreaElement>('[data-workspace-composer] textarea');
        if (!composerInput || composerInput.disabled) return;
        event.preventDefault();
        composerInput.focus();
        return;
      }
      // Type-anywhere auto-focus: typing a letter/digit immediately focuses the composer.
      if (!typingInField && !event.ctrlKey && !event.metaKey && !event.altKey && event.key.length === 1 && event.key !== ' ') {
        const composerInput = document.querySelector<HTMLTextAreaElement>('[data-workspace-composer] textarea');
        if (composerInput && !composerInput.disabled) {
          composerInput.focus();
        }
      }
    };
    window.addEventListener('keydown', handleShortcuts);
    return () => window.removeEventListener('keydown', handleShortcuts);
  }, [isMobile, sidebarCollapsed]);
  const canOpenTasks = !sharedRoom && (models?.computerAvailable || Boolean(cloudTasks.data?.length) || generatingIds.length > 0);
  const openTasks = canOpenTasks ? () => openConversationTools('tasks') : undefined;
  const recentFiles = useQuery<ConversationFile[]>({
    queryKey: ['conversation-files', 'recent-results', modeAccount],
    queryFn: () => apiFetch('/conversations/library?results_only=true&limit=3'),
    enabled: !activeConvId && conversations.length > 0, staleTime: 30000,
  });
  const currentCloudTask = cloudTasks.data?.find(task => task.conversation_id === activeConvId && ['queued', 'running'].includes(task.status))
    || cloudTasks.data?.find(task => task.conversation_id === activeConvId);
  useEffect(() => {
    if (!currentCloudTask || !activeConvId) { lastCloudState.current = null; return; }
    const previous = lastCloudState.current;
    if (['queued', 'running'].includes(currentCloudTask.status)) {
      ignoreByConvRef.current.delete(activeConvId);
      patchJob(activeConvId, { thinking: true, userText: currentCloudTask.prompt, statusText: currentCloudTask.progress || 'Задача в очереди' });
    } else if (previous?.id === currentCloudTask.id && ['queued', 'running'].includes(previous.status)) {
      finishJob(activeConvId);
      queryClient.invalidateQueries({ queryKey: ['messages', activeConvId] });
      queryClient.invalidateQueries({ queryKey: ['project-context', activeConvId] });
    }
    lastCloudState.current = { id: currentCloudTask.id, status: currentCloudTask.status };
  }, [activeConvId, currentCloudTask?.id, currentCloudTask?.status, currentCloudTask?.run_number]);
  const canSplitProject = useMediaQuery('(min-width: 1280px)');
  const projectSideBySide = canSplitProject && !projectExpanded;
  const messagesQuery = useConversationHistory(activeConvId, thinking, sharedRoom, locationParams.get('m'));
  const messagesReady = Boolean(activeConvId) && messagesQuery.data !== undefined && !messagesQuery.isPlaceholderData;
  const messages = messagesReady ? (messagesQuery.data ?? []) : [];
  useEffect(() => {
    if (messagesReady && navigationTime.current !== null) { measure('conversation_open', performance.now() - navigationTime.current); navigationTime.current = null; }
  }, [messagesReady, activeConvId]);
  // A missing history is a loading state, not a new conversation. Cached query
  // data can also arrive one render before its display projection is installed.
  const restoringConversation = false;
  const conversationListFailed = !activeConvId && conversationsQuery.isError && !conversationsQuery.data;
  const historyPending = conversationListFailed || restoringConversation || Boolean(activeConvId && (!messagesReady || displayConversationId !== activeConvId));

  useLayoutEffect(() => {
    setDisplayMessages([]);
    setDisplayConversationId(undefined);
    setSelectionQuote(null);
    setForcedEditUrl(null);
    setSkipLastImage(false);
    setRegeneratingId(null);
    setSourceMessageId(undefined);
    setSourcesSheetOpen(false);
  }, [activeConvId]);

  useLayoutEffect(() => {
    if (!activeConvId || !messagesReady) return;
    const projection = projectConversation({
      messages, pending: pendingContent, conversationId: activeConvId, regeneratingId, error: jobErrors[activeConvId],
      imageBaseline: imageBaselineRef.current[activeConvId], socketOpen: wsStatus === 'open', httpJob: httpJobsRef.current.has(activeConvId),
    });
    setDisplayConversationId(activeConvId);
    setDisplayMessages(current => keepLiveUploads(current, projection.messages));
    if (projection.recovered) {
      setRegeneratingId(null);
      finishJob(activeConvId);
      delete imageBaselineRef.current[activeConvId];
    }
    if (projection.persistence === 'drop') setJobs(previous => dropJob(previous, activeConvId));
    if (projection.persistence === 'keep-file') patchJob(activeConvId, { text: '', userText: '', thinking: false, file: pendingContent.file });
  }, [activeConvId, messages, messagesReady, pendingContent, regeneratingId, jobErrors, wsStatus]);

  const createMutation = useMutation({
    mutationFn: () => apiFetch('/conversations', { method: 'POST', body: JSON.stringify({ title: NEW_CHAT_TITLE }) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['conversations'] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/conversations/${id}`, { method: 'DELETE' }),
    onError: () => setProjectNotice({ text: 'Не удалось переместить беседу в корзину. Попробуйте ещё раз.', warning: true }),
    onSuccess: (_, deletedId) => {
      queryClient.setQueriesData<InfiniteData<ConversationItem[]>>({ queryKey: ['conversations', 'pages'] }, previous => previous ? ({ ...previous, pages: previous.pages.map(page => page.filter(item => item.id !== deletedId)) }) : previous);
      queryClient.removeQueries({ queryKey: ['conversation-summary', deletedId] });
      if (pinnedIds.includes(deletedId)) togglePin(deletedId);
      setDeletedChat(deletedId);
      queryClient.invalidateQueries({ queryKey: ['trash'] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
      if (activeConvId === deletedId) {
        setActiveConvId(undefined);
        setSearchParams({}, { replace: true });
        setDisplayMessages([]);
      }
    },
  });

  const renameMutation = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      apiFetch(`/conversations/${id}`, { method: 'PATCH', body: JSON.stringify({ title }) }),
    onSuccess: (_, { id }) => Promise.all([
      queryClient.invalidateQueries({ queryKey: ['conversations'] }),
      queryClient.invalidateQueries({ queryKey: ['conversation-summary', id] }),
    ]),
  });

  useEffect(() => {
    setForcedEditUrl(null);
    const quote = !activeConvId && branchQuote.current;
    branchQuote.current = null;
    setSkipLastImage(Boolean(quote));
    setSelectionQuote(quote ? { text: quote } : null);
  }, [activeConvId]);


  const handleSelect = async (id: string, messageId?: number) => {
    navigationTime.current = performance.now();
    ++selectionRequestRef.current;
    setProjectPanel(null);
    // Tapping the chat that is already open must not blank it: activeConvId stays the
    // same, so nothing would refill displayMessages afterwards.
    if (id === activeConvId) {
      if (messageId) setSearchParams({ c: id, m: String(messageId) });
      void activateMutation.mutateAsync(id).catch(() => setProjectNotice({ text: 'Не удалось сохранить выбранную беседу. Проверьте соединение.', warning: true }));
      if (isMobile) setSidebarOpen(false);
      return;
    }
    setActiveConvId(id);
    setSearchParams({ c: id, ...(messageId ? { m: String(messageId) } : {}) });
    setDisplayMessages([]);
    setSourceMessageId(undefined);
    setSourcesSheetOpen(false);
    if (isMobile) setSidebarOpen(false);
  };

  const handleCreate = async (targetProject?: string | null) => {
    ++selectionRequestRef.current;
    ++projectRequestRef.current;
    setProjectPanel(null);
    setActiveConvId(undefined);
    setSearchParams(targetProject ? { new: '1', project: targetProject } : { new: '1' });
    setDisplayMessages([]);
    setSourceMessageId(undefined);
    setSourcesSheetOpen(false);
    setProjectNotice(null);
    if (isMobile) setSidebarOpen(false);
  };
  handleCreateRef.current = () => {
    void handleCreate(null);
  };

  useEffect(() => {
    if (openNewChat && hasProfile && locationParams.get('start') === '1') {
      const question = takeFirstQuestion();
      if (question) setStarterPrompt(question);
    }
  }, [openNewChat, hasProfile, locationParams]);

  const moveChatToProject = async (cid: string, pid: string | null) => {
    await apiFetch(`/projects/chat/${cid}`, { method: 'PUT', body: JSON.stringify({ project_id: pid }) });
    ++projectRequestRef.current;
    if (cid === activeConvId) setProjectPanel(null);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['projects'] }),
      queryClient.invalidateQueries({ queryKey: ['project-chat', cid] }),
      queryClient.invalidateQueries({ queryKey: ['project-workspace'] }),
    ]);
  };

  const [projectNotice, setProjectNotice] = useState<{ text: string; warning: boolean } | null>(null);
  const handleProjectDeleted = (pid: string, cleanupPending = false) => {
    ++projectRequestRef.current;
    if (projectPanel === pid) { setProjectPanel(null); setProjectOpenError(''); }
    if (projectBinding.data?.project_id === pid && activeConvId) queryClient.setQueryData(['project-chat', activeConvId], { project_id: null });
    queryClient.setQueryData<ProjectItem[]>(['projects'], old => old?.filter(p => p.id !== pid));
    setProjectNotice({ text: cleanupPending ? 'Проект удалён, беседы сохранены. Очистка копий файлов пока не завершена.' : 'Проект удалён. Беседы сохранены в разделе «Беседы вне проектов».', warning: cleanupPending });
  };

  const openProject = async (pid: string) => {
    const request = ++projectRequestRef.current;
    setProjectPanel(pid); setSidebarOpen(false); setProjectOpenError('');
    try {
      const space = await apiFetch(`/projects/${pid}/workspace`) as ProjectSpace;
      const cid = space.chats.find(chat => chat.id === activeConvId)?.id || space.chats[0]?.id;
      if (request !== projectRequestRef.current) return;
      if (!cid) {
        await handleCreate(pid);
        setProjectPanel(pid);
        return;
      }
      await handleSelect(cid);
      if (request !== projectRequestRef.current) return;
      setProjectPanel(pid);
      queryClient.invalidateQueries({ queryKey: ['project-chat'] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      queryClient.invalidateQueries({ queryKey: ['project-workspace', pid] });
    } catch {
      if (request === projectRequestRef.current) setProjectOpenError('Не удалось открыть беседу проекта. Выберите проект ещё раз, чтобы повторить.');
    }
  };

  const handleSend = async (rawText: string, files: File[] = [], mode: 'chat' | 'image' = 'chat', canvasEdit = false, fromComposer = false, revision?: { imageUrl?: string; onStarted?: () => void }): Promise<boolean> => {
    if (preferencesBusy || !models) { setProjectNotice({ text: 'Дождитесь загрузки и сохранения режима, затем отправьте сообщение.', warning: true }); return false; }
    if (locationParams.has('m') && activeConvId) setSearchParams({ c: activeConvId });
    const text = rawText || (files.length ? 'Проанализируй прикреплённые файлы.' : '');
    const sendKey = activeConvId || 'new';
    if (!text || sendingRef.current.has(sendKey) || thinking || (activeConvId && !messagesReady)) return false;
    sendingRef.current.add(sendKey);
    setSendFailures(previous => ({ ...previous, [activeConvId || 'new']: '' }));
    let optimisticId: string | undefined;
    let conversationId = activeConvId;
    const selection = selectionRequestRef.current;
    const owner = useAuthStore.getState().user;
    try {
      if (!conversationId) {
        const conversation = await createMutation.mutateAsync();
        conversationId = conversation.id;
        const account = useAuthStore.getState().user;
        if (!account || (account.id || account.email) !== (owner?.id || owner?.email)) return false;
        const project = locationParams.get('project');
        if (project) {
          await apiFetch(`/projects/chat/${conversationId}`, { method: 'PUT', body: JSON.stringify({ project_id: project }) });
          void queryClient.invalidateQueries({ queryKey: ['projects'] });
        }
        adoptNewComposerDraft(account.id || account.email || 'anonymous', conversationId!);
        rememberConversationMode(`${modeAccount}:chat:${conversationId}`, selectedMode);
        if (conversationMode(draftModeKey) === selectedMode) rememberConversationMode(draftModeKey);
        if (selection === selectionRequestRef.current) {
          setActiveConvId(conversationId);
          setSearchParams({ c: conversationId! }, { replace: true });
        }
      }
      if (!conversationId) throw new Error('не удалось создать беседу');
      ignoreByConvRef.current.delete(conversationId);
      setJobErrors((prev) => {
        if (!prev[conversationId!]) return prev;
        const next = { ...prev };
        delete next[conversationId!];
        return next;
      });
      imageBaselineRef.current[conversationId] = new Set(displayMessages.map((message) => message.id));

      // Resolve the conversation before touching the optimistic UI. This keeps
      // a newly uploaded file and its prompt in the same stable chat instead of
      // briefly falling back to the empty state during the id transition.
      optimisticId = `pending-user-${Date.now()}`;
      if (selection === selectionRequestRef.current) setDisplayMessages((current) => [
        ...current,
        { id: optimisticId!, role: 'user' as const, content: text },
      ]);
      patchJob(conversationId, {
        thinking: true,
        userText: text,
        text: '',
        statusText: files.length ? 'Готовлю файлы' : 'Думаю',
        file: undefined,
        reasoning: undefined,
        search: undefined,
      });

      if (mode === 'image') {
        httpJobsRef.current.add(conversationId);
        const imageFiles = files.filter((file) => file.type.startsWith('image/'));
        const sourceUrl = imageFiles.length
          ? undefined
          : (revision?.imageUrl || forcedEditUrl || (!skipLastImage ? lastChatImageUrl(displayMessages) : undefined));
        patchJob(conversationId, {
          statusText: imageFiles.length || sourceUrl ? 'Меняю изображение' : 'Рисую изображение',
        });
        const abort = new AbortController();
        imageAbortRef.current = abort;
        revision?.onStarted?.();
        const timeoutMs = 210_000;
        let data: { url?: string; kind?: string; message?: { id?: string } };
        try {
          if (imageFiles.length) {
            const formData = new FormData();
            formData.append('prompt', text);
            formData.append('conversation_id', conversationId);
            imageFiles.forEach((file) => formData.append('files', file));
            const res = await apiFormData('/media/images/edit', formData, { signal: abort.signal, timeoutMs });
            if (!res.ok) {
              const errData = await res.json().catch(() => ({}));
              throw new Error(errData.detail || errData.message || 'не удалось изменить изображение');
            }
            data = await res.json();
          } else {
            data = await apiFetch('/media/images/generate', {
              method: 'POST',
              body: JSON.stringify({
                prompt: text,
                conversation_id: conversationId,
                ...(sourceUrl ? { source_urls: [sourceUrl] } : {}),
              }),
              signal: abort.signal,
              timeoutMs,
            });
          }
        } finally {
          if (imageAbortRef.current === abort) imageAbortRef.current = null;
        }
        const caption = data.kind === 'edit' ? 'Отредактированное изображение' : 'Сгенерированное изображение';
        if (data.url && activeConvRef.current === conversationId) {
          setDisplayMessages((current) => {
            const withoutPending = current.filter((message) => message.id !== optimisticId);
            if (withoutPending.some((message) => message.content.includes(data.url!))) return withoutPending;
            return [
              ...withoutPending,
              { id: optimisticId!, role: 'user' as const, content: text },
              { id: data.message?.id || `img-${Date.now()}`, role: 'assistant' as const, content: `![${caption}](${data.url})` },
            ];
          });
        }
        setForcedEditUrl(null);
        setSkipLastImage(false);
        finishJob(conversationId);
        queryClient.invalidateQueries({ queryKey: ['messages', conversationId] });
        queryClient.invalidateQueries({ queryKey: ['conversations'] });
        return true;
      }
      if (files.length) {
        const uploaded = await handleFileUpload(files, conversationId, true, revision ? 'director' : undefined);
        if (!uploaded) throw new Error('не удалось загрузить вложения');
        patchJob(conversationId, { statusText: `[file] Получено файлов: ${files.length}` });
      }
      if ((revision || models?.selected === 'director') && !sharedRoom && !canvasEdit && !selectionQuote) {
        const payload = JSON.stringify({ prompt: text, conversation_id: conversationId });
        if (taskEnrollmentRef.current.payload !== payload) taskEnrollmentRef.current = { payload, key: crypto.randomUUID() };
        const task = await apiFetch('/computer/tasks', { method: 'POST', body: JSON.stringify({ prompt: text, conversation_id: conversationId, idempotency_key: taskEnrollmentRef.current.key }) }) as CloudTask;
        queryClient.setQueryData<CloudTask[]>(['computer-tasks'], old => [task, ...(old || []).filter(item => item.id !== task.id)]);
        taskEnrollmentRef.current = { payload: '', key: '' };
        patchJob(conversationId, { statusText: '[work] Поручение принято в облаке' });
        return true;
      }
      // Long multi-file uploads can outlive a WS reconnect. Wait until auth
      // completes before treating the send as delivered.
      const ready = await waitUntilReady(45000);
      if (!ready) throw new Error('нет соединения с сервером, попробуйте ещё раз');
      const payload = { content: text, conversation_id: conversationId, model: revision ? 'director' : canvasEdit ? 'auto' : models.selected,
        ...(!selectionQuote && canvasVisible && canvasSource?.url ? { canvas_target: canvasSource.url } : {}) };
      const operation = JSON.stringify(payload);
      if (deliveryRef.current.payload !== operation) deliveryRef.current = { payload: operation, key: submissionId(operation) };
      patchJob(conversationId, { statusText: 'Отправляется…' });
      await submit('message', payload, deliveryRef.current.key);
      confirmSubmission(operation);
      deliveryRef.current = { payload: '', key: '' };
      queryClient.invalidateQueries({ queryKey: ['messages', conversationId] });
      return true;
    } catch (error: any) {
      const targetConvId = conversationId;
      finishJob(targetConvId);
      queryClient.invalidateQueries({ queryKey: ['messages', targetConvId] });
      const aborted = /остановлен|ожидания/i.test(error?.message || '');
      const errorText = aborted && mode === 'image'
        ? (error?.message?.includes('ожидания') ? 'Картинка рисуется слишком долго. Попробуйте ещё раз или упростите описание.' : 'Генерация остановлена.')
        : `Не удалось отправить сообщение: ${error?.message || 'ошибка соединения'}`;
      if (fromComposer) {
        setSendFailures(previous => ({ ...previous, [targetConvId || 'new']: errorText }));
      } else if (targetConvId) {
        setJobErrors(previous => ({ ...previous, [targetConvId]: errorText }));
      } else {
        setProjectNotice({ text: errorText, warning: true });
      }
      if (activeConvRef.current === targetConvId) {
        setDisplayMessages(current => {
          const messages = current.filter(message => message.id !== optimisticId);
          return fromComposer ? messages : [...messages, { id: `err-${Date.now()}`, role: 'assistant', content: errorText }];
        });
      }
      return false;
    } finally {
      sendingRef.current.delete(sendKey);
    }
  };

  const openResult = (target: ResultTarget, edit: boolean) => setResultTarget({ target, edit });
  const reviseResult = async (version: ResultVersion, instruction: string, files: Map<number, File>, onStarted: () => void) => {
    if (!activeConvId || activeConvId !== resultTarget?.target.conversationId || thinking || sharedRoom || selectionQuote) return false;
    const prompt = `Правка результата #${version.message_id}: ${JSON.stringify(version.name)}\n\n${instruction}`;
    if (version.image_url?.startsWith('/uploads/')) return handleSend(prompt, [], 'image', false, false, { imageUrl: version.image_url, onStarted });
    if (!models?.computerAvailable) return false;
    if (version.size > 256 * 1024 * 1024) throw new Error('Файл слишком большой для правки.');
    let file = files.get(version.message_id);
    if (!file) {
      const path = version.download_url;
      if (!path.startsWith(`/conversations/${activeConvId}/files/result-download?`)) throw new Error('Ссылка на версию недоступна.');
      const blob = await apiBlob(path, { timeoutMs: 90000 });
      if (activeConvRef.current !== activeConvId) return false;
      if (blob.size > 256 * 1024 * 1024) throw new Error('Файл слишком большой для правки.');
      const safeName = version.name.split(/[\\/]/).at(-1)?.slice(-210) || 'result';
      file = new File([blob], `исходник-${version.message_id}-${safeName}`, { type: blob.type });
      files.set(version.message_id, file);
    }
    return handleSend(prompt + `\n\nИспользуй точное вложение ${JSON.stringify(file.name)} как исходник. Выгрузи изменённый файл, сохрани формат и остальное содержимое.`,
      [file], 'chat', false, false, {});
  };

  async function loadMentions(){
    const items:Mention[]=[];
    const seen=new Set<string>();
    for(const m of [...displayMessages].reverse()){
      const name=m.file?.filename||m.attachment?.name;
      if(name&&!seen.has(name)){
        seen.add(name);
        items.push({kind:'Файл',label:name,get:()=> 'Файл из этой беседы «'+name+'» (сообщение '+(m.message_id||m.id)+'). '});
      }
    }
    for(const p of projectsQuery.data||[])items.push({kind:'Проект',label:p.name,get:async()=>{
      const data=await apiFetch('/projects/'+encodeURIComponent(p.id)+'/workspace') as {entries:{title:string;body?:string}[];chats:{title:string}[]};
      return snippet('Проект '+p.name,[...data.entries.map(e=>e.title+' '+(e.body||'')),...data.chats.map(c=>c.title)].join('\n'));
    }});
    for(const c of sidebarConversations)items.push({kind:'Чат',label:c.title||'Без названия',get:async()=>{
      const data=await apiFetch('/conversations/'+encodeURIComponent(c.id)+'/history?limit=6') as {items:{role:string;content:string}[]};
      return snippet('Чат '+c.title,data.items.filter(m=>m.content).map(m=>m.role+': '+m.content).join('\n').slice(-4000));
    }});
    const skills=await apiFetch('/skills').catch(()=>null) as {items:{name:string;title:string;enabled:boolean;description:string;body?:string}[]}|null;
    for(const s of skills?.items||[])if(s.enabled)items.push({kind:'Навык',label:s.title||s.name,get:()=>snippet('Примени навык «'+s.name+'»',s.body||s.description||s.title)});
    return items;
  }
  type Waiting={id:string;chat:string;text:string;files:File[];mode:'chat'|'image';model?:string;paused?:boolean;after?:string};
  const [queue,setQueue]=useState<Waiting[]>([]);
  const dispatching=useRef(new Set<string>());
  const waiting=queue.filter(q=>q.chat===activeConvId);
  const head=waiting[0];
  const lastReply=[...displayMessages].reverse().find(m=>m.role==='assistant');
  function pauseQueue(){
    setQueue(prev=>prev.map(q=>q.chat===activeConvId?{...q,paused:true}:q));
  }
  async function dispatch(q:Waiting){
    if(q.chat!==activeConvId||dispatching.current.has(q.chat))return;
    dispatching.current.add(q.chat);
    try{
      const ok=await handleSend(q.text,q.files,q.mode,false,true);
      setQueue(prev=>prev.filter(item=>!ok||item.id!==q.id).map(item=>item.chat!==q.chat?item:
        {...item,paused:!ok||item.paused,after:lastReply?.id}));
    }finally{dispatching.current.delete(q.chat);}
  }
  useEffect(()=>{
    if(!head||head.paused||thinking||sharedRoom||historyPending||preferencesBusy||!messagesReady||!models)return;
    if(jobErrors[head.chat]||models.selected!==head.model||lastReply?.id.startsWith('err-')){pauseQueue();return;}
    if(lastReply && lastReply.id!==head.after && displayMessages.at(-1)?.role==='assistant')void dispatch(head);
  },[head,thinking,sharedRoom,historyPending,preferencesBusy,messagesReady,models,lastReply?.id,jobErrors,displayMessages]);
  const handleStop = () => {
    pauseQueue();
    imageAbortRef.current?.abort();
    if (!activeConvId) return;
    if (currentCloudTask && ['queued', 'running'].includes(currentCloudTask.status)) {
      void apiFetch(`/computer/tasks/${currentCloudTask.id}/pause`, { method: 'POST' }).then(() => {
        ignoreByConvRef.current.add(activeConvId); finishJob(activeConvId);
        queryClient.invalidateQueries({ queryKey: ['computer-tasks'] });
        queryClient.invalidateQueries({ queryKey: ['messages', activeConvId] });
      }).catch(error => setJobErrors(old => ({ ...old, [activeConvId]: error.message })));
      return;
    }
    ignoreByConvRef.current.add(activeConvId);
    finishJob(activeConvId);
    send('stop', { conversation_id: activeConvId });
    queryClient.invalidateQueries({ queryKey: ['messages', activeConvId] });
  };

  const handleRegenerate = () => {
    if (!activeConvId) return;
    ignoreByConvRef.current.delete(activeConvId);
    imageBaselineRef.current[activeConvId] = new Set(displayMessages.map((m) => m.id));
    const lastUser = [...displayMessages].reverse().find((m) => m.role === 'user');
    const lastAssistant = [...displayMessages].reverse().find((m) => m.role === 'assistant');
    if (typeof lastAssistant?.message_id === 'number') setRegeneratingId(lastAssistant.message_id);
    patchJob(activeConvId, {
      thinking: true,
      userText: lastUser?.content || '',
      text: '',
      statusText: 'Думаю',
      file: undefined,
      reasoning: undefined,
      search: undefined,
    });
    send('regenerate', { conversation_id: activeConvId, model: models?.selected });
  };

  const handleEditMessage = async (messageId: string, newContent: string) => {
    if (!activeConvId || thinking) return;
    const idx = displayMessages.findIndex((m) => m.id === messageId);
    if (idx === -1) return;
    try {
      await apiFetch(`/conversations/${activeConvId}/messages/truncate`, {
        method: 'POST',
        body: JSON.stringify({ keep_count: Number(messageId.split('_').pop()) }),
      });
      setDisplayMessages((m) => m.slice(0, idx));
      queryClient.invalidateQueries({ queryKey: ['messages', activeConvId] });
      handleSend(newContent);
    } catch (e: any) {
      setDisplayMessages((m) => [...m, { id: `err-${Date.now()}`, role: 'assistant', content: `Не удалось изменить сообщение: ${e.message}` }]);
    }
  };

  const handleRemoveAttachment = async (messageId: string) => {
    const msg = displayMessages.find((m) => m.id === messageId && m.attachment);
    if (!msg?.attachment || typeof msg.message_id !== 'number') return;
    try {
      const params = new URLSearchParams();
      if (activeConvId) params.set('conversation_id', activeConvId);
      params.set('message_id', String(msg.message_id));
      await apiFetch(`/documents/${encodeURIComponent(msg.attachment.name)}?${params}`, { method: 'DELETE' });
      setDisplayMessages((current) => current.filter((item) => item.id !== messageId));
      if (activeConvId) queryClient.invalidateQueries({ queryKey: ['messages', activeConvId] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
    } catch (e: any) {
      setDisplayMessages((m) => [
        ...m,
        { id: `err-${Date.now()}`, role: 'assistant', content: `Не удалось удалить вложение из контекста: ${e.message}` },
      ]);
    }
  };

  async function handleFileUpload(files: File[], conversationId: string, keepThinking = false, uploadMode?: string): Promise<boolean> {
    files = files.filter(file => !uploadedFilesRef.current.get(file)?.has(conversationId));
    if (!files.length) return true;
    let successCount = 0;
    const batch = files.map((file, index) => ({ file, uploadId: `upload-${Date.now()}-${index}` }));
    setDisplayMessages((m) => [
      ...m,
      ...batch.map(({ file, uploadId }) => ({
        id: uploadId,
        role: 'user' as const,
        content: '',
        attachment: { name: file.name, size: file.size, status: 'uploading' as const, type: file.type.startsWith('image/') ? 'image' as const : 'document' as const },
      })),
    ]);
    patchJob(conversationId, { thinking: true, statusText: `Загружаю файлы: 0 из ${batch.length}` });
    // Persist in selection order so cards never reshuffle after a refresh.
    // There is no artificial file-count limit; progress stays visible for long batches.
    const UPLOAD_CONCURRENCY = 3;
    const mode = uploadMode || modelsRef.current?.selected;
    const agentUpload = mode === 'director' || mode === 'turbo-smart' || mode === 'scientist';
    const UPLOAD_TIMEOUT_MS = isDocgen || agentUpload ? 600_000 : 180_000;
    const LARGE_DOCUMENT_BYTES = 1024 * 1024;
    const failedFiles: string[] = [];
    let lastError: string | undefined;
    let finished = 0;

    const uploadOne = async (index: number) => {
      const { file, uploadId } = batch[index];
      const formData = new FormData();
      formData.append('file', file);
      formData.append('conversation_id', conversationId!);
      if (agentUpload) formData.append('agent_mode', mode);
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
      const largeDocument = !file.type.startsWith('image/') && file.size >= LARGE_DOCUMENT_BYTES;
      const paintProgress = (progress: number | null, progressLabel: string) => {
        setDisplayMessages((current) => current.map((message) => message.id === uploadId ? {
          ...message,
          attachment: { ...message.attachment!, progress, progressLabel },
        } : message));
      };
      try {
        let data: { message?: { id: string; role: string; content: string; attachment?: AttachmentInfo } };
        if (largeDocument) {
          paintProgress(0, 'Загрузка 0%');
          data = await apiFormDataProgress('/documents', formData, {
            signal: controller.signal,
            timeoutMs: UPLOAD_TIMEOUT_MS,
            headers: { 'X-Document-Progress': '1' },
            onUploadProgress: (loaded, total) => {
              if (total <= 0) {
                paintProgress(null, 'Загрузка');
                return;
              }
              if (loaded >= total) {
                paintProgress(null, 'Подготавливаю файл');
                return;
              }
              const pct = Math.round((loaded * 100) / total);
              paintProgress(pct, `Загрузка ${pct}%`);
            },
            onEvent: (event) => {
              if (event.type !== 'progress') return;
              const done = Number(event.done);
              const total = Number(event.total);
              if (!Number.isFinite(done) || !Number.isFinite(total) || total < 2) return;
              const pct = Math.max(0, Math.min(100, Math.round((done * 100) / total)));
              paintProgress(pct, String(event.label || `Разбор ${done} из ${total}`));
            },
          }) as { message?: { id: string; role: string; content: string; attachment?: AttachmentInfo } };
        } else {
          const res = await apiFormData('/documents', formData, { signal: controller.signal });
          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            const errMsg = errData.detail || errData.message || (res.status === 413 ? 'Файл слишком большой для загрузки' : `HTTP ${res.status}`);
            throw new Error(errMsg);
          }
          data = await res.json();
        }
        successCount += 1;
        const uploadedIn = uploadedFilesRef.current.get(file) || new Set<string>();
        uploadedIn.add(conversationId);
        uploadedFilesRef.current.set(file, uploadedIn);
        const persisted = data.message as { id: string; role: string; content: string; attachment?: AttachmentInfo } | undefined;
        setDisplayMessages((current) => current.map((message) => message.id === uploadId ? {
          id: persisted?.id ?? message.id,
          role: 'user' as const,
          content: '',
          attachment: persisted?.attachment ?? { ...message.attachment!, status: 'done' },
        } : message));
      } catch (err: any) {
        failedFiles.push(file.name);
        lastError = err?.name === 'AbortError' ? 'превышено время загрузки файла' : (err?.message || 'ошибка загрузки');
        setDisplayMessages((current) => current.map((message) => message.id === uploadId
          ? { ...message, attachment: { ...message.attachment!, status: 'error' } }
          : message));
      } finally {
        window.clearTimeout(timer);
        finished += 1;
        patchJob(conversationId, { statusText: `[file] Обработано вложений: ${finished} из ${batch.length}` });
      }
    };

    let cursor = 0;
    const workers = Array.from({ length: Math.min(UPLOAD_CONCURRENCY, batch.length) }, async () => {
      while (cursor < batch.length) {
        const index = cursor;
        cursor += 1;
        await uploadOne(index);
      }
    });
    await Promise.all(workers);
    queryClient.invalidateQueries({ queryKey: ['messages', conversationId] });
    queryClient.invalidateQueries({ queryKey: ['conversations'] });
    if (!keepThinking) {
      patchJob(conversationId, { thinking: false, statusText: '' });
    }
    if (successCount !== batch.length) {
      const names = failedFiles.slice(0, 2).map(name => `«${name}»`).join(', ');
      const more = failedFiles.length > 2 ? ` и ещё ${failedFiles.length - 2}` : '';
      throw new Error(`Не удалось загрузить ${names}${more}. ${lastError || 'Ошибка загрузки'}.`);
    }
    return successCount > 0;
  }

  const exportMarkdown = () => {
    const msgs = displayMessages.filter((m) => m.content?.trim() && !isClarifyMessage(m.search));
    if (!msgs.length) return;
    const title = (activeConversation?.title || 'Диалог Bit Think').trim();
    const body = msgs
      .map((m) => `## ${m.role === 'user' ? 'Вы' : BRAND_NAME}\n\n${m.content.trim()}`)
      .join('\n\n---\n\n');
    const md = `# ${title}\n\n${body}\n`;
    const safeName = title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'dialog';
    downloadBlob(new Blob([md], { type: 'text/markdown;charset=utf-8' }), `${safeName}.md`);
  };

  const exportDocx = async () => {
    const lastAssistant = [...displayMessages].reverse().find((m) => m.role === 'assistant' && !isClarifyMessage(m.search));
    if (!lastAssistant?.content?.trim()) return;
    setExporting(true);
    try {
      const blob = await requestDocx(lastAssistant.content);
      downloadBlob(blob, 'response.docx');
    } catch (e: any) {
      setDisplayMessages((m) => [...m, { id: `err-${Date.now()}`, role: 'assistant', content: `Не удалось экспортировать в DOCX: ${e.message}` }]);
    } finally {
      setExporting(false);
    }
  };

  const allSources = useMemo(() => collectDialogueSources(displayMessages), [displayMessages]);
  const questionTicks = useMemo(
    () =>
      displayMessages
        .filter((message) => !isClarifyMessage(message.search))
        .filter((message) => message.role === 'user' && !isClarifyReply(message.content) && message.content.trim())
        .map((message) => ({ id: message.id, label: message.content })),
    [displayMessages]
  );
  const focusedSourceMessage = displayMessages.find(
    (message) => message.id === sourceMessageId && parseSources(splitSearch(message.search).sources).length,
  );
  const focusedSources = useMemo(
    () => (focusedSourceMessage ? parseSources(splitSearch(focusedSourceMessage.search).sources) : allSources),
    [allSources, focusedSourceMessage?.id, focusedSourceMessage?.search],
  );
  const latestSourceId = [...displayMessages].reverse().find((message) => parseSources(splitSearch(message.search).sources).length)?.id;
  const clarifyQuestions = useMemo(() => {
    if (thinking) return [];
    const last = displayMessages[displayMessages.length - 1];
    if (!last || last.role !== 'assistant') return [];
    return splitSearch(last.search).questions;
  }, [displayMessages, thinking]);

  useEffect(() => {
    setSourceMessageId(undefined);
  }, [latestSourceId]);

  useEffect(() => {
    setDialogueSheetOpen(false);
  }, [activeConvId]);

  const openSources = (messageId: string) => {
    setSourceMessageId(messageId);
    setSourcesSheetOpen(true);
  };

  let lastAssistantIndex = -1;
  for (let index = displayMessages.length - 1; index >= 0; index -= 1) {
    if (displayMessages[index].role === 'assistant') {
      lastAssistantIndex = index;
      break;
    }
  }
  const previousUser = lastAssistantIndex >= 0
    ? [...displayMessages.slice(0, lastAssistantIndex)].reverse().find((message) => message.role === 'user')
    : undefined;
  const canRegenerateReply = !sharedRoom || activeConversation?.role === 'owner' || Boolean(previousUser?.mine);

  // Phones: bare icons (44px touch target, no plate) like the assistants people compare it to.
  const phoneBtn = { ...headerIconBtnSx, bgcolor: 'transparent', borderColor: 'transparent', '&:hover': { bgcolor: 'transparent' } } as const;
  const barBtn = isMobile ? phoneBtn : headerIconBtnSx;
  const groupBtn = isMobile ? phoneBtn : headerGroupBtnSx;

  const narrowDesktop = useMediaQuery('(max-width: 1099px)');
  const stackedWorkspaceSwitch = (sharedRoom && !isMobile && narrowDesktop && !sidebarCollapsed)
    || Boolean(!compactCanvas && (documentPanel || canvasVisible));
  const chatHeader = (
        <Box
          data-liquid="bar"
          sx={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            zIndex: 4,
            pointerEvents: 'none',
            display: 'grid',
            gridTemplateColumns: isMobile || stackedWorkspaceSwitch ? 'minmax(0, 1fr) max-content' : 'minmax(0, 1fr) auto minmax(max-content, 1fr)',
            gridTemplateAreas: isMobile ? '"title tools"' : stackedWorkspaceSwitch ? '"title tools" "mode mode"' : '"title mode tools"',
            alignItems: 'center',
            gap: 0.75,
            px: { xs: 1.5, sm: 2 },
            pt: { xs: 'max(4px, env(safe-area-inset-top))', md: 1.5 },
            pb: { xs: 0.5, md: 1.5 },
            background: 'var(--bt-fade-solid)',
            '@supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))': {
              background: sharedRoom ? 'var(--bt-fade)' : { md: 'var(--bt-fade)' },
              backdropFilter: sharedRoom ? 'blur(14px)' : { md: 'blur(10px)' },
              WebkitBackdropFilter: sharedRoom ? 'blur(14px)' : { md: 'blur(10px)' },
            },
            '@media (prefers-reduced-transparency: reduce)': {
              background: 'var(--bt-fade-solid)', backdropFilter: 'none', WebkitBackdropFilter: 'none',
            },
            borderBottom: activeConversation ? '1px solid var(--bt-hairline)' : 'none',
          }}
        >
          <Box sx={{ gridArea: 'title', display: 'flex', alignItems: 'center', gap: isMobile ? 0.5 : 1.25, pointerEvents: 'auto', minWidth: 0 }}>
            {isMobile && (
              <IconButton onClick={() => setSidebarOpen(true)} sx={barBtn} aria-label="Открыть список бесед">
                <ListIcon size={22} weight="bold" />
              </IconButton>
            )}
            {activeConversation && (
              <Box
                component={displayMessages.length ? 'h1' : 'div'}
                sx={{
                  m: 0,
                  minWidth: 0,
                  fontSize: '0.9375rem',
                  fontWeight: 600,
                  letterSpacing: '-0.01em',
                  color: 'text.primary',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  maxWidth: { md: 'min(38vw, 440px)' },
                  alignSelf: 'center',
                }}
              >
                {activeConversation.title}
              </Box>
            )}
          </Box>
          {!isMobile && (
            <Box data-mode-row sx={{ gridArea: 'mode', justifySelf: 'center', minWidth: 0 }}>
              <WorkspaceModeSwitch disabled={thinking || historyPending} />
            </Box>
          )}
          <Box sx={{ gridArea: 'tools', justifySelf: 'end', display: 'flex', alignItems: 'center', gap: isMobile ? 0.25 : 0.75, pointerEvents: 'auto' }}>
            {Boolean(canvasSource) && (
              <Tooltip title="Открыть холст">
                <IconButton
                  onClick={() => { if (canvasSource) openCanvas(canvasSource); }}
                  sx={{
                    ...headerIconBtnSx,
                    width: 'auto',
                    px: 1.2,
                    gap: 0.65,
                    borderColor: canvasSource || thinking ? 'var(--bt-line)' : 'var(--bt-hairline)',
                  }}
                  aria-label="Открыть холст"
                >
                  <SquareHalf size={20} weight="bold" />
                  <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' }, fontSize: '0.8125rem', fontWeight: 600, letterSpacing: '-0.02em' }}>
                    Холст
                  </Box>
                </IconButton>
              </Tooltip>
            )}
            <Box sx={isMobile ? { display: 'contents' } : headerGroupSx}>
            {allSources.length > 0 && (
              <Tooltip title={sourcesLabel(allSources.length)}>
                <IconButton
                  onClick={() => {
                    setSourceMessageId(undefined);
                    setSourcesSheetOpen(true);
                  }}
                  sx={groupBtn}
                  aria-label={sourcesLabel(allSources.length)}
                >
                  <MagnifyingGlass size={22} weight="bold" />
                </IconButton>
              </Tooltip>
            )}
            {activeConvId && !isMobile && (
              <Tooltip title="Файлы беседы">
                <IconButton onClick={() => { setFilesScope('chat'); setFilesOpen(true); }} sx={groupBtn} aria-label="Файлы беседы">
                  <FolderSimple size={22} weight="bold" />
                </IconButton>
              </Tooltip>
            )}
            {activeConvId && !isMobile && (
              <Tooltip title="Поделиться диалогом">
                <IconButton onClick={() => setShareOpen(true)} sx={groupBtn} aria-label="Поделиться диалогом">
                  <Users size={22} weight="bold" />
                </IconButton>
              </Tooltip>
            )}
            {sharedRoom && activeConvId && (
              <Tooltip title="Переписка между людьми, без ассистента">
                <IconButton
                  onClick={() => setRoomOpenById((prev) => ({ ...prev, [activeConvId]: !prev[activeConvId] }))}
                  sx={{
                    ...groupBtn,
                    ...(roomOpenById[activeConvId] ? { color: 'primary.light', bgcolor: 'var(--bt-glow)' } : {}),
                  }}
                  aria-label="Переписка между людьми"
                  aria-pressed={Boolean(roomOpenById[activeConvId])}
                >
                  <ChatsCircle size={22} weight="bold" />
                </IconButton>
              </Tooltip>
            )}
            {!isMobile && displayMessages.some(m => m.role === 'assistant') && (
              <Tooltip title="Экспортировать чат в Markdown (.md)">
                <IconButton
                  onClick={exportMarkdown}
                  sx={groupBtn}
                  aria-label="Экспортировать чат в Markdown"
                >
                  <FileText size={21} weight="bold" />
                </IconButton>
              </Tooltip>
            )}
            {!isMobile && displayMessages.some(m => m.role === 'assistant') && (
              <Tooltip title="Экспортировать ответ в DOCX">
                <span>
                  <IconButton
                    onClick={exportDocx}
                    disabled={exporting}
                    sx={groupBtn}
                    aria-label="Экспортировать ответ в DOCX"
                  >
                    <FileArrowDown size={22} weight="bold" />
                  </IconButton>
                </span>
              </Tooltip>
            )}
            </Box>
            {isMobile && activeConvId && (
              <IconButton
                onClick={() => void handleCreate(null)}
                sx={barBtn}
                aria-label="Новый вопрос"
              >
                <Plus size={21} weight="bold" />
              </IconButton>
            )}
            {isMobile && (
              // Seven round buttons do not fit a phone; the rarely used ones live here.
              <IconButton
                onClick={() => setMoreOpen(true)}
                sx={barBtn}
                aria-label="Ещё действия"
                aria-haspopup="dialog"
                aria-expanded={moreOpen}
              >
                <DotsThree size={22} weight="bold" />
              </IconButton>
            )}
            <Drawer
              anchor="bottom"
              transitionDuration={reduceMotion ? 0 : undefined}
              open={isMobile && moreOpen}
              onClose={() => setMoreOpen(false)}
              PaperProps={{ role: 'dialog', 'aria-modal': true, 'aria-label': 'Действия с беседой', sx: {
                px: 1.5, pt: 1, pb: 'max(12px, env(safe-area-inset-bottom))', borderRadius: '20px 20px 0 0',
                maxHeight: Math.round(visualViewportHeight * .85), bgcolor: 'surface.elevated', backgroundImage: 'none',
                bottom: Math.max(0, window.innerHeight - visualViewportHeight - visualViewportTop),
              } }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pl: 2, fontSize: '.9375rem', fontWeight: 600 }}>
                Действия с беседой
                <IconButton aria-label="Закрыть действия с беседой" onClick={() => setMoreOpen(false)} sx={{ width: 44, height: 44 }}><X size={18} /></IconButton>
              </Box>
              <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, py: 1 }}>
                <WorkspaceModeSwitch disabled={thinking || historyPending} />
                {questionTicks.length >= MIN_DIALOGUE_QUESTIONS && (
                  <DialogueJumpChip count={questionTicks.length} onClick={() => {
                    setMoreOpen(false);
                    setDialogueSheetOpen(true);
                  }} />
                )}
              </Box>
              <MenuList aria-label="Действия с беседой">
              {activeConvId && (
                <MenuItem onClick={() => { setMoreOpen(false); setFilesScope('chat'); setFilesOpen(true); }} sx={{ minHeight: 48 }}>
                  <ListItemIcon><FolderSimple size={20} /></ListItemIcon>
                  <ListItemText>Файлы беседы</ListItemText>
                </MenuItem>
              )}
              {activeConvId && (
                <MenuItem onClick={() => { setMoreOpen(false); setShareOpen(true); }} sx={{ minHeight: 48 }}>
                  <ListItemIcon><Users size={20} /></ListItemIcon>
                  <ListItemText>Поделиться диалогом</ListItemText>
                </MenuItem>
              )}
              <MenuItem
                disabled={!displayMessages.some((m) => m.role === 'assistant')}
                onClick={() => { setMoreOpen(false); exportMarkdown(); }}
                sx={{ minHeight: 48 }}
              >
                <ListItemIcon><FileText size={20} /></ListItemIcon>
                <ListItemText>Экспорт чата в Markdown</ListItemText>
              </MenuItem>
              <MenuItem
                disabled={exporting || !displayMessages.some((m) => m.role === 'assistant')}
                onClick={() => { setMoreOpen(false); exportDocx(); }}
                sx={{ minHeight: 48 }}
              >
                <ListItemIcon><FileArrowDown size={20} /></ListItemIcon>
                <ListItemText>Ответ в DOCX</ListItemText>
              </MenuItem>
              <MenuItem onClick={() => { setMoreOpen(false); setHelpOpen(true); }} sx={{ minHeight: 48 }}>Справка</MenuItem>
              <MenuItem onClick={() => { setMoreOpen(false); colorMode.toggle(); }} sx={{ minHeight: 48 }}>
                <ListItemIcon>{colorMode.mode === 'dark' ? <Sun size={20} /> : <Moon size={20} />}</ListItemIcon>
                <ListItemText>{colorMode.mode === 'dark' ? 'Светлая тема' : 'Тёмная тема'}</ListItemText>
              </MenuItem>
              </MenuList>
            </Drawer>
            {/* Desktop keeps the account in the sidebar footer; phones have no sidebar on screen. */}
            {isMobile && <AccountMenu onOpenTasks={openTasks} />}
          </Box>
        </Box>
  );

  return (
    <ConversationModeContext.Provider value={{ key: modeKey, selected: selectedMode }}>
    <CanvasNavigation.Provider value={openCanvas}>
    <Box
      sx={{
        position: 'absolute',
        top: visualViewportTop,
        left: 0,
        right: 0,
        height: `min(100dvh, ${visualViewportHeight}px)`,
        '--bt-viewport-h': `${visualViewportHeight}px`,
        '--bt-viewport-top': `${visualViewportTop}px`,
        display: 'flex',
        overflow: 'hidden',
      }}
    >
      {isMobile ? (
        <SwipeableDrawer
          anchor="left"
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          onOpen={() => setSidebarOpen(true)}
          PaperProps={{
            ...({ 'data-liquid': 'sidebar' } as object),
            sx: {
              width: 'min(calc(100vw - 24px), 380px)',
              bgcolor: 'background.default',
              backgroundImage: 'none',
              boxShadow: 'none',
            },
          }}
          BackdropProps={{
            sx: { bgcolor: 'var(--bt-scrim)' },
          }}
        >
          <ChatSidebar
            conversations={sidebarConversations} pinnedIds={pinnedIds} onTogglePin={togglePin} onOpenTasks={openTasks}
            hasMore={conversationsQuery.hasNextPage}
            loadingMore={conversationsQuery.isFetchingNextPage}
            onLoadMore={() => { void conversationsQuery.fetchNextPage(); }}
            onTools={openConversationTools}
            onOpenCommandPalette={() => { setCommandPaletteOpen(true); setSidebarOpen(false); }}
            activeId={activeConvId}
            onSelect={id => { ++projectRequestRef.current; void handleSelect(id); }}
            onCreate={() => { void handleCreate(null); }}
            onCreateInProject={pid => handleCreate(pid)}
            onDelete={(id) => {
              send('stop', { conversation_id: id });
              finishJob(id);
              deleteMutation.mutate(id);
            }}
            onRename={(id, title) => renameMutation.mutateAsync({ id, title })}
            onClose={() => setSidebarOpen(false)}
            onLibrary={() => { setFilesScope('all'); setFilesOpen(true); if (isMobile) setSidebarOpen(false); }}
            generatingIds={generatingIds}
            onProjectDeleted={handleProjectDeleted}
            onMoveChat={moveChatToProject}
            projects={projectsQuery.data || []}
            activeProjectId={projectPanel || projectBinding.data?.project_id}
            onProject={pid => { void openProject(pid); }}
            onCreateProject={() => { ++projectRequestRef.current; setProjectOpenError(''); setProjectPanel(''); setSidebarOpen(false); }}
          />
        </SwipeableDrawer>
      ) : (
        <Box data-liquid="sidebar" sx={{ flexShrink: 0, height: '100%', width: sidebarCollapsed ? 56 : 280, overflow: 'hidden', position: 'relative',
          bgcolor: 'var(--bt-sidebar)', transition: 'width 220ms cubic-bezier(.22,1,.36,1)',
          '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
        }}>
          <Tooltip title={sidebarCollapsed ? 'Развернуть панель' : 'Свернуть панель'}>
            <IconButton aria-label={sidebarCollapsed ? 'Развернуть панель' : 'Свернуть панель'} aria-expanded={!sidebarCollapsed} aria-controls="desktop-chat-sidebar"
              onClick={() => changeSidebar(!sidebarCollapsed)} sx={{ ...headerIconBtnSx, position: 'absolute', top: 10, right: 10, zIndex: 1 }}><SidebarSimple size={19} /></IconButton>
          </Tooltip>
          {sidebarCollapsed && <Box component="nav" aria-label="Свернутая панель бесед" sx={{
            position: 'absolute', inset: '0 auto 0 0',
            width: 56, height: '100%', p: .75, boxSizing: 'border-box', borderRight: '1px solid var(--bt-hairline)',
            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: .75, pt: 7,
          }}>
            <Tooltip title="Новый вопрос"><IconButton aria-label="Новый вопрос" onClick={() => void handleCreate(null)} sx={headerIconBtnSx}><Plus size={19} /></IconButton></Tooltip>
            <Tooltip title="Поиск бесед"><IconButton aria-label="Поиск бесед" onClick={() => openConversationTools('search')} sx={headerIconBtnSx}><MagnifyingGlass size={18} /></IconButton></Tooltip>
            <Tooltip title="Библиотека"><IconButton aria-label="Библиотека" onClick={() => { setFilesScope('all'); setFilesOpen(true); }} sx={headerIconBtnSx}><FolderSimple size={19} /></IconButton></Tooltip>
            <Box sx={{ mt: 'auto', mb: .75 }}><AccountMenu onOpenTasks={openTasks} /></Box>
          </Box>}
          <Box
            id="desktop-chat-sidebar"
            sx={{
              height: '100%',
              visibility: sidebarCollapsed ? 'hidden' : 'visible',
              opacity: sidebarCollapsed ? 0 : 1,
              transition: 'opacity 140ms ease-out',
              '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
            }}
            aria-hidden={sidebarCollapsed || undefined}
          >
          <ChatSidebar
            conversations={sidebarConversations} pinnedIds={pinnedIds} onTogglePin={togglePin} onOpenTasks={openTasks}
            hasMore={conversationsQuery.hasNextPage}
            loadingMore={conversationsQuery.isFetchingNextPage}
            onLoadMore={() => { void conversationsQuery.fetchNextPage(); }}
            onTools={openConversationTools}
            onOpenCommandPalette={() => { setCommandPaletteOpen(true); setSidebarOpen(false); }}
            activeId={activeConvId}
            onSelect={id => { ++projectRequestRef.current; void handleSelect(id); }}
            onCreate={() => { void handleCreate(null); }}
            onCreateInProject={pid => handleCreate(pid)}
            onDelete={(id) => {
              send('stop', { conversation_id: id });
              finishJob(id);
              deleteMutation.mutate(id);
            }}
            onRename={(id, title) => renameMutation.mutateAsync({ id, title })}
            hasDesktopToggle
            onLibrary={() => { setFilesScope('all'); setFilesOpen(true); if (isMobile) setSidebarOpen(false); }}
            generatingIds={generatingIds}
            onProjectDeleted={handleProjectDeleted}
            onMoveChat={moveChatToProject}
            projects={projectsQuery.data || []}
            activeProjectId={projectPanel || projectBinding.data?.project_id}
            onProject={pid => { void openProject(pid); }}
            onCreateProject={() => { ++projectRequestRef.current; setProjectOpenError(''); setProjectPanel(''); setSidebarOpen(false); }}
          />
          </Box>
        </Box>
      )}

      <Box sx={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', overflow: 'hidden', position: 'relative' }}>
      <Box
        data-liquid-canvas=""
        onDragEnter={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            globalDragDepthRef.current += 1;
            setGlobalDragOver(true);
          }
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            if (!globalDragOver) setGlobalDragOver(true);
          }
        }}
        onDragLeave={() => {
          if (globalDragDepthRef.current > 0) globalDragDepthRef.current -= 1;
          if (globalDragDepthRef.current === 0) setGlobalDragOver(false);
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          globalDragDepthRef.current = 0;
          setGlobalDragOver(false);
          if (e.dataTransfer.files?.length) {
            composerAddFilesRef.current?.(e.dataTransfer.files);
            document.querySelector<HTMLTextAreaElement>('[data-workspace-composer] textarea')?.focus();
          }
        }}
        sx={{
          ...(!compactCanvas && (documentPanel || (canvasVisible))
            ? { flex: 1 }
            : { flex: 1 }),
          minWidth: 0,
          minHeight: 0,
          display: (projectPanel !== null && (!projectSideBySide || !projectPanel)) || (!compactCanvas && panelExpanded && (documentPanel || (canvasVisible))) ? 'none' : 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          position: 'relative',
          // Give the backdrop filter an opaque base so sharp text cannot show through.
          backgroundColor: 'var(--bt-bg)',
          ...workspaceWidth,
          '--bt-workspace-switch-offset': stackedWorkspaceSwitch ? '55px' : '0px',
        }}
      >
        {globalDragOver && (
          <Box
            aria-hidden="true"
            sx={{
              position: 'absolute',
              inset: 12,
              zIndex: 30,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 1,
              borderRadius: '20px',
              border: '2px dashed',
              borderColor: 'primary.main',
              bgcolor: 'color-mix(in srgb, var(--bt-panel) 88%, transparent)',
              backdropFilter: 'blur(8px)',
              pointerEvents: 'none',
              textAlign: 'center',
              px: 3,
            }}
          >
            <FolderSimple size={38} weight="duotone" style={{ color: 'var(--bt-mark-mid)' }} />
            <Box sx={{ fontSize: '1.0625rem', fontWeight: 600, color: 'text.primary' }}>
              Отпустите файлы, чтобы прикрепить к сообщению
            </Box>
            <Box sx={{ fontSize: '0.8125rem', color: 'text.secondary' }}>
              PDF, DOCX, Excel, фото, видео, DWG, ZIP
            </Box>
          </Box>
        )}
        {chatHeader}
        {!sharedRoom && projectBinding.data?.project_id && <Box sx={{ px: 2, pb: .75, flexShrink: 0 }}><Button size="small" color="inherit" startIcon={<FolderSimple size={15} />} onClick={() => setProjectPanel(projectBinding.data!.project_id)} sx={{ color: 'text.secondary', fontSize: 12 }}>Проект · {projectsQuery.data?.find(p => p.id === projectBinding.data?.project_id)?.name || 'Материалы'}</Button></Box>}
        {(wsStatus === 'closed' || wsStatus === 'error') && (
          <Box
            sx={{
              position: 'absolute',
              top: { xs: 'calc(58px + var(--bt-workspace-switch-offset))', sm: 'calc(62px + var(--bt-workspace-switch-offset))' },
              left: 0,
              right: 0,
              zIndex: 4,
              display: 'flex',
              justifyContent: 'center',
              px: 2,
              pointerEvents: 'none',
            }}
            role="status"
            aria-live="polite"
          >
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 0.75,
                px: 1.25,
                py: 0.6,
                borderRadius: '999px',
                bgcolor: 'var(--bt-panel)',
                border: '1px solid var(--bt-hairline)',
                color: 'text.secondary',
                fontSize: '0.8125rem',
                pointerEvents: 'auto',
              }}
            >
              <WarningCircle size={16} weight="bold" />
              {wsStatus === 'closed' && 'Соединение потеряно. Переподключаемся...'}
              {wsStatus === 'error' && 'Ошибка соединения. Переподключаемся...'}
            </Box>
          </Box>
        )}
        {historyPending ? (
          <Box role={messagesQuery.isError || conversationListFailed ? 'alert' : 'status'} sx={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 1.5, px: 3, textAlign: 'center', color: 'text.secondary' }}>
            <Box>{conversationListFailed ? 'Не удалось загрузить список бесед. Повторите загрузку.' : messagesQuery.isError ? 'Не удалось загрузить беседу. Черновик сохранён.' : 'Загружаем беседу…'}</Box>
            {(messagesQuery.isError || conversationListFailed) && <Button onClick={() => void (conversationListFailed ? conversationsQuery.refetch() : messagesQuery.refetch())}>Повторить загрузку</Button>}
          </Box>
        ) : <ChatWindow
          key={activeConvId || 'new'}
          convId={activeConvId}
          chipsHost={isMobile ? undefined : chipsHost}
          hasOlder={messagesQuery.hasNextPage}
          loadingOlder={messagesQuery.isFetchingNextPage}
          olderError={messagesQuery.isFetchNextPageError}
          onLoadOlder={() => messagesQuery.fetchNextPage().then(() => undefined)}
          hasNewer={messagesQuery.hasNewer}
          focusMessageId={Number(locationParams.get('m')) || undefined}
          onLatest={() => setSearchParams({ c: activeConvId! })}
          onOpenResult={openResult}
          continueWork={!activeConvId && (() => {
            const completed = cloudTasks.data?.find(task => task.status === 'completed' && task.conversation_id);
            const result = recentFiles.data?.find(file => file.generated && file.conversation_id);
            const draft = conversations.find(chat => chatHasLocalDraft(modeAccount, chat.id));
            const items = [
              draft && { title: 'Черновик', subtitle: draft.title, run: () => void handleSelect(draft.id) },
              completed && { title: 'Готовое поручение', subtitle: displayResultRequest(completed.prompt), run: () => void handleSelect(completed.conversation_id!) },
              result && { title: 'Недавний результат', subtitle: result.name, run: () => void handleSelect(result.conversation_id!, result.message_id) },
            ].filter(item => Boolean(item));
            return items.length ? (
              <Box
                aria-label="Продолжить работу"
                component="section"
                sx={{
                  mt: 1,
                  maxWidth: 500,
                  mx: 'auto',
                  textAlign: 'left',
                  p: 1,
                  borderRadius: '14px',
                  bgcolor: 'var(--bt-panel)',
                  border: '1px solid var(--bt-hairline)',
                }}
              >
                <Box component="h2" sx={{ fontSize: '0.8125rem', fontWeight: 600, color: 'text.secondary', m: 0, px: 1, pt: 0.25, pb: 0.75 }}>
                  Продолжить работу
                </Box>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                  {items.map((item) => item && (
                    <Button
                      key={item.title}
                      fullWidth
                      onClick={item.run}
                      sx={{
                        justifyContent: 'flex-start',
                        gap: 1,
                        minWidth: 0,
                        minHeight: 44,
                        px: 1,
                        borderRadius: '10px',
                        color: 'text.primary',
                        '&:hover': { bgcolor: 'var(--bt-overlay-faint)' },
                        '& .bt-continue-arrow': { transition: 'transform 160ms cubic-bezier(0.23, 1, 0.32, 1)' },
                        '@media (hover: hover) and (pointer: fine)': {
                          '&:hover .bt-continue-arrow': { transform: 'translateX(2px)' },
                        },
                      }}
                    >
                      <Box
                        component="span"
                        sx={{
                          flexShrink: 0,
                          px: 0.9,
                          py: 0.2,
                          borderRadius: '999px',
                          fontSize: '0.75rem',
                          fontWeight: 500,
                          color: 'primary.light',
                          bgcolor: 'var(--bt-glow)',
                          border: '1px solid var(--bt-line)',
                        }}
                      >
                        {item.title}
                      </Box>
                      <Box component="span" sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'text.secondary', fontWeight: 400, fontSize: '0.875rem', textAlign: 'left' }}>
                        {item.subtitle}
                      </Box>
                      <CaretRight className="bt-continue-arrow" size={14} weight="bold" style={{ flexShrink: 0, opacity: 0.6 }} aria-hidden />
                    </Button>
                  ))}
                </Box>
              </Box>
            ) : null;
          })()}
          onStartScenario={(prompt) => { setStarterPrompt(prompt); }}
          messages={displayMessages}
          thinking={thinking}
          statusText={statusText}
          liveReasoning={pendingContent.convId === activeConvId ? pendingContent.reasoning : undefined}
          onRemoveAttachment={handleRemoveAttachment}
          onRegenerate={canRegenerateReply && !preferencesBusy ? handleRegenerate : undefined}
          onEditMessage={handleEditMessage}
          onEditImage={
            isDocgen
              ? undefined
              : (url) => {
                  setForcedEditUrl(url);
                  setSkipLastImage(false);
                  setImageModeRequest((value) => value + 1);
                }
          }
          onSuggestion={handleSend}
          onEditResult={(result, selection) => { setResultEdit({ ...result, selection, requestId: crypto.randomUUID() }); setProjectCitation(null); setProjectOpenError(''); setProjectPanel(result.projectId); }}
          onBranch={activeConvId ? text => {
            branchQuote.current = text;
            void handleCreate();
          } : undefined}
          bookmarkedIds={bookmarkedIds}
          onToggleBookmark={activeConvId ? handleToggleBookmark : undefined}
          onClarifySelection={text => { setSelectionQuote({ text }); setForcedEditUrl(null); setSkipLastImage(true); }}
          hasCanvas={Boolean(canvasSource)}
          people={sharedRoom}
          activeSourceId={sourceMessageId}
          onOpenSources={openSources}
          onOpenProjectCitation={citation => { setProjectCitation(citation); setProjectOpenError(''); setProjectPanel(citation.projectId); }}
          clarifyDocked={clarifyQuestions.length > 0}
          jumpRef={dialogueJumpRef}
          splitPane={Boolean(!compactCanvas && (documentPanel || (canvasVisible)))}
          composerSlotRef={!isMobile || (visualViewportHeight >= 620 && !hasComposerDraft) ? setSlotEl : undefined}
        />}
        <Box
          ref={composerDockRef}
          data-liquid={composerInSlot ? undefined : 'dock'}
          sx={{
            position: 'absolute',
            left: 0,
            right: 0,
            ...(composerInSlot ? { top: slotTop, bottom: 'auto' } : { bottom: 0 }),
            zIndex: 3,
            pointerEvents: 'none',
            pt: composerInSlot ? 0 : isMobile ? 0.75 : clarifyQuestions.length ? 2 : 3.25,
            background: composerInSlot
              ? 'none'
              : isMobile ? 'linear-gradient(transparent, var(--bt-fade-solid) 8px)'
              : 'linear-gradient(180deg, transparent 0px, var(--bt-fade) 18px, var(--bt-fade-solid) 36px)',
          }}
        >
          <Box data-workspace-composer sx={{ ...CHAT_COL, ...((canvasVisible || documentPanel) && !compactCanvas ? { maxWidth: '100%', px: 1.75 } : {}), position: 'relative', display: 'flex', flexDirection: 'column', maxHeight: 'calc(var(--bt-viewport-h, 100dvh) - 76px)', pb: { xs: 'max(8px, env(safe-area-inset-bottom))', md: 1.5 }, pointerEvents: 'auto' }}>
            <Box sx={{ minHeight: 0, flex: '0 1 auto', overflowY: 'auto', overflowX: 'hidden' }}>
            <QuotaNotice />
            <Box ref={setChipsHost} />
            {clarifyQuestions.length > 0 && (
              <Box sx={{ mb: 1.5 }}>
                <ClarifyCard
                  key={clarifyQuestions.map((question) => question.prompt).join('|')}
                  questions={clarifyQuestions}
                  onSubmit={(text) => {
                    void handleSend(text);
                  }}
                />
              </Box>
            )}
            {!sharedRoom && activeConvId && projectBinding.data?.project_id && <ProjectContextControl key={activeConvId} conversationId={activeConvId} projectId={projectBinding.data.project_id} disabled={thinking} />}
            </Box>
            {waiting.length > 0 && (
              <Box
                aria-label="Очередь сообщений"
                sx={{
                  mb: 1,
                  p: 1,
                  borderRadius: '14px',
                  bgcolor: 'var(--bt-panel)',
                  border: '1px solid var(--bt-hairline)',
                  fontSize: 13,
                }}
              >
                <Box sx={{ px: 0.75, pb: 0.5, fontSize: '0.75rem', fontWeight: 600, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
                  В очереди · {waiting.length}
                </Box>
                <Box sx={{ maxHeight: '16dvh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                  {waiting.map((q, i) => (
                    <Box
                      key={q.id}
                      sx={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 1,
                        px: 0.75,
                        py: 0.35,
                        borderRadius: '8px',
                        ...(i > 0 && { borderTop: '1px solid var(--bt-hairline)' }),
                      }}
                    >
                      <Box component="span" sx={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: 'text.primary' }}>
                        {i + 1}. {q.text || q.files[0]?.name}
                      </Box>
                      {!thinking && !i && (
                        <Button size="small" disabled={historyPending || !!sharedRoom} onClick={() => void dispatch(q)} sx={{ minHeight: 30, px: 1 }}>
                          Отправить
                        </Button>
                      )}
                      <Button size="small" color="inherit" onClick={() => setQueue(prev => prev.filter(x => x.id !== q.id))} sx={{ minHeight: 30, px: 1, color: 'text.secondary' }}>
                        Убрать
                      </Button>
                    </Box>
                  ))}
                </Box>
              </Box>
            )}
            <MessageInput
              addFilesRef={composerAddFilesRef}
              loadMentions={sharedRoom?undefined:loadMentions}
              conversationId={activeConvId}
              selectionQuote={selectionQuote}
              onClearSelectionQuote={() => setSelectionQuote(null)}
              onSend={(text, files=[], mode='chat') => {
                if(!thinking)return handleSend(text,files,mode,false,true);
                if(!activeConvId||sharedRoom||waiting.length>=10)return false;
                const q={id:crypto.randomUUID(),chat:activeConvId,text,files,mode,model:models?.selected,after:lastReply?.id};
                setQueue(prev=>[...prev,q]);
                return true;
              }}
              sendFailure={sendFailures[activeConvId || 'new']}
              disabled={historyPending || (thinking && (!activeConvId || !!sharedRoom || waiting.length>=10))}
              starterPrompt={starterPrompt}
              onStarterApplied={() => setStarterPrompt(null)}
              onDraftPresenceChange={isMobile ? setHasComposerDraft : undefined}
              isGenerating={thinking}
              onStop={handleStop}
              editSourceUrl={forcedEditUrl || (!skipLastImage ? lastChatImageUrl(displayMessages) : null)}
              onClearEditSource={() => {
                setForcedEditUrl(null);
                setSkipLastImage(true);
              }}
              imageModeRequest={imageModeRequest}
            />
            <Box component="p" sx={{ mt: 0.4, mb: 0, textAlign: 'center', fontSize: '0.6875rem', color: 'var(--bt-ink-muted)', opacity: 0.85 }}>
              ИИ может ошибаться. Проверяйте {isMobile ? 'факты' : 'важную информацию'}.
            </Box>
          </Box>
        </Box>
      </Box>
      {sharedRoom && activeConvId && (
        <RoomChat
          key={activeConvId}
          conversationId={activeConvId}
          open={Boolean(roomOpenById[activeConvId])}
          onClose={() => setRoomOpenById((prev) => ({ ...prev, [activeConvId]: false }))}
        />
      )}
      <ConversationTools context={{ chats: sidebarConversations, pins: pinnedIds, projects: projectsQuery.data || [], active: activeConvId }} mode={toolsMode} initialQuery={toolsQuery} onMode={setToolsMode} onClose={() => setToolsMode(null)} onSelect={handleSelect}
        clarification={activeConvId && clarifyQuestions.length ? { conversationId: activeConvId, messageId: displayMessages.at(-1)?.message_id } : undefined} />
      <Snackbar open={!!deletedChat} autoHideDuration={10000} onClose={() => setDeletedChat(null)} message="Беседа перемещена в корзину" action={<Button onClick={() => { const id = deletedChat; if (id) void apiFetch(`/conversations/${id}/restore`, { method: 'POST' }).then(() => { setDeletedChat(null); queryClient.invalidateQueries({ queryKey: ['conversations'] }); queryClient.invalidateQueries({ queryKey: ['trash'] }); }).catch(() => setProjectNotice({ text: 'Не удалось восстановить беседу. Попробуйте через корзину.', warning: true })); }}>Отменить</Button>} />
      <Snackbar open={!!projectNotice} autoHideDuration={projectNotice?.warning ? undefined : 6000} onClose={(_, reason) => { if (reason !== 'clickaway') setProjectNotice(null); }} anchorOrigin={{ vertical: 'top', horizontal: 'center' }}><Alert severity={projectNotice?.warning ? 'warning' : 'success'} onClose={() => setProjectNotice(null)} sx={{ maxWidth: 480 }}>{projectNotice?.text}</Alert></Snackbar>
      {projectPanel !== null && <Box sx={{ flex: projectSideBySide && projectPanel ? '0 0 48%' : '1 1 100%', minWidth: 0, minHeight: 0, borderLeft: projectSideBySide && projectPanel ? '1px solid var(--bt-hairline)' : 'none' }}>
        <ProjectWorkspace editRequest={resultEdit?.projectId === projectPanel ? resultEdit : null} citation={projectCitation?.projectId === projectPanel ? projectCitation : null} onProjectDeleted={handleProjectDeleted} key={projectPanel || 'create-project'} projectId={projectPanel} conversationId={!sharedRoom && projectBinding.data?.project_id === projectPanel ? activeConvId : undefined} externalError={projectOpenError} expanded={projectExpanded} onToggleSize={canSplitProject ? () => setProjectExpanded(value => !value) : undefined}
          onClose={() => { ++projectRequestRef.current; setProjectPanel(null); setProjectCitation(null); setResultEdit(null); }}
          onCreated={project => { queryClient.invalidateQueries({ queryKey: ['projects'] }); void openProject(project.id); }}
          onSelectChat={id => { ++projectRequestRef.current; void handleSelect(id); }} />
      </Box>}
      {documentPanel && !compactCanvas && previewFile && <ResizablePanel label="Документ" expanded={panelExpanded} onExpand={setPanelExpanded}>
        <DocumentPreview key={`${previewConversation}/${previewFile.name}`} file={previewFile} conversationId={previewConversation} onClose={closePreview} />
      </ResizablePanel>}
      {projectPanel === null && !documentPanel && canvasVisible && !compactCanvas && (
        <ResizablePanel label="Холст" hideHeader expanded={panelExpanded} onExpand={setPanelExpanded}>
        <DesignCanvas source={canvasSource} thinking={thinking} statusText={statusText}
          expanded={panelExpanded} onToggleExpand={() => setPanelExpanded(value => !value)}
          versions={canvasVersions} onVersion={setSelectedCanvas}
          artifacts={conversationArtifacts} onSelectArtifact={setSelectedCanvas}
          onEdit={canvasSource?.url?.startsWith('/uploads/previews/') ? undefined : (prompt) => { void handleSend(prompt, [], 'chat', true); }} onClose={closeCanvas} />
        </ResizablePanel>
      )}
      </Box>
      <Drawer anchor="right" open={documentPanel && compactCanvas} onClose={closePreview} transitionDuration={reduceMotion ? 0 : undefined} PaperProps={{
        role: 'dialog', 'aria-modal': true, 'aria-label': 'Просмотр файла',
        sx: { width: '100%', height: `min(100dvh, ${visualViewportHeight}px)`, top: visualViewportTop, bgcolor: 'background.default', backgroundImage: 'none' },
      }}>
        {previewFile && <DocumentPreview key={`${previewConversation}/${previewFile.name}`} file={previewFile} conversationId={previewConversation} onClose={closePreview} />}
      </Drawer>
      {projectPanel === null && compactCanvas && canvasVisible && (
        <Drawer
          anchor="right"
          open={canvasVisible && !documentPanel}
          onClose={closeCanvas}
          ModalProps={{ keepMounted: true }}
          PaperProps={{
            sx: {
              height: `min(100dvh, ${visualViewportHeight}px)`,
              width: '100%',
              maxHeight: '100%',
              bgcolor: 'background.default',
              backgroundImage: 'none',
              overflow: 'hidden',
            },
          }}
        >
          <DesignCanvas
            source={canvasSource}
            thinking={thinking}
            statusText={statusText}
            compact
            versions={canvasVersions}
            onVersion={setSelectedCanvas}
            artifacts={conversationArtifacts}
            onSelectArtifact={setSelectedCanvas}
            onEdit={canvasSource?.url?.startsWith('/uploads/previews/') ? undefined : (prompt) => { void handleSend(prompt, [], 'chat', true); }}
            onClose={closeCanvas}
          />
        </Drawer>
      )}
      <DialogueJumpSheet
        open={isMobile && dialogueSheetOpen}
        questions={questionTicks}
        onClose={() => setDialogueSheetOpen(false)}
        onOpen={() => setDialogueSheetOpen(true)}
        onJump={(id) => dialogueJumpRef.current?.(id)}
      />
      <SourcesSheet
        side={!isMobile}
        sources={focusedSources}
        scoped={Boolean(focusedSourceMessage)}
        allCount={allSources.length}
        onShowAll={() => setSourceMessageId(undefined)}
        open={sourcesSheetOpen}
        onClose={() => setSourcesSheetOpen(false)}
        onOpen={() => setSourcesSheetOpen(true)}
      />
      {activeConvId && (
        <ShareDialog conversationId={activeConvId} open={shareOpen} onClose={() => setShareOpen(false)} />
      )}
      <DocumentEditorDialog conversationId={activeConvId} />
      <Dialog open={helpOpen} onClose={() => setHelpOpen(false)} fullWidth maxWidth="sm" aria-labelledby="chat-help-title" PaperProps={{ sx: { borderRadius: '18px' } }}>
        <DialogTitle id="chat-help-title">Справка и горячие клавиши</DialogTitle>
        <DialogContent>
          <p>«Чат» отвечает на вопросы и ищет источники. В «Оркестраторе» выберите профиль для работы с файлами, научных задач или кода.</p>
          <p>Перетащите любые файлы прямо в окно чата или нажмите «+», чтобы прикрепить. Двойной клик по названию беседы в списке сразу открывает переименование.</p>
          <Box sx={{ mt: 2, pt: 1.5, borderTop: '1px solid var(--bt-hairline)' }}>
            <Box sx={{ fontSize: '0.75rem', fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'text.muted', mb: 1.25 }}>
              Горячие клавиши
            </Box>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1 }}>
              {[
                ['Ctrl + K', 'Поиск и команды'],
                ['Ctrl + Shift + O', 'Новый чат'],
                ['Ctrl + B', 'Свернуть / развернуть панель'],
                ['/', 'Фокус на ввод'],
                ['Enter / Shift + Enter', 'Отправка / новая строка'],
                ['Esc', 'Закрыть окно или меню'],
              ].map(([keys, desc]) => (
                <Box key={keys} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, px: 1.25, py: 0.75, borderRadius: '10px', bgcolor: 'var(--bt-overlay-faint)', border: '1px solid var(--bt-hairline)' }}>
                  <Box component="span" sx={{ fontSize: '0.8125rem', color: 'text.secondary' }}>{desc}</Box>
                  <Box component="kbd" sx={{ px: 0.65, py: 0.15, borderRadius: '5px', border: '1px solid var(--bt-hairline)', fontSize: '0.72rem', fontFamily: 'inherit', color: 'text.primary', whiteSpace: 'nowrap' }}>{keys}</Box>
                </Box>
              ))}
            </Box>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setHelpOpen(false)}>Закрыть</Button>
          <Button onClick={() => { setHelpOpen(false); setFilesScope('all'); setFilesOpen(true); }}>Открыть библиотеку</Button>
        </DialogActions>
      </Dialog>
      {resultTarget && <ResultVersions key={String(resultTarget.target.messageId) + resultTarget.target.name} {...resultTarget}
        canEditFile={Boolean(models?.computerAvailable)}
        onClose={() => setResultTarget(current => current === resultTarget ? null : current)} onRevise={reviseResult} />}
      <ConversationFilesDrawer
        conversationId={activeConvId}
        open={filesOpen}
        scope={filesScope}
        onClose={() => setFilesOpen(false)}
        onOpenChat={handleSelect}
        onOpenResult={(target, edit) => { void handleSelect(target.conversationId); openResult(target, edit); }}
      />
      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        conversations={sidebarConversations}
        pinnedIds={pinnedIds}
        activeId={activeConvId}
        darkMode={colorMode.mode === 'dark'}
        sidebarCollapsed={sidebarCollapsed}
        isMobile={isMobile}
        onSelectConversation={(id) => { ++projectRequestRef.current; void handleSelect(id); }}
        onCreateChat={() => { void handleCreate(null); }}
        onToggleTheme={() => colorMode.toggle()}
        onOpenLibrary={() => { setFilesScope('all'); setFilesOpen(true); }}
        onToggleSidebar={() => changeSidebar(!sidebarCollapsed)}
        onOpenHelp={() => setHelpOpen(true)}
        onExportMarkdown={displayMessages.some(m => m.role === 'assistant') ? exportMarkdown : undefined}
        activePalette={colorMode.palette}
        onSelectPalette={colorMode.setPalette}
        bookmarks={bookmarks}
        onOpenBookmark={(bm) => { ++projectRequestRef.current; void handleSelect(bm.conversationId); }}
        soundEnabled={soundEnabled}
        onToggleSound={() => {
          const next = !soundEnabled;
          setSoundEnabled(next);
          setChimeEnabled(next);
          setBookmarkToast(next ? 'Звук готовности включён' : 'Звук готовности выключен');
        }}
        onFullSearch={(q) => openConversationTools('search', q)}
      />
      <Snackbar
        open={Boolean(bookmarkToast)}
        autoHideDuration={2200}
        onClose={() => setBookmarkToast('')}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        message={bookmarkToast}
        ContentProps={{
          sx: {
            borderRadius: '999px',
            bgcolor: 'var(--bt-elevated)',
            color: 'text.primary',
            border: '1px solid var(--bt-hairline)',
            boxShadow: 'var(--bt-shadow-menu)',
            fontSize: '0.8125rem',
            py: 0.5,
            px: 2,
          },
        }}
      />
    </Box>
    </CanvasNavigation.Provider>
    </ConversationModeContext.Provider>
  );
}
