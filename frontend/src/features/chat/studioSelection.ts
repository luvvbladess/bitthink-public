export type CanvasSelection = { text: string; tag: string; slide?: number; mode?: 'element' | 'text' };

// Runs inside the existing opaque-origin sandbox. It only reports a bounded
// description of the clicked element or selected text; it cannot read the host application's DOM.
export function withCanvasSelection(html: string): string {
  const script = `<script data-studio-selection>
(() => {
  let selecting = false, selected = null, hovered = null;
  let prevSelOutline = '', prevSelOffset = '';
  let prevHovOutline = '', prevHovOffset = '';
  let selTimer = 0;

  const targetOf = (el) => el.closest('h1,h2,h3,h4,p,li,button,a,img,label,input,section,article,td,th,blockquote') || el;
  const slideOf = (el) => {
    const slide = el && el.closest ? el.closest('.slide') : null;
    return slide ? [...document.querySelectorAll('.slide')].indexOf(slide) + 1 : undefined;
  };
  const clearHover = () => {
    if (hovered && hovered !== selected) {
      hovered.style.outline = prevHovOutline;
      hovered.style.outlineOffset = prevHovOffset;
    }
    hovered = null;
  };
  const clearSelected = () => {
    if (selected) {
      selected.style.outline = prevSelOutline;
      selected.style.outlineOffset = prevSelOffset;
    }
    selected = null;
  };

  addEventListener('message', e => {
    if (e.source !== parent || !e.data) return;
    if (e.data.type === 'bt-select-mode') {
      selecting = !!e.data.enabled;
      document.documentElement.style.cursor = selecting ? 'crosshair' : '';
      if (!selecting) {
        clearHover();
        clearSelected();
      }
    }
    if (e.data.type === 'bt-clear-selection') {
      clearSelected();
      const s = window.getSelection && window.getSelection();
      if (s && !s.isCollapsed) s.removeAllRanges();
    }
  });

  document.addEventListener('pointerover', e => {
    if (!selecting || !(e.target instanceof Element)) return;
    const next = targetOf(e.target);
    if (next === hovered || next === selected) return;
    clearHover();
    hovered = next;
    prevHovOutline = hovered.style.outline;
    prevHovOffset = hovered.style.outlineOffset;
    hovered.style.outline = '1.5px dashed rgba(33,160,206,0.85)';
    hovered.style.outlineOffset = '2px';
  }, true);

  document.addEventListener('pointerleave', () => {
    if (selecting) clearHover();
  }, true);

  document.addEventListener('click', e => {
    if (!selecting || !(e.target instanceof Element)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    clearHover();
    clearSelected();
    selected = targetOf(e.target);
    prevSelOutline = selected.style.outline;
    prevSelOffset = selected.style.outlineOffset;
    selected.style.outline = '2px solid #21a0ce';
    selected.style.outlineOffset = '3px';
    parent.postMessage({
      type: 'bt-canvas-selection',
      text: (selected.innerText || selected.getAttribute('alt') || selected.getAttribute('aria-label') || '').trim().slice(0, 400),
      tag: selected.tagName.toLowerCase(),
      slide: slideOf(selected),
    }, '*');
  }, true);

  const reportTextSelection = () => {
    if (selecting) return;
    const sel = window.getSelection && window.getSelection();
    const text = sel && !sel.isCollapsed ? sel.toString().trim() : '';
    if (!text) return;
    if (text.length < 3) return;
    const anchorEl = sel.anchorNode ? (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement) : null;
    const el = anchorEl ? targetOf(anchorEl) : null;
    parent.postMessage({
      type: 'bt-canvas-text-selection',
      text: text.slice(0, 400),
      tag: el && el.tagName ? el.tagName.toLowerCase() : 'text',
      slide: slideOf(el),
    }, '*');
  };

  document.addEventListener('mouseup', () => {
    clearTimeout(selTimer);
    selTimer = setTimeout(reportTextSelection, 60);
  }, true);

  document.addEventListener('keyup', (e) => {
    if (e.key === 'Escape') {
      parent.postMessage({ type: 'bt-canvas-selection-clear' }, '*');
      return;
    }
    if (e.shiftKey || e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      clearTimeout(selTimer);
      selTimer = setTimeout(reportTextSelection, 80);
    }
  }, true);

  document.addEventListener('mousedown', () => {
    if (selecting) return;
    setTimeout(() => {
      const sel = window.getSelection && window.getSelection();
      if (!sel || sel.isCollapsed) {
        parent.postMessage({ type: 'bt-canvas-selection-clear' }, '*');
      }
    }, 40);
  }, true);
})();
<\/script>`;
  return /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${script}</body>`) : html + script;
}

export function selectionPrompt(selection: CanvasSelection, change: string): string {
  const target = selection.text ? `элемент «${selection.text}»` : `элемент ${selection.tag}`;
  return `В текущем макете измени ${target}${selection.slide ? ` на слайде ${selection.slide}` : ''}: ${change.trim()}. Сохрани остальные элементы и содержание.`;
}
