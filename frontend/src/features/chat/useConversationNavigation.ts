import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { measure } from '@/api/performance';
import { useSearchParams } from 'react-router-dom';
import { apiFetch } from '@/api/client';
import type { ConversationItem } from './ChatSidebar';
import { rememberConversation } from '@/navigation/chatLocation';

export function useConversationNavigation(options: { onExternalSelection: () => void; onPersistError: (message: string) => void }) {
  const callbacks = useRef(options);
  callbacks.current = options;
  const [searchParams, setSearchParams] = useSearchParams();
  const openNewChat = searchParams.get('new') === '1' || !searchParams.get('c');
  const requestedConversation = searchParams.get('c');
  const [activeConvId, setActiveConvId] = useState<string | undefined>(() => openNewChat ? undefined : requestedConversation || undefined);
  const activeConvRef = useRef(activeConvId);
  activeConvRef.current = activeConvId;
  const locationConversation = openNewChat ? undefined : requestedConversation || undefined;
  const appliedLocationRef = useRef(locationConversation);
  const selectionRequestRef = useRef(0);
  const conversationsQuery = useInfiniteQuery<ConversationItem[]>({
    queryKey: ['conversations', 'pages'],
    initialPageParam: 0,
    queryFn: async ({ signal, pageParam }) => {
      const started = performance.now();
      const result = await apiFetch(`/conversations?limit=50&offset=${pageParam}`, { signal, timeoutMs: 15000 });
      measure('list_load', performance.now() - started);
      return result;
    },
    getNextPageParam: (page, pages) => page.length === 50 ? pages.length * 50 : undefined,
    staleTime: 5_000,
  });
  const loadedConversations = conversationsQuery.data?.pages.flat() || [];
  const selected = useQuery<ConversationItem>({ queryKey: ['conversation-summary', activeConvId],
    queryFn: ({ signal }) => apiFetch(`/conversations/${activeConvId}/summary`, { signal, timeoutMs: 15000 }),
    enabled: !!activeConvId && conversationsQuery.isFetched && !loadedConversations.some(item => item.id === activeConvId) });
  const conversations = selected.data?.id && !loadedConversations.some(item => item.id === selected.data.id)
    ? [...loadedConversations, selected.data] : loadedConversations;
  useLayoutEffect(() => {
    if (appliedLocationRef.current === locationConversation) return;
    appliedLocationRef.current = locationConversation;
    if (locationConversation !== activeConvRef.current) {
      ++selectionRequestRef.current;
      callbacks.current.onExternalSelection();
      setActiveConvId(locationConversation);
    }
  }, [locationConversation]);

  useLayoutEffect(() => { rememberConversation(activeConvId); }, [activeConvId]);

  const activateMutation = useMutation({
    // Persist rapid selections in order, so a slow earlier request cannot
    // become the server's active conversation after the latest selection.
    scope: { id: 'activate-conversation' },
    mutationFn: (id: string) => apiFetch(`/conversations/${id}/activate`, { method: 'POST', timeoutMs: 15000 }),
  });

  useEffect(() => {
    if (!activeConvId) return;
    activateMutation.mutate(activeConvId, { onError: () => {
      if (activeConvRef.current === activeConvId) callbacks.current.onPersistError('Не удалось сохранить выбор беседы. Она останется открытой; повторите выбор, когда соединение восстановится.');
    } });
  }, [activeConvId]);

  return { activeConvId, setActiveConvId, activeConvRef, selectionRequestRef, openNewChat, setSearchParams,
    conversationsQuery, conversations, activateMutation };
}
