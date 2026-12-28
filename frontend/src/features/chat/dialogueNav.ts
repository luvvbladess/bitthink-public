export type DialogueTick = {
  id: string;
  label: string;
};

export type DialogueJumpFn = (id: string) => void;

export const MIN_DIALOGUE_QUESTIONS = 2;

export function snippetQuestion(text: string, max = 108) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function messageOffset(scroller: HTMLElement, id: string) {
  const el = scroller.querySelector<HTMLElement>(`[data-dialogue-id="${id}"]`);
  if (!el) return 0;
  const root = scroller.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  return box.top - root.top + scroller.scrollTop;
}

export function scrollToQuestion(scroller: HTMLElement, id: string, instant: boolean) {
  const target = messageOffset(scroller, id) - 88;
  const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  const end = clamp(target, 0, max);
  scroller.scrollTo({ top: end, behavior: instant ? 'instant' : 'smooth' });
}
