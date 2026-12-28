export type ArtifactKind = 'html' | 'svg' | 'mermaid' | 'code' | 'markdown' | 'slides';

export type StudioCanvasSource = {
  id?: string;
  url?: string;
  html?: string;
  content?: string;
  language?: string;
  kind?: ArtifactKind;
  name: string;
  groupKey?: string;
  messageId?: string;
};

export type QuickEditAction = 'simplify' | 'rewrite' | 'verify-numbers' | 'custom';

type MessageLike = {
  id?: string;
  message_id?: number;
  role?: string;
  content?: string;
};

const LANG_EXT: Record<string, string> = {
  html: 'html',
  htm: 'html',
  svg: 'svg',
  mermaid: 'mmd',
  markdown: 'md',
  md: 'md',
  javascript: 'js',
  js: 'js',
  jsx: 'jsx',
  typescript: 'ts',
  ts: 'ts',
  tsx: 'tsx',
  python: 'py',
  py: 'py',
  json: 'json',
  css: 'css',
  scss: 'scss',
  sql: 'sql',
  bash: 'sh',
  sh: 'sh',
  shell: 'sh',
  yaml: 'yml',
  yml: 'yml',
  xml: 'xml',
  go: 'go',
  rust: 'rs',
  rs: 'rs',
  java: 'java',
  cpp: 'cpp',
  c: 'c',
  csharp: 'cs',
  cs: 'cs',
  php: 'php',
  ruby: 'rb',
  rb: 'rb',
  swift: 'swift',
  kotlin: 'kt',
  txt: 'txt',
};

const LANG_LABEL: Record<string, string> = {
  javascript: 'JavaScript',
  js: 'JavaScript',
  jsx: 'React JSX',
  typescript: 'TypeScript',
  ts: 'TypeScript',
  tsx: 'React TSX',
  python: 'Python',
  py: 'Python',
  json: 'JSON',
  css: 'CSS',
  scss: 'SCSS',
  sql: 'SQL',
  bash: 'Bash',
  sh: 'Shell',
  shell: 'Shell',
  yaml: 'YAML',
  yml: 'YAML',
  xml: 'XML',
  go: 'Go',
  rust: 'Rust',
  rs: 'Rust',
  java: 'Java',
  cpp: 'C++',
  c: 'C',
  csharp: 'C#',
  cs: 'C#',
  php: 'PHP',
  ruby: 'Ruby',
  rb: 'Ruby',
  swift: 'Swift',
  kotlin: 'Kotlin',
  html: 'HTML',
  htm: 'HTML',
  svg: 'SVG',
  mermaid: 'Mermaid',
  markdown: 'Markdown',
  md: 'Markdown',
};

export function extensionForArtifact(kind: ArtifactKind, language?: string): string {
  if (kind === 'html' || kind === 'slides') return 'html';
  if (kind === 'svg') return 'svg';
  if (kind === 'mermaid') return 'mmd';
  if (kind === 'markdown') return 'md';
  const norm = (language || '').toLowerCase();
  return LANG_EXT[norm] || 'txt';
}

export function normalizeLanguage(lang?: string): string {
  return (lang || '').trim().toLowerCase();
}

