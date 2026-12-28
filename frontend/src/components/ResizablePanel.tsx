import { useEffect, useState, type ReactNode } from 'react';
import { Box, Button } from '@mui/material';
import { ArrowsOut, ArrowsIn } from '@phosphor-icons/react';

/** A shared desktop panel; pointer capture keeps resizing over embedded canvases. */
export function ResizablePanel({ children, expanded, onExpand, label, hideHeader = false }: {
  children: ReactNode; expanded: boolean; onExpand: (value: boolean) => void; label: string; hideHeader?: boolean;
}) {
  const key = 'bt.panel.width.' + label;
  const [width, setWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(key));
      if (saved >= 36 && saved <= 76) return saved;
    } catch { /* Storage unavailable */ }
    return 54;
  });
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try { localStorage.setItem(key, String(width)); } catch { /* Storage unavailable */ }
    });
    return () => cancelAnimationFrame(frame);
  }, [width, key]);
  const clamp = (value: number) => Math.min(76, Math.max(36, value));
  return <Box sx={{ position: 'relative', flex: expanded ? '1 1 100%' : `0 0 ${width}%`, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', borderLeft: '1px solid var(--bt-hairline)', transition: 'flex-basis 180ms cubic-bezier(0.23, 1, 0.32, 1)' }}>
    {!expanded && <Box role="separator" aria-label={`Ширина панели: ${label}`} aria-orientation="vertical" aria-valuemin={36} aria-valuemax={76} aria-valuenow={Math.round(width)} tabIndex={0}
      onDoubleClick={() => setWidth(54)}
      onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        setWidth(value => event.key === 'Home' ? 36 : event.key === 'End' ? 76 : clamp(value + (event.key === 'ArrowLeft' ? 2 : -2)));
      }}
      onPointerDown={event => { if (event.button === 0) { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); } }}
      onPointerMove={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const bounds = event.currentTarget.parentElement?.parentElement?.getBoundingClientRect();
        if (bounds?.width) setWidth(clamp((bounds.right - event.clientX) / bounds.width * 100));
      }}
      onPointerUp={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
      sx={{
        position: 'absolute', left: -6, top: 0, bottom: 0, width: 12, zIndex: 8, cursor: 'col-resize', touchAction: 'none',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        '&::after': {
          content: '""', width: 4, height: 40, borderRadius: '999px', bgcolor: 'var(--bt-line)', opacity: 0,
          transition: 'opacity 140ms ease-out, background-color 140ms ease-out',
        },
        '&:hover::after, &:focus-visible::after': { opacity: 1, bgcolor: 'primary.main' },
        '&:focus-visible': { outline: 'none' },
      }} />}
    {!hideHeader && <Box sx={{ display: 'flex', justifyContent: 'flex-end', borderBottom: '1px solid var(--bt-hairline)', px: 1, flexShrink: 0 }}>
      <Button onClick={() => onExpand(!expanded)} startIcon={expanded ? <ArrowsIn size={16} /> : <ArrowsOut size={16} />} sx={{ minHeight: 36, color: 'text.secondary', fontSize: '0.8125rem' }}>{expanded ? 'Вернуть чат' : 'Развернуть на всю ширину'}</Button>
    </Box>}
    {children}
  </Box>;
}
