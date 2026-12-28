import { createContext, useSyncExternalStore } from 'react';

const KEY = 'bt-conversation-mode';
const listeners = new Set<() => void>();
const memory: Record<string, string | null> = {};

export const ConversationModeContext = createContext<{ key: string; selected: string } | null>(null);

export function isOrchestratorProfile(model?: string) {
  return model === 'director' || model === 'scientist' || model === 'turbo-smart' || model === 'docgen';
}

export function visibleConversationMode(model: string) {
  return ['gpt-6-sol', 'gpt-6.2-sol', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-sol-pro'].includes(model) ? 'auto' : model;
}

function read(): Record<string, string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  } catch {
    return {};
  }
}

export function conversationMode(key: string, previousId?: string): string | undefined {
  const all = read();
  const saved = key in memory ? memory[key] : all[key] ?? (previousId ? all[previousId] : undefined);
  return saved && !['studio', 'search', 'gpt-6-astra', 'kimi-k2.6'].includes(saved) ? saved : saved ? 'auto' : undefined;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const storage = (event: StorageEvent) => {
    if (event.key === KEY) listener();
  };
  window.addEventListener('storage', storage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', storage);
  };
}

export function useConversationMode(key: string, previousId?: string) {
  return useSyncExternalStore(subscribe, () => conversationMode(key, previousId), () => undefined);
}

export function rememberConversationMode(key: string, model?: string) {
  if (conversationMode(key) === model) return;
  const all = read();
  if (model) all[key] = model;
  else delete all[key];
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
    delete memory[key];
  } catch {
    memory[key] = model ?? null;
  }
  listeners.forEach(listener => listener());
}
