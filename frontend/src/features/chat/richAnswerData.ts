/** A deliberately small, data-only format. Model output never becomes HTML. */
export interface AnswerCardData {
  title: string;
  description: string;
  price?: string;
  pros?: string[];
  cons?: string[];
  meta?: string;
  url?: string;
  linkLabel?: string;
  badge?: string;
  image?: string;
}

export function safeCardUrl(value: unknown, image = false): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return;
  if (image && /^\/uploads\/(?!\/)[^\s\\]+$/.test(value) && !/%(?:2f|5c|2e)/i.test(value)) {
    const normalized = new URL(value, 'https://bit-think.invalid');
    return normalized.pathname.startsWith('/uploads/') ? value : undefined;
  }
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return;
    if (image && (url.protocol !== 'https:' || /^\d+(?:\.\d+){3}$|^[[]|(?:^|\.)(?:localhost|local|internal)\.?$/i.test(url.hostname))) return;
    return url.href;
  } catch { return; }
}

export function parseAnswerCard(text: string): AnswerCardData | null {
  if (text.length > 16000) return null;
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const v = value as Record<string, unknown>;
    const field = (key: string, max: number) => typeof v[key] === 'string' ? (v[key] as string).trim().slice(0, max) : undefined;
    const listField = (key: string) => Array.isArray(v[key])
      ? (v[key] as unknown[]).filter((x): x is string => typeof x === 'string').map(x => x.trim().slice(0, 140)).filter(Boolean).slice(0, 6)
      : [];
    const title = field('title', 180), description = field('description', 4000);
    if (!title || !description) return null;
    const pros = listField('pros'), cons = listField('cons');
    return {
      title,
      description,
      price: field('price', 80),
      pros: pros.length ? pros : undefined,
      cons: cons.length ? cons : undefined,
      meta: field('meta', 400),
      url: safeCardUrl(v.url),
      linkLabel: field('linkLabel', 80),
      badge: field('badge', 40),
      image: safeCardUrl(v.image, true),
    };
  } catch { return null; }
}

export type PollQuestion = { label: string; options: string[] } | { label: string; checked: boolean };
export type AnswerPollData = { title: string; questions: PollQuestion[] };
export type AnswerGalleryData = { title: string; items: { src: string; caption: string }[] };

type MdNode = {
  type: string; value?: string; children?: MdNode[]; checked?: boolean | null;
  url?: string; alt?: string; data?: { hProperties?: Record<string, string> };
};

function labelText(node: MdNode, limit: number): string {
  if (node.type === 'text' || node.type === 'inlineCode') return (node.value || '').trim();
  if (!['paragraph', 'listItem', 'strong', 'emphasis'].includes(node.type) || node.children?.length !== 1) return '';
  const text = labelText(node.children[0], limit);
  return text.length <= limit && !/[\r\n]/.test(text) ? text : '';
}

function pollFromQuote(title: string, blocks: MdNode[]): AnswerPollData | null {
  const questions: PollQuestion[] = [];
  let label = '';
  for (const block of blocks) {
    if (block.type === 'paragraph' && !label) {
      label = labelText(block, 120);
      if (!label) return null;
      continue;
    }
    if (block.type !== 'list' || !block.children?.length || block.children.length > 6) return null;
    const options = block.children.map(item => labelText(item, 100));
    if (options.some(option => !option) || new Set(options).size !== options.length) return null;
    const radioOptions = options.filter((_, index) => typeof block.children![index].checked !== 'boolean');
    if (radioOptions.length) {
      if (!label || radioOptions.length < 2) return null;
      questions.push({ label, options: radioOptions });
    }
    label = '';
    for (const [index, item] of block.children.entries()) {
      if (typeof item.checked === 'boolean') questions.push({ label: options[index], checked: item.checked });
    }
  }
  return !label && questions.length > 0 && questions.length <= 4 ? { title, questions } : null;
}

function galleryFromQuote(title: string, blocks: MdNode[]): AnswerGalleryData | null {
  if (blocks.length < 2 || blocks.length > 4) return null;
  const items: AnswerGalleryData['items'] = [];
  for (const block of blocks) {
    const img = block.children?.[0];
    if (block.type !== 'paragraph' || block.children?.length !== 1 || img?.type !== 'image') return null;
    const src = safeCardUrl(img.url, true);
    const caption = img.alt?.trim().slice(0, 160);
    if (!src || !caption) return null;
    items.push({ src, caption });
  }
  return { title, items };
}

/** GFM-style alerts preserve all Markdown and links; only their marker is removed. */
export function remarkAnswerCallouts() {
  const walk = (node: MdNode) => {
    if (node.type === 'blockquote') {
      const first = node.children?.[0]?.children?.[0];
      const marker = first?.type === 'text' && first.value?.match(/^\[!(NOTE|TIP|WARNING|CAUTION|IMPORTANT|SUCCESS|SUMMARY|DETAILS|POLL|GALLERY)\](?:[ \t]*([^\n]*))?(?:\n|$)/i);
      if (marker && first) {
        const kind = marker[1].toLowerCase(), title = marker[2]?.trim() || '';
        if (kind === 'poll' || kind === 'gallery') {
          const blocks = node.children?.slice(1) || [];
          if (first.value !== marker[0] || node.children?.[0]?.children?.length !== 1 || title.length > 120) return;
          const data = kind === 'poll' ? title && pollFromQuote(title, blocks) : galleryFromQuote(title, blocks);
          if (data) node.data = { ...node.data, hProperties: { ['data-answer-' + kind]: JSON.stringify(data) } };
          return;
        }
        first.value = first.value!.slice(marker[0].length);
        node.data = { ...node.data, hProperties: { 'data-callout': kind, 'data-callout-title': title } };
      }
    }
    node.children?.forEach(walk);
  };
  return walk;
}

/** Clipboard gets useful text and links, not the widget transport JSON. */
export function copyableAnswer(text: string): string {
  return text.replace(/```bitthink-card\s*\n([\s\S]*?)\n```/g, (block, json: string) => {
    const card = parseAnswerCard(json);
    return card ? [
      card.title,
      card.price,
      card.description,
      ...(card.pros || []).map(p => `+ ${p}`),
      ...(card.cons || []).map(c => `- ${c}`),
      card.meta,
      card.url,
    ].filter(Boolean).join('\n') : block;
  }).replace(/^>[ \t]*\[!(?:NOTE|TIP|WARNING|CAUTION|IMPORTANT|SUCCESS|SUMMARY|DETAILS|POLL|GALLERY)\][ \t]*/gm, '> ');
}