export function kindFromLanguage(lang: string, code: string): ArtifactKind | null {
  const l = normalizeLanguage(lang);
  if (l === 'html' || l === 'htm') {
    if (/<[a-z][\s\S]*>/i.test(code) && code.trim().length >= 60) {
      return /class\s*=\s*['"][^'"]*\bslide\b/i.test(code) ? 'slides' : 'html';
    }
    return null;
  }
  if (l === 'svg') {
    return /<svg\b/i.test(code) ? 'svg' : null;
  }
  if (l === 'mermaid') {
    return code.trim().length >= 8 ? 'mermaid' : null;
  }
  if (l === 'markdown' || l === 'md') {
    return code.trim().length >= 160 ? 'markdown' : null;
  }
  // Ignore custom bitthink widget/card fences
  if (l.startsWith('bitthink-')) return null;
  const lineCount = code.split(/\r?\n/).length;
  if (lineCount >= 8 || code.trim().length >= 280) {
    return 'code';
  }
  return null;
}

export function inferArtifactKind(source: StudioCanvasSource, resolvedDoc?: string): ArtifactKind {
  if (source.kind) return source.kind;
  const content = resolvedDoc || source.html || source.content || '';
  if (source.html || source.url || /\.html?$/i.test(source.name || '')) {
    return /class\s*=\s*['"][^'"]*\bslide\b/i.test(content) ? 'slides' : 'html';
  }
  const l = normalizeLanguage(source.language);
  if (l === 'mermaid' || /\.mmd$/i.test(source.name)) return 'mermaid';
  if (l === 'svg' || /\.svg$/i.test(source.name)) return 'svg';
  if (l === 'markdown' || l === 'md' || /\.md$/i.test(source.name)) return 'markdown';
  return 'code';
}

function cleanTitle(raw: string): string {
  return raw.replace(/\s+/g, ' ').replace(/^[#*`\-–—\s]+|[#*`:\s]+$/g, '').trim().slice(0, 64);
}

export function inferArtifactTitle(lang: string, code: string, fallbackIndex?: number): string {
  const l = normalizeLanguage(lang);
  const suffix = fallbackIndex && fallbackIndex > 1 ? ` ${fallbackIndex}` : '';

  if (l === 'html' || l === 'htm') {
    const titleMatch = /<title[^>]*>([^<]{2,80})<\/title>/i.exec(code);
    if (titleMatch) return cleanTitle(titleMatch[1]);
    const h1Match = /<h1[^>]*>([^<]{2,80})<\/h1>/i.exec(code);
    if (h1Match) return cleanTitle(h1Match[1]);
    if (/class\s*=\s*['"][^'"]*\bslide\b/i.test(code)) return `Презентация${suffix}`;
    return `HTML-прототип${suffix}`;
  }

  if (l === 'svg') {
    const titleMatch = /<title[^>]*>([^<]{2,80})<\/title>/i.exec(code);
    if (titleMatch) return cleanTitle(titleMatch[1]);
    return `SVG-графика${suffix}`;
  }

  if (l === 'mermaid') {
    const titleMatch = /^\s*title\s+(.+)$/im.exec(code);
    if (titleMatch) return cleanTitle(titleMatch[1]);
    const first = code.trim().split(/\r?\n/)[0] || '';
    if (/^sequenceDiagram/i.test(first)) return `Диаграмма последовательности${suffix}`;
    if (/^erDiagram/i.test(first)) return `ER-схема${suffix}`;
    if (/^classDiagram/i.test(first)) return `Диаграмма классов${suffix}`;
    if (/^stateDiagram/i.test(first)) return `Диаграмма состояний${suffix}`;
    if (/^gantt/i.test(first)) return `Диаграмма Ганта${suffix}`;
    if (/^pie/i.test(first)) return `Круговая диаграмма${suffix}`;
    if (/^mindmap/i.test(first)) return `Ментальная карта${suffix}`;
    if (/^timeline/i.test(first)) return `Таймлайн${suffix}`;
    return `Диаграмма Mermaid${suffix}`;
  }

  if (l === 'markdown' || l === 'md') {
    const headingMatch = /^\s*#{1,3}\s+(.+)$/m.exec(code);
    if (headingMatch) return cleanTitle(headingMatch[1]);
    return `Документ${suffix}`;
  }

  const label = LANG_LABEL[l] || (l ? l.toUpperCase() : 'Код');
  const firstDef = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|def|const|interface|type|func|struct)\s+([A-Za-z_][A-Za-z0-9_]*)/m.exec(code);
  if (firstDef?.[1] && firstDef[1].length <= 36) {
    return `${firstDef[1]} (${label})`;
  }
  return `Код (${label})${suffix}`;
}

export function normalizeGroupKey(kind: ArtifactKind, name: string, language?: string): string {
  const base = (name || '')
    .toLowerCase()
    .replace(/\.[a-z0-9]{1,6}$/i, '')
    .replace(/\s+(?:v?\d+|версия\s*\d+)$/i, '')
    .replace(/[^a-zа-яё0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '');
  if (kind === 'code' && language) return `${kind}:${normalizeLanguage(language)}:${base || 'snippet'}`;
  return `${kind}:${base || kind}`;
}

export function artifactContentKey(source: StudioCanvasSource | null | undefined): string {
  if (!source) return '';
  if (source.url) return `url:${source.url}`;
  if (source.id) return `id:${source.id}`;
  if (source.html) return `html:${source.html.length}:${source.html.slice(0, 120)}`;
  if (source.content) return `content:${source.language || ''}:${source.content.length}:${source.content.slice(0, 120)}`;
  return `name:${source.name}`;
}

const FENCE_RE = /```([a-zA-Z0-9_+\-.]*)\r?\n([\s\S]*?)```/g;

export function extractInlineArtifacts(messages: MessageLike[]): StudioCanvasSource[] {
  const items: StudioCanvasSource[] = [];
  const seen = new Set<string>();
  const kindCounters: Record<string, number> = {};

  for (const message of messages) {
    if (message.role && message.role !== 'assistant') continue;
    const text = message.content || '';
    if (!text.includes('```')) continue;
    const msgId = String(message.message_id ?? message.id ?? '');
    FENCE_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    let blockIndex = 0;
    while ((match = FENCE_RE.exec(text)) !== null) {
      const lang = normalizeLanguage(match[1]);
      const code = (match[2] || '').replace(/\s+$/, '');
      if (!code.trim()) continue;
      const kind = kindFromLanguage(lang, code);
      if (!kind) continue;
      const dedupeKey = `${kind}:${lang}:${code}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      kindCounters[kind] = (kindCounters[kind] || 0) + 1;
      const name = inferArtifactTitle(lang, code, kindCounters[kind]);
      const groupKey = normalizeGroupKey(kind, name, lang);
      const id = `${msgId || 'msg'}-${blockIndex}-${kind}`;
      blockIndex += 1;
      items.push({
        id,
        name,
        kind,
        language: lang || (kind === 'html' || kind === 'slides' ? 'html' : kind),
        content: code,
        html: kind === 'html' || kind === 'slides' ? code : undefined,
        groupKey,
        messageId: msgId || undefined,
      });
    }
  }
  return items;
}

export function versionsForArtifact(
  messages: MessageLike[],
  activeSource: StudioCanvasSource | null,
  serverVersions: StudioCanvasSource[],
): StudioCanvasSource[] {
  if (!activeSource) return serverVersions;
  // Server HTML canvas uses backend attachment versions
  if (activeSource.url || (!activeSource.content && serverVersions.some((v) => artifactContentKey(v) === artifactContentKey(activeSource)))) {
    return serverVersions;
  }
  const inline = extractInlineArtifacts(messages);
  if (!inline.length) return [activeSource];

  const activeKind = inferArtifactKind(activeSource);
  const activeGroup = activeSource.groupKey || normalizeGroupKey(activeKind, activeSource.name, activeSource.language);

  const exactGroup = inline.filter((item) => item.groupKey === activeGroup);
  if (exactGroup.length > 1) return exactGroup;

  // Fallback: if the model slightly renamed the artifact on revision, group same-kind items
  const sameKind = inline.filter((item) => {
    if (item.kind !== activeKind) return false;
    if (activeKind === 'code') {
      return normalizeLanguage(item.language) === normalizeLanguage(activeSource.language);
    }
    return true;
  });
  if (sameKind.length >= 1) {
    const activeKey = artifactContentKey(activeSource);
    const hasActive = sameKind.some((item) => artifactContentKey(item) === activeKey || (activeSource.content && item.content === activeSource.content));
    return hasActive ? sameKind : [...sameKind, activeSource];
  }
  return [activeSource];
}

export type ConversationArtifactEntry = {
  source: StudioCanvasSource;
  kind: ArtifactKind;
  versionCount: number;
  groupKey: string;
};

export function listConversationArtifacts(
  messages: MessageLike[],
  serverVersions: StudioCanvasSource[],
): ConversationArtifactEntry[] {
  const entries: ConversationArtifactEntry[] = [];

  if (serverVersions.length > 0) {
    const latestServer = serverVersions[serverVersions.length - 1];
    entries.push({
      source: latestServer,
      kind: inferArtifactKind(latestServer),
      versionCount: serverVersions.length,
      groupKey: 'server-canvas',
    });
  }

  const inline = extractInlineArtifacts(messages);
  const groups = new Map<string, { items: StudioCanvasSource[]; kind: ArtifactKind; language?: string }>();
  for (const item of inline) {
    const kind = inferArtifactKind(item);
    const key = item.groupKey || normalizeGroupKey(kind, item.name, item.language);
    const existing = groups.get(key);
    if (existing) {
      existing.items.push(item);
    } else {
      groups.set(key, { items: [item], kind, language: item.language });
    }
  }

  for (const [groupKey, group] of groups.entries()) {
    const latest = group.items[group.items.length - 1];
    entries.push({
      source: latest,
      kind: group.kind,
      versionCount: group.items.length,
      groupKey,
    });
  }

  return entries;
}

export function canOpenCodeOnCanvas(lang: string, code: string): boolean {
  return kindFromLanguage(lang, code) !== null;
}

export function buildQuickEditPrompt(
  action: QuickEditAction,
  artifactName: string,
  selectionText: string,
  customInstruction?: string,
  slide?: number,
): string {
  const cleanName = artifactName.replace(/\.html?$/i, '').trim() || 'текущий артефакт';
  const snippet = selectionText.trim().slice(0, 600);
  const where = slide ? ` (слайд ${slide})` : '';
  const target = snippet ? `выделенный фрагмент «${snippet}»` : 'весь артефакт';

  switch (action) {
    case 'simplify':
      return `В артефакте «${cleanName}»${where} упрости ${target}: сделай формулировки и структуру короче, яснее и легче для чтения. Остальную часть артефакта сохрани без лишних изменений и верни обновлённую версию целиком.`;
    case 'rewrite':
      return `В артефакте «${cleanName}»${where} перепиши ${target}: улучши стиль, точность и подачу, сохранив смысл. Остальную часть артефакта сохрани без изменений и верни обновлённую версию целиком.`;
    case 'verify-numbers':
      return `В артефакте «${cleanName}»${where} проверь все цифры, формулы, расчёты и единицы измерения в ${snippet ? `фрагменте «${snippet}»` : 'тексте'}. Исправь ошибки, если найдёшь, кратко поясни что проверено и верни обновлённую версию артефакта целиком.`;
    case 'custom': {
      const instruction = (customInstruction || '').trim();
      if (snippet) {
        return `В артефакте «${cleanName}»${where} измени ${target}: ${instruction}. Остальные элементы и содержание сохрани, верни обновлённую версию целиком.`;
      }
      return `Измени артефакт «${cleanName}»: ${instruction}. Сохрани остальные элементы и содержание, верни обновлённую версию целиком.`;
    }
  }
}
